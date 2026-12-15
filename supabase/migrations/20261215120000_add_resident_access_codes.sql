-- Stage 1 of gate access: one random access code per approved resident.
--
-- Codes look like K7P4-M2XQ: 8 characters from a 32-character alphabet
-- that leaves out the look-alike characters 0, 1, I and O (about 1.1
-- trillion combinations). They are deliberately unrelated to the
-- sequential census codes (IRE-A-PR-0001), which are easy to guess.
--
-- Codes are issued and revoked only through the functions below.
-- Security officers never read this table directly; they can only ask
-- verify_access_code() about one code at a time, and every check is
-- written to public.gate_access_logs.

CREATE TABLE public.resident_access_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resident_id uuid NOT NULL REFERENCES public.residents(id) ON DELETE CASCADE,
  zone_id uuid NOT NULL REFERENCES public.zones(id),
  code text NOT NULL UNIQUE
    CHECK (code ~ '^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$'),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'revoked')),
  issued_by uuid REFERENCES public.profiles(id),
  issued_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid REFERENCES public.profiles(id),
  revoked_at timestamptz,
  revoke_reason text,
  CONSTRAINT resident_access_codes_revoked_fields CHECK (
    (status = 'revoked') = (revoked_at IS NOT NULL)
  )
);

-- A resident has at most one active code at a time.
CREATE UNIQUE INDEX resident_access_codes_one_active
  ON public.resident_access_codes (resident_id)
  WHERE status = 'active';

CREATE INDEX resident_access_codes_zone_id_idx
  ON public.resident_access_codes (zone_id);

ALTER TABLE public.resident_access_codes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.resident_access_codes FROM anon, authenticated;
GRANT SELECT ON public.resident_access_codes TO authenticated;

-- Central admins see every code; zone admins see their own zone's codes.
CREATE POLICY "Admins read access codes in managed zones"
  ON public.resident_access_codes
  FOR SELECT
  TO authenticated
  USING ((SELECT private.can_manage_zone(resident_access_codes.zone_id)));

CREATE POLICY require_completed_password_change
  ON public.resident_access_codes
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING ((SELECT private.can_use_app()))
  WITH CHECK ((SELECT private.can_use_app()));


-- Random code generator. Uses the random bytes of a v4 UUID, skipping
-- byte 6 (version) and byte 8 (variant), which are not fully random.
CREATE FUNCTION private.new_access_code()
RETURNS text
LANGUAGE plpgsql
VOLATILE
SET search_path = ''
AS $$
DECLARE
  alphabet constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  byte_positions constant integer[] := ARRAY[0, 1, 2, 3, 4, 5, 7, 9];
  raw bytea := uuid_send(gen_random_uuid());
  result text := '';
BEGIN
  FOR i IN 1..8 LOOP
    result := result
      || substr(alphabet, (get_byte(raw, byte_positions[i]) % 32) + 1, 1);
    IF i = 4 THEN
      result := result || '-';
    END IF;
  END LOOP;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION private.new_access_code() FROM PUBLIC;


