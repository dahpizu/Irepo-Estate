-- Offline gate checks for security.
--
-- While online, a security phone downloads an "offline list": every active
-- gate pass and every visitor code valid in the next 24 hours, with codes
-- stored only as SHA-256 hashes. If the network drops, the gate check is done
-- against that list on the phone, and the results are queued and uploaded
-- with record_offline_checks() when the phone is back online, so the gate log,
-- the resident's history and their notifications still fill in.
--
-- Data use: the list is a few kilobytes per hundred residents; an online
-- check is about 1 KB.

ALTER TABLE public.gate_access_logs ADD COLUMN IF NOT EXISTS offline_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS gate_access_logs_offline_id_key
  ON public.gate_access_logs (offline_id) WHERE offline_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.security_offline_pack()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT COALESCE(private.can_use_app(), false)
     OR private.my_role() NOT IN ('security_officer', 'central_admin') THEN
    RAISE EXCEPTION 'Only security can download the offline gate list.' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'generated_at', now(),
    'expires_at', now() + interval '24 hours',
    -- [hash, name, resident_type, address, property_code, zone]
    'residents', COALESCE((
      SELECT jsonb_agg(jsonb_build_array(
        encode(extensions.digest(c.code, 'sha256'), 'hex'),
        r.full_name, r.resident_type, p.address, p.property_code, z.name))
      FROM public.resident_access_codes c
      JOIN public.residents r ON r.id = c.resident_id
      JOIN public.properties p ON p.id = r.property_id
      JOIN public.zones z ON z.id = r.zone_id
      WHERE c.status = 'active' AND r.status = 'approved'
    ), '[]'::jsonb),
    -- [hash, visitor_name, party_size, single_use, status, valid_from,
    --  valid_until, host_name, address, property_code, zone]
    'visitors', COALESCE((
      SELECT jsonb_agg(jsonb_build_array(
        encode(extensions.digest(i.visitor_code, 'sha256'), 'hex'),
        i.visitor_name, i.party_size, i.single_use, i.status, i.valid_from,
        i.valid_until, r.full_name, p.address, p.property_code, z.name))
      FROM public.visitor_invitations i
      JOIN public.residents r ON r.id = i.resident_id
      JOIN public.properties p ON p.id = r.property_id
      JOIN public.zones z ON z.id = r.zone_id
      WHERE i.status IN ('active', 'used')
        AND i.valid_until > now()
        AND i.valid_from < now() + interval '24 hours'
        AND r.status = 'approved'
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.security_offline_pack() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.security_offline_pack() TO authenticated;

-- Offline results may be uploaded after a visitor code has expired, so the
-- validity check on log entries is skipped while they are being recorded.
CREATE OR REPLACE FUNCTION private.validate_gate_access_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_zone_id uuid;
  v_resident_id uuid;
  v_invitation_status text;
  v_valid_from timestamptz;
  v_valid_until timestamptz;
BEGIN
  IF NEW.resident_id IS NOT NULL THEN
    SELECT r.zone_id INTO v_zone_id FROM public.residents r WHERE r.id = NEW.resident_id;
    IF NOT FOUND OR v_zone_id IS DISTINCT FROM NEW.zone_id THEN
      RAISE EXCEPTION 'Resident does not belong to the event zone';
    END IF;
  END IF;

  IF NEW.vehicle_id IS NOT NULL THEN
    SELECT v.zone_id, v.resident_id INTO v_zone_id, v_resident_id
    FROM public.vehicles v WHERE v.id = NEW.vehicle_id;
    IF NOT FOUND OR v_zone_id IS DISTINCT FROM NEW.zone_id THEN
      RAISE EXCEPTION 'Vehicle does not belong to the event zone';
    END IF;
    IF v_resident_id IS NOT NULL AND NEW.resident_id IS NOT NULL
       AND v_resident_id IS DISTINCT FROM NEW.resident_id THEN
      RAISE EXCEPTION 'Vehicle and resident do not match';
    END IF;
  END IF;

  IF NEW.invitation_id IS NOT NULL THEN
    SELECT i.zone_id, i.resident_id, i.status, i.valid_from, i.valid_until
      INTO v_zone_id, v_resident_id, v_invitation_status, v_valid_from, v_valid_until
    FROM public.visitor_invitations i WHERE i.id = NEW.invitation_id;

    IF NOT FOUND OR v_zone_id IS DISTINCT FROM NEW.zone_id THEN
      RAISE EXCEPTION 'Invitation does not belong to the event zone';
    END IF;

    IF NEW.result = 'allowed' AND NEW.direction = 'entry'
       AND COALESCE(current_setting('irepo.offline_sync', true), '') <> 'on' THEN
      IF v_invitation_status <> 'active' THEN
        RAISE EXCEPTION 'Invitation is not active';
      END IF;
      IF now() < v_valid_from OR now() > v_valid_until THEN
        RAISE EXCEPTION 'Invitation is outside its validity window';
      END IF;
    END IF;

    IF v_resident_id IS NOT NULL AND NEW.resident_id IS NOT NULL
       AND v_resident_id IS DISTINCT FROM NEW.resident_id THEN
      RAISE EXCEPTION 'Invitation host and event resident do not match';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Upload checks made offline: [{id, code, gate_type, direction, result,
-- reason, occurred_at}]. Returns how many were recorded. Each check is
-- recorded once (by its id); unknown codes and checks older than 3 days are
-- skipped.
CREATE OR REPLACE FUNCTION public.record_offline_checks(p_checks jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_officer uuid := auth.uid();
  v_item jsonb;
  v_code text;
  v_at timestamptz;
  v_gate text;
  v_dir text;
  v_result text;
  v_reason text;
  v_offline_id uuid;
  v_res record;
  v_vis record;
  v_count integer := 0;
BEGIN
  IF NOT COALESCE(private.can_use_app(), false)
     OR private.my_role() NOT IN ('security_officer', 'central_admin') THEN
    RAISE EXCEPTION 'Only security can upload gate checks.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_checks) <> 'array' OR jsonb_array_length(p_checks) > 500 THEN
    RAISE EXCEPTION 'Upload at most 500 checks at a time.' USING ERRCODE = '22023';
  END IF;

  PERFORM set_config('irepo.offline_sync', 'on', true);

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_checks) LOOP
    BEGIN
      v_offline_id := (v_item->>'id')::uuid;
      v_at := (v_item->>'occurred_at')::timestamptz;
      v_gate := v_item->>'gate_type';
      v_dir := v_item->>'direction';
      v_result := v_item->>'result';
      v_reason := left(COALESCE(v_item->>'reason', ''), 200);
      v_code := upper(regexp_replace(COALESCE(v_item->>'code', ''), '[^A-Za-z0-9]', '', 'g'));
      IF length(v_code) = 8 THEN
        v_code := left(v_code, 4) || '-' || right(v_code, 4);
      END IF;

      CONTINUE WHEN v_offline_id IS NULL
        OR v_at IS NULL OR v_at < now() - interval '3 days' OR v_at > now() + interval '10 minutes'
        OR v_gate NOT IN ('pedestrian', 'vehicle') OR v_dir NOT IN ('entry', 'exit')
        OR v_result NOT IN ('allowed', 'denied')
        OR EXISTS (SELECT 1 FROM public.gate_access_logs g WHERE g.offline_id = v_offline_id);

      SELECT r.id AS resident_id, r.zone_id INTO v_res
      FROM public.resident_access_codes c
      JOIN public.residents r ON r.id = c.resident_id
      WHERE c.code = v_code;

      IF FOUND THEN
        INSERT INTO public.gate_access_logs
          (zone_id, gate_type, direction, event_type, resident_id, security_officer_id,
           result, notes, occurred_at, offline_id)
        VALUES
          (v_res.zone_id, v_gate, v_dir, 'resident', v_res.resident_id, v_officer,
           v_result, concat_ws(' · ', NULLIF(v_reason, ''), 'checked offline'), v_at, v_offline_id);
        v_count := v_count + 1;
        CONTINUE;
      END IF;

      SELECT i.id, i.zone_id, i.resident_id, i.visitor_name, i.single_use, i.status INTO v_vis
      FROM public.visitor_invitations i WHERE i.visitor_code = v_code;

      CONTINUE WHEN NOT FOUND;

      INSERT INTO public.gate_access_logs
        (zone_id, gate_type, direction, event_type, resident_id, invitation_id,
         security_officer_id, result, notes, occurred_at, offline_id)
      VALUES
        (v_vis.zone_id, v_gate, v_dir, 'visitor', v_vis.resident_id, v_vis.id, v_officer, v_result,
         v_vis.visitor_name || ': ' || concat_ws(' · ', NULLIF(v_reason, ''), 'checked offline'), v_at, v_offline_id);
      v_count := v_count + 1;

      IF v_result = 'allowed' AND v_dir = 'entry' AND v_vis.single_use AND v_vis.status = 'active' THEN
        UPDATE public.visitor_invitations SET status = 'used', used_at = v_at WHERE id = v_vis.id;
      END IF;
    EXCEPTION WHEN invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format THEN
      CONTINUE;
    END;
  END LOOP;

  PERFORM set_config('irepo.offline_sync', 'off', true);
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.record_offline_checks(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_offline_checks(jsonb) TO authenticated;
