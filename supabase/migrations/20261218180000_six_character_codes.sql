-- Gate passes and visitor codes become 6 characters (letters and digits,
-- without look-alikes such as 0/O and 1/I), e.g. K7P4M2, so they are easy
-- to remember and read out. 32^6 is about a billion combinations, and the
-- gate check still locks an officer out after 30 unrecognised codes in 15
-- minutes. A new code never matches any existing gate pass or visitor code.
-- Active passes and visitor codes are reissued in the new format; older
-- 8-character codes are still accepted at the gate.

CREATE OR REPLACE FUNCTION private.new_access_code()
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  alphabet constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  raw bytea;
  result text;
BEGIN
  FOR attempt IN 1..20 LOOP
    raw := uuid_send(gen_random_uuid());
    result := '';
    FOR i IN 0..5 LOOP
      result := result || substr(alphabet, (get_byte(raw, i) % 32) + 1, 1);
    END LOOP;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.resident_access_codes c WHERE c.code = result)
          AND NOT EXISTS (SELECT 1 FROM public.visitor_invitations v WHERE v.visitor_code = result);
  END LOOP;
  RETURN result;
END;
$$;

ALTER TABLE public.resident_access_codes DROP CONSTRAINT IF EXISTS resident_access_codes_code_check;
ALTER TABLE public.resident_access_codes ADD CONSTRAINT resident_access_codes_code_check
  CHECK (code ~ '^[2-9A-HJ-NP-Z]{6}$' OR code ~ '^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$');

ALTER TABLE public.visitor_invitations DROP CONSTRAINT IF EXISTS visitor_invitations_visitor_code_check;
ALTER TABLE public.visitor_invitations ADD CONSTRAINT visitor_invitations_visitor_code_check
  CHECK (visitor_code ~ '^[2-9A-HJ-NP-Z]{6}$' OR visitor_code ~ '^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$');

-- Reissue active codes in the new format, one at a time so each new code is
-- checked against those already reissued.
DO $$
DECLARE
  v_id uuid;