-- Issue (or replace) a resident's access code.
-- Allowed for central admins, and zone admins in the resident's zone.
CREATE FUNCTION public.issue_resident_access_code(p_resident_id uuid)
RETURNS TABLE (access_code text, code_issued_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_zone_id uuid;
  v_status text;
  v_code text;
  v_issued_at timestamptz;
  v_attempt integer := 0;
BEGIN
  IF NOT COALESCE(private.can_use_app(), false) THEN
    RAISE EXCEPTION 'You are not permitted to issue access codes.'
      USING ERRCODE = '42501';
  END IF;

  SELECT r.zone_id, r.status
    INTO v_zone_id, v_status
  FROM public.residents AS r
  WHERE r.id = p_resident_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Resident not found.';
  END IF;

  IF NOT COALESCE(private.can_manage_zone(v_zone_id), false) THEN
    RAISE EXCEPTION 'You are not permitted to issue access codes in this zone.'
      USING ERRCODE = '42501';
  END IF;

  IF v_status <> 'approved' THEN
    RAISE EXCEPTION 'Only approved residents can receive an access code.';
  END IF;

  UPDATE public.resident_access_codes AS c
  SET status = 'revoked',
      revoked_at = now(),
      revoked_by = auth.uid(),
      revoke_reason = 'Replaced by a new code'
  WHERE c.resident_id = p_resident_id
    AND c.status = 'active';

  LOOP
    v_attempt := v_attempt + 1;
    v_code := private.new_access_code();

    BEGIN
      INSERT INTO public.resident_access_codes
        (resident_id, zone_id, code, issued_by)
      VALUES
        (p_resident_id, v_zone_id, v_code, auth.uid())
      RETURNING public.resident_access_codes.issued_at INTO v_issued_at;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      -- A random collision is extremely unlikely; try a fresh code.
      IF v_attempt >= 5 THEN
        RAISE;
      END IF;
    END;
  END LOOP;

  RETURN QUERY SELECT v_code, v_issued_at;
END;
$$;

REVOKE ALL ON FUNCTION public.issue_resident_access_code(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_resident_access_code(uuid) TO authenticated;


-- Revoke a resident's active code (lost card, moved out, misuse).
CREATE FUNCTION public.revoke_resident_access_code(
  p_resident_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_zone_id uuid;
BEGIN
  IF NOT COALESCE(private.can_use_app(), false) THEN
    RAISE EXCEPTION 'You are not permitted to revoke access codes.'
      USING ERRCODE = '42501';
  END IF;

  SELECT r.zone_id INTO v_zone_id
  FROM public.residents AS r
  WHERE r.id = p_resident_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Resident not found.';
  END IF;

  IF NOT COALESCE(private.can_manage_zone(v_zone_id), false) THEN
    RAISE EXCEPTION 'You are not permitted to revoke access codes in this zone.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.resident_access_codes AS c
  SET status = 'revoked',
      revoked_at = now(),
      revoked_by = auth.uid(),
      revoke_reason = NULLIF(left(trim(COALESCE(p_reason, '')), 200), '')
  WHERE c.resident_id = p_resident_id
    AND c.status = 'active';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This resident has no active access code.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_resident_access_code(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_resident_access_code(uuid, text) TO authenticated;


-- Gate check. Security officers (and central admins) look up one code
-- and get a decision plus just enough detail to confirm the person.
-- Recognised codes are logged to gate_access_logs. Unrecognised codes
-- cannot be logged there (the table needs a zone), so they count
-- toward a per-officer limit instead: 30 misses per 15 minutes.
CREATE FUNCTION public.verify_access_code(
  p_code text,
  p_gate_type text DEFAULT 'pedestrian',
  p_direction text DEFAULT 'entry'
)
RETURNS TABLE (
  decision text,
  reason text,
  resident_name text,
  resident_role text,
  person_code text,
  household_code text,
  property_code text,
  property_address text,
  zone_name text,
  checked_at timestamptz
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
  v_found record;
  v_matched boolean := false;
  v_decision text;
  v_reason text;
  v_now timestamptz := now();
BEGIN
  IF v_officer IS NULL
     OR NOT COALESCE(private.can_use_app(), false)
     OR v_role IS NULL
     OR v_role NOT IN ('security_officer', 'central_admin') THEN
    RAISE EXCEPTION 'Only security officers can check access codes.'
      USING ERRCODE = '42501';
  END IF;

  IF p_gate_type NOT IN ('pedestrian', 'vehicle') THEN
    RAISE EXCEPTION 'Gate type must be pedestrian or vehicle.';
  END IF;

  IF p_direction NOT IN ('entry', 'exit') THEN
    RAISE EXCEPTION 'Direction must be entry or exit.';
  END IF;

  v_rate_key := 'access-check-miss:' || v_officer::text;

  SELECT * INTO v_limit
  FROM public.check_edge_function_rate_limit(v_rate_key, 30, 900);

  IF NOT v_limit.allowed THEN
    RAISE EXCEPTION 'Too many unrecognised codes. Try again in % minutes.',
      GREATEST(1, CEIL(v_limit.retry_after_seconds / 60.0)::integer)
      USING ERRCODE = 'P0429';
  END IF;

  v_normalized := upper(regexp_replace(COALESCE(p_code, ''), '[^A-Za-z0-9]', '', 'g'));

  IF v_normalized ~ '^[2-9A-HJ-NP-Z]{8}$' THEN
    v_code := left(v_normalized, 4) || '-' || right(v_normalized, 4);

    SELECT
      c.status AS code_status,
      r.id AS resident_id,
      r.zone_id,
      r.full_name,
      r.resident_type,
      r.status AS resident_status,
      r.person_code,
      h.household_code,
      p.property_code,
      p.address,
      z.name AS zone_name
    INTO v_found
    FROM public.resident_access_codes AS c
    JOIN public.residents AS r ON r.id = c.resident_id
    JOIN public.properties AS p ON p.id = r.property_id
    JOIN public.zones AS z ON z.id = r.zone_id
    LEFT JOIN public.households AS h ON h.id = r.household_id
    WHERE c.code = v_code;

    v_matched := FOUND;
  END IF;

  IF NOT v_matched THEN
    PERFORM public.consume_edge_function_rate_limit(v_rate_key, 30, 900);

    RETURN QUERY SELECT
      'denied'::text, 'Code not recognised'::text,
      NULL::text, NULL::text, NULL::text, NULL::text,
      NULL::text, NULL::text, NULL::text, v_now;
    RETURN;
  END IF;

  IF v_found.code_status <> 'active' THEN
    v_decision := 'denied';
    v_reason := 'Code has been cancelled';
  ELSIF v_found.resident_status <> 'approved' THEN
    v_decision := 'denied';
    v_reason := 'Resident record is not approved';
  ELSE
    v_decision := 'allowed';
    v_reason := 'Valid resident code';
  END IF;

  INSERT INTO public.gate_access_logs
    (zone_id, gate_type, direction, event_type, resident_id,
     security_officer_id, result, notes, occurred_at)
  VALUES
    (v_found.zone_id, p_gate_type, p_direction, 'resident', v_found.resident_id,
     v_officer, v_decision, v_reason, v_now);

  RETURN QUERY SELECT
    v_decision,
    v_reason,
    v_found.full_name::text,
    v_found.resident_type::text,
    v_found.person_code::text,
    v_found.household_code::text,
    v_found.property_code::text,
    v_found.address::text,
    v_found.zone_name::text,
    v_now;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_access_code(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_access_code(text, text, text) TO authenticated;


-- Zone admins can read gate activity for their own zone
-- (central admins and security officers already have read access).
CREATE POLICY "Zone admins read gate logs in own zone"
  ON public.gate_access_logs
  FOR SELECT
  TO authenticated
  USING (
    (SELECT private.my_role()) = 'zone_admin'
    AND zone_id = (SELECT private.my_zone())
  );