BEGIN
  FOR v_id IN SELECT id FROM public.resident_access_codes WHERE status = 'active' AND length(code) <> 6 LOOP
    UPDATE public.resident_access_codes SET code = private.new_access_code() WHERE id = v_id;
  END LOOP;
  FOR v_id IN SELECT id FROM public.visitor_invitations
              WHERE status = 'active' AND valid_until > now() AND length(visitor_code) <> 6 LOOP
    UPDATE public.visitor_invitations SET visitor_code = private.new_access_code() WHERE id = v_id;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_access_code(
  p_code text,
  p_gate_type text DEFAULT 'pedestrian',
  p_direction text DEFAULT 'entry'
)
RETURNS TABLE (
  decision text,
  reason text,
  entry_type text,
  resident_name text,
  resident_role text,
  host_name text,
  person_code text,
  household_code text,
  property_code text,
  property_address text,
  zone_name text,
  valid_until timestamptz,
  checked_at timestamptz,
  party_size integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text := private.my_role();
  v_officer uuid := auth.uid();
  v_rate_key text;
  v_normalized text;
  v_code text;
  v_limit record;
  v_res record;
  v_vis record;
  v_found_resident boolean := false;
  v_found_visitor boolean := false;
  v_decision text;
  v_reason text;
  v_now timestamptz := now();
BEGIN
  IF v_officer IS NULL
     OR NOT COALESCE(private.can_use_app(), false)
     OR v_role IS NULL
     OR v_role NOT IN ('security_officer', 'central_admin') THEN
    RAISE EXCEPTION 'Only security officers can check access codes.' USING ERRCODE = '42501';
  END IF;
  IF p_gate_type NOT IN ('pedestrian', 'vehicle') THEN
    RAISE EXCEPTION 'Gate type must be pedestrian or vehicle.';
  END IF;
  IF p_direction NOT IN ('entry', 'exit') THEN
    RAISE EXCEPTION 'Direction must be entry or exit.';
  END IF;

  v_rate_key := 'access-check-miss:' || v_officer::text;
  SELECT * INTO v_limit FROM public.check_edge_function_rate_limit(v_rate_key, 30, 900);
  IF NOT v_limit.allowed THEN
    RAISE EXCEPTION 'Too many unrecognised codes. Try again in % minutes.',
      GREATEST(1, CEIL(v_limit.retry_after_seconds / 60.0)::integer)
      USING ERRCODE = 'P0429';
  END IF;

  v_normalized := upper(regexp_replace(COALESCE(p_code, ''), '[^A-Za-z0-9]', '', 'g'));

  -- Six-character codes; older eight-character codes (XXXX-XXXX) still work.
  IF v_normalized ~ '^[2-9A-HJ-NP-Z]{6}$' OR v_normalized ~ '^[2-9A-HJ-NP-Z]{8}$' THEN
    v_code := CASE WHEN length(v_normalized) = 6 THEN v_normalized
                   ELSE left(v_normalized, 4) || '-' || right(v_normalized, 4) END;

    SELECT c.status AS code_status, r.id AS resident_id, r.zone_id, r.full_name,
           r.resident_type, r.status AS resident_status, r.person_code,
           h.household_code, p.property_code, p.address, z.name AS zone_name
      INTO v_res
    FROM public.resident_access_codes AS c
    JOIN public.residents AS r ON r.id = c.resident_id
    JOIN public.properties AS p ON p.id = r.property_id
    JOIN public.zones AS z ON z.id = r.zone_id
    LEFT JOIN public.households AS h ON h.id = r.household_id
    WHERE c.code = v_code;
    v_found_resident := FOUND;

    IF NOT v_found_resident THEN
      SELECT i.id AS invitation_id, i.status AS invitation_status, i.single_use,
             i.valid_from, i.valid_until, i.visitor_name, i.zone_id, i.party_size,
             r.id AS host_id, r.full_name AS host_name, r.status AS host_status,
             h.household_code, p.property_code, p.address, z.name AS zone_name
        INTO v_vis
      FROM public.visitor_invitations AS i
      JOIN public.residents AS r ON r.id = i.resident_id
      JOIN public.properties AS p ON p.id = r.property_id
      JOIN public.zones AS z ON z.id = r.zone_id
      LEFT JOIN public.households AS h ON h.id = r.household_id
      WHERE i.visitor_code = v_code;
      v_found_visitor := FOUND;
    END IF;
  END IF;

  IF NOT v_found_resident AND NOT v_found_visitor THEN
    PERFORM public.consume_edge_function_rate_limit(v_rate_key, 30, 900);
    RETURN QUERY SELECT 'denied'::text, 'Code not recognised'::text, NULL::text,
      NULL::text, NULL::text, NULL::text, NULL::text, NULL::text, NULL::text,
      NULL::text, NULL::text, NULL::timestamptz, v_now, NULL::integer;
    RETURN;
  END IF;

  IF v_found_resident THEN
    IF v_res.code_status <> 'active' THEN
      v_decision := 'denied'; v_reason := 'Code has been cancelled';
    ELSIF v_res.resident_status <> 'approved' THEN
      v_decision := 'denied'; v_reason := 'Resident record is not approved';
    ELSE
      v_decision := 'allowed'; v_reason := 'Valid resident code';
    END IF;

    INSERT INTO public.gate_access_logs
      (zone_id, gate_type, direction, event_type, resident_id,
       security_officer_id, result, notes, occurred_at)
    VALUES
      (v_res.zone_id, p_gate_type, p_direction, 'resident', v_res.resident_id,
       v_officer, v_decision, v_reason, v_now);

    RETURN QUERY SELECT v_decision, v_reason, 'resident'::text,
      v_res.full_name::text, v_res.resident_type::text, NULL::text,
      v_res.person_code::text, v_res.household_code::text, v_res.property_code::text,
      v_res.address::text, v_res.zone_name::text, NULL::timestamptz, v_now, NULL::integer;
    RETURN;
  END IF;

  -- Visitor code
  IF v_vis.invitation_status = 'cancelled' THEN
    v_decision := 'denied'; v_reason := 'Visitor code was cancelled by the host';
  ELSIF v_vis.host_status <> 'approved' THEN
    v_decision := 'denied'; v_reason := 'Host is no longer an approved resident';
  ELSIF p_direction = 'exit' AND v_vis.invitation_status IN ('active', 'used') THEN
    v_decision := 'allowed'; v_reason := 'Visitor leaving';
  ELSIF v_vis.invitation_status = 'used' THEN
    v_decision := 'denied'; v_reason := 'Single-use visitor code already used';
  ELSIF v_vis.invitation_status <> 'active' OR v_now > v_vis.valid_until THEN
    v_decision := 'denied'; v_reason := 'Visitor code has expired';
  ELSIF v_now < v_vis.valid_from THEN
    v_decision := 'denied'; v_reason := 'Visitor code is not valid yet';
  ELSE
    v_decision := 'allowed';
    v_reason := CASE WHEN v_vis.party_size > 1
                     THEN 'Expected visitors: group of ' || v_vis.party_size || ' people'
                     ELSE 'Expected visitor' END;
  END IF;

  INSERT INTO public.gate_access_logs
    (zone_id, gate_type, direction, event_type, resident_id, invitation_id,
     security_officer_id, result, notes, occurred_at)
  VALUES
    (v_vis.zone_id, p_gate_type, p_direction, 'visitor', v_vis.host_id, v_vis.invitation_id,
     v_officer, v_decision, v_vis.visitor_name || ': ' || v_reason, v_now);

  IF v_decision = 'allowed' AND p_direction = 'entry' AND v_vis.single_use THEN
    UPDATE public.visitor_invitations
    SET status = 'used', used_at = v_now
    WHERE id = v_vis.invitation_id;
  END IF;

  RETURN QUERY SELECT v_decision, v_reason, 'visitor'::text,
    v_vis.visitor_name::text, 'visitor'::text, v_vis.host_name::text,
    NULL::text, v_vis.household_code::text, v_vis.property_code::text,
    v_vis.address::text, v_vis.zone_name::text, v_vis.valid_until, v_now, v_vis.party_size::integer;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_access_code(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_access_code(text, text, text) TO authenticated;
