-- Resident, tenant and landlord portals.
-- Run AFTER 20261215130000_tighten_role_access.sql.
--
-- How a resident gets in:
--   1. An admin issues a one-time activation code for an approved resident
--      (issue_resident_activation).
--   2. The resident opens the sign-in page -> Resident -> Activate account and
--      enters their phone number, the code and a new password. The
--      activate-resident-account edge function creates (or resets) their login
--      and links it to the census record.
--   3. They sign in with phone number + password.
--
-- Residents never read census tables directly. Everything they see comes
-- from my_portal(), which only returns their own records, and landlords get
-- the names of the people living in their buildings.


-- 1. New role --------------------------------------------------------------

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check CHECK (
  role IN ('pending', 'central_admin', 'zone_admin', 'census_officer', 'security_officer', 'resident')
);

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_check CHECK (
  (role IN ('zone_admin', 'census_officer') AND zone_id IS NOT NULL)
  OR (role IN ('security_officer', 'pending', 'central_admin', 'resident') AND zone_id IS NULL)
);


-- 2. Link census records to resident logins --------------------------------

ALTER TABLE public.residents
  ADD COLUMN IF NOT EXISTS profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS residents_profile_id_idx ON public.residents (profile_id);

-- Only the activation process may set or change the link.
CREATE OR REPLACE FUNCTION private.guard_resident_profile_link()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR current_setting('irepo.allow_profile_link', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' AND NEW.profile_id IS NOT NULL THEN
    RAISE EXCEPTION 'Portal accounts are linked through activation codes only.'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.profile_id IS DISTINCT FROM OLD.profile_id THEN
    RAISE EXCEPTION 'Portal accounts are linked through activation codes only.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_resident_profile_link() FROM PUBLIC;

DROP TRIGGER IF EXISTS guard_resident_profile_link ON public.residents;
CREATE TRIGGER guard_resident_profile_link
  BEFORE INSERT OR UPDATE ON public.residents
  FOR EACH ROW EXECUTE FUNCTION private.guard_resident_profile_link();


-- 3. Phone numbers ---------------------------------------------------------
-- Nigerian numbers in any common format -> 234XXXXXXXXXX, or NULL.

CREATE OR REPLACE FUNCTION private.normalize_ng_phone(p_phone text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN d ~ '^234[789][01][0-9]{8}$' THEN d
    WHEN d ~ '^0[789][01][0-9]{8}$' THEN '234' || substr(d, 2)
    WHEN d ~ '^[789][01][0-9]{8}$' THEN '234' || d
    ELSE NULL
  END
  FROM (SELECT regexp_replace(COALESCE(p_phone, ''), '[^0-9]', '', 'g') AS d) AS cleaned;
$$;


-- 4. Activation codes ------------------------------------------------------

CREATE TABLE IF NOT EXISTS private.resident_activations (
  resident_id uuid PRIMARY KEY REFERENCES public.residents(id) ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  issued_by uuid REFERENCES public.profiles(id),
  issued_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE private.resident_activations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.resident_activations FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.hash_code(p_code text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT encode(sha256(convert_to(upper(regexp_replace(COALESCE(p_code, ''), '[^A-Za-z0-9]', '', 'g')), 'UTF8')), 'hex');
$$;

-- Admins issue a code for an approved resident in a zone they manage.
-- Issuing again replaces any unused code. Valid for 7 days.
CREATE OR REPLACE FUNCTION public.issue_resident_activation(p_resident_id uuid)
RETURNS TABLE (activation_code text, expires_at timestamptz, phone_on_record text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_zone_id uuid;
  v_status text;
  v_phone text;
  v_code text;
  v_expires timestamptz := now() + interval '7 days';
BEGIN
  IF NOT COALESCE(private.can_use_app(), false) THEN
    RAISE EXCEPTION 'You are not permitted to issue activation codes.' USING ERRCODE = '42501';
  END IF;

  SELECT r.zone_id, r.status, r.phone INTO v_zone_id, v_status, v_phone
  FROM public.residents AS r
  WHERE r.id = p_resident_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Resident not found.';
  END IF;
  IF NOT COALESCE(private.can_manage_zone(v_zone_id), false) THEN
    RAISE EXCEPTION 'You are not permitted to issue activation codes in this zone.' USING ERRCODE = '42501';
  END IF;
  IF v_status <> 'approved' THEN
    RAISE EXCEPTION 'Only approved residents can get a portal account.';
  END IF;

  v_code := private.new_access_code();

  INSERT INTO private.resident_activations (resident_id, code_hash, expires_at, issued_by)
  VALUES (p_resident_id, private.hash_code(v_code), v_expires, auth.uid())
  ON CONFLICT (resident_id) DO UPDATE
    SET code_hash = EXCLUDED.code_hash,
        expires_at = EXCLUDED.expires_at,
        issued_by = EXCLUDED.issued_by,
        issued_at = now();

  RETURN QUERY SELECT v_code, v_expires, v_phone;
END;
$$;

REVOKE ALL ON FUNCTION public.issue_resident_activation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_resident_activation(uuid) TO authenticated;

-- Used only by the activate-resident-account edge function (service role).
CREATE OR REPLACE FUNCTION public.check_resident_activation(p_code text, p_phone text)
RETURNS TABLE (resident_id uuid, full_name text, existing_profile_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text := private.normalize_ng_phone(p_phone);
  v_row record;
BEGIN
  IF v_phone IS NULL THEN
    RAISE EXCEPTION 'INVALID_PHONE';
  END IF;

  SELECT a.resident_id, a.expires_at, r.full_name, r.status, r.phone, r.profile_id
    INTO v_row
  FROM private.resident_activations AS a
  JOIN public.residents AS r ON r.id = a.resident_id
  WHERE a.code_hash = private.hash_code(p_code);

  IF NOT FOUND OR v_row.expires_at < now() OR v_row.status <> 'approved' THEN
    RAISE EXCEPTION 'INVALID_CODE';
  END IF;

  -- If the census recorded a phone number, it must match.
  IF private.normalize_ng_phone(v_row.phone) IS NOT NULL
     AND private.normalize_ng_phone(v_row.phone) <> v_phone THEN
    RAISE EXCEPTION 'INVALID_CODE';
  END IF;

  RETURN QUERY
  SELECT v_row.resident_id, v_row.full_name,
         (SELECT p.id FROM public.profiles AS p
          WHERE p.role = 'resident' AND p.phone = v_phone
          LIMIT 1);
END;
$$;

REVOKE ALL ON FUNCTION public.check_resident_activation(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_resident_activation(text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_resident_activation(p_code text, p_phone text, p_profile_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text := private.normalize_ng_phone(p_phone);
  v_resident_id uuid;
  v_full_name text;
  v_role text;
BEGIN
  SELECT c.resident_id, c.full_name INTO v_resident_id, v_full_name
  FROM public.check_resident_activation(p_code, p_phone) AS c;

  SELECT p.role INTO v_role FROM public.profiles AS p WHERE p.id = p_profile_id;
  IF NOT FOUND OR v_role NOT IN ('pending', 'resident') THEN
    RAISE EXCEPTION 'ACCOUNT_CONFLICT';
  END IF;

  UPDATE public.profiles
  SET role = 'resident',
      zone_id = NULL,
      phone = v_phone,
      active = true,
      full_name = CASE WHEN btrim(full_name) = '' THEN v_full_name ELSE full_name END
  WHERE id = p_profile_id;

  PERFORM set_config('irepo.allow_profile_link', 'on', true);
  UPDATE public.residents SET profile_id = p_profile_id WHERE id = v_resident_id;
  PERFORM set_config('irepo.allow_profile_link', 'off', true);

  DELETE FROM private.resident_activations WHERE resident_id = v_resident_id;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_resident_activation(text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_resident_activation(text, text, uuid) TO service_role;


-- 5. Visitor codes ---------------------------------------------------------

ALTER TABLE public.visitor_invitations
  ADD COLUMN IF NOT EXISTS visitor_code text UNIQUE
    CHECK (visitor_code ~ '^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$'),
  ADD COLUMN IF NOT EXISTS single_use boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS used_at timestamptz;

-- A resident with a linked, approved record invites a visitor.
-- Limits: up to 7 days long, starting within 30 days, 10 new codes per 24 hours.
CREATE OR REPLACE FUNCTION public.create_visitor_invitation(
  p_resident_id uuid,
  p_visitor_name text,
  p_visitor_phone text DEFAULT NULL,
  p_vehicle_plate text DEFAULT NULL,
  p_valid_from timestamptz DEFAULT now(),
  p_valid_until timestamptz DEFAULT now() + interval '12 hours',
  p_single_use boolean DEFAULT true
)
RETURNS TABLE (invitation_id uuid, visitor_code text, valid_from timestamptz, valid_until timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_me uuid := auth.uid();
  v_zone_id uuid;
  v_name text := btrim(COALESCE(p_visitor_name, ''));
  v_from timestamptz := GREATEST(COALESCE(p_valid_from, now()), now() - interval '5 minutes');
  v_until timestamptz := p_valid_until;
  v_code text;
  v_id uuid;
  v_attempt integer := 0;
BEGIN
  IF v_me IS NULL OR NOT COALESCE(private.can_use_app(), false) THEN
    RAISE EXCEPTION 'Please sign in again.' USING ERRCODE = '42501';
  END IF;

  SELECT r.zone_id INTO v_zone_id
  FROM public.residents AS r
  WHERE r.id = p_resident_id AND r.profile_id = v_me AND r.status = 'approved';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'You can only invite visitors to your own approved home.' USING ERRCODE = '42501';
  END IF;

  IF length(v_name) < 2 OR length(v_name) > 80 THEN
    RAISE EXCEPTION 'Enter the visitor''s name.';
  END IF;
  IF v_until IS NULL OR v_until <= v_from THEN
    RAISE EXCEPTION 'The end time must be after the start time.';
  END IF;
  IF v_until <= now() THEN
    RAISE EXCEPTION 'The visit must end in the future.';
  END IF;
  IF v_until - v_from > interval '7 days' THEN
    RAISE EXCEPTION 'A visitor code can last at most 7 days.';
  END IF;
  IF v_from > now() + interval '30 days' THEN
    RAISE EXCEPTION 'Visits can be planned up to 30 days ahead.';
  END IF;

  IF (SELECT count(*) FROM public.visitor_invitations AS i
      WHERE i.created_by = v_me AND i.created_at > now() - interval '24 hours') >= 10 THEN
    RAISE EXCEPTION 'You can create up to 10 visitor codes a day.';
  END IF;

  LOOP
    v_attempt := v_attempt + 1;
    v_code := private.new_access_code();
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.resident_access_codes AS c WHERE c.code = v_code)
                  AND v_attempt < 5;
    BEGIN
      INSERT INTO public.visitor_invitations
        (zone_id, resident_id, created_by, visitor_name, visitor_phone, vehicle_plate,
         valid_from, valid_until, status, visitor_code, single_use)
      VALUES
        (v_zone_id, p_resident_id, v_me, v_name,
         NULLIF(btrim(COALESCE(p_visitor_phone, '')), ''),
         NULLIF(upper(btrim(COALESCE(p_vehicle_plate, ''))), ''),
         v_from, v_until, 'active', v_code, COALESCE(p_single_use, true))
      RETURNING id INTO v_id;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF v_attempt >= 5 THEN RAISE; END IF;
    END;
  END LOOP;

  RETURN QUERY SELECT v_id, v_code, v_from, v_until;
END;
$$;

REVOKE ALL ON FUNCTION public.create_visitor_invitation(uuid, text, text, text, timestamptz, timestamptz, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_visitor_invitation(uuid, text, text, text, timestamptz, timestamptz, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_visitor_invitation(p_invitation_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(private.can_use_app(), false) THEN
    RAISE EXCEPTION 'Please sign in again.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.visitor_invitations AS i
  SET status = 'cancelled'
  WHERE i.id = p_invitation_id
    AND i.status = 'active'
    AND (
      i.created_by = auth.uid()
      OR EXISTS (SELECT 1 FROM public.residents AS r
                 WHERE r.id = i.resident_id AND r.profile_id = auth.uid())
    );

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This visitor code cannot be cancelled.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_visitor_invitation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_visitor_invitation(uuid) TO authenticated;


-- 6. Gate log validation ---------------------------------------------------
-- Same checks as before, but a visitor invitation only has to be active and
-- in its time window for an ALLOWED ENTRY. Denied attempts and exits of
-- already-used single-use codes can now be logged against the invitation.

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

    IF NEW.result = 'allowed' AND NEW.direction = 'entry' THEN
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


-- 7. Gate check: residents and visitors ------------------------------------
-- Replaces the version from 20261215120000 (the result columns change).

DROP FUNCTION IF EXISTS public.verify_access_code(text, text, text);

CREATE FUNCTION public.verify_access_code(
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

  IF v_normalized ~ '^[2-9A-HJ-NP-Z]{8}$' THEN
    v_code := left(v_normalized, 4) || '-' || right(v_normalized, 4);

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
             i.valid_from, i.valid_until, i.visitor_name, i.zone_id,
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
      NULL::text, NULL::text, NULL::timestamptz, v_now;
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
      v_res.address::text, v_res.zone_name::text, NULL::timestamptz, v_now;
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
    v_decision := 'allowed'; v_reason := 'Expected visitor';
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
    v_vis.address::text, v_vis.zone_name::text, v_vis.valid_until, v_now;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_access_code(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_access_code(text, text, text) TO authenticated;


-- 8. Portal data -----------------------------------------------------------
-- Everything the resident portal shows, for the signed-in resident only.

CREATE OR REPLACE FUNCTION public.my_portal()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_me uuid := auth.uid();
  v_result jsonb;
BEGIN
  IF v_me IS NULL OR NOT COALESCE(private.can_use_app(), false)
     OR private.my_role() IS DISTINCT FROM 'resident' THEN
    RAISE EXCEPTION 'The resident portal is for resident accounts.' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'full_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = v_me),

    -- The person's own census records (usually one home).
    'homes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'resident_id', r.id,
        'full_name', r.full_name,
        'resident_type', r.resident_type,
        'status', r.status,
        'person_code', r.person_code,
        'property_code', p.property_code,
        'address', p.address,
        'property_name', p.property_name,
        'zone_name', z.name,
        'household_code', h.household_code,
        'access_code', (
          SELECT jsonb_build_object('code', c.code, 'issued_at', c.issued_at)
          FROM public.resident_access_codes c
          WHERE c.resident_id = r.id AND c.status = 'active' AND r.status = 'approved'
        ),
        'household_members', CASE WHEN r.status = 'approved' AND r.household_id IS NOT NULL THEN COALESCE((
          SELECT jsonb_agg(jsonb_build_object('full_name', m.full_name, 'resident_type', m.resident_type)
                           ORDER BY m.is_household_head DESC, m.full_name)
          FROM public.residents m
          WHERE m.household_id = r.household_id AND m.status = 'approved'
        ), '[]'::jsonb) ELSE '[]'::jsonb END,
        'vehicles', CASE WHEN r.status = 'approved' THEN COALESCE((
          SELECT jsonb_agg(jsonb_build_object('plate', v.plate_number, 'type', v.vehicle_type, 'status', v.status))
          FROM public.vehicles v
          WHERE v.resident_id = r.id
        ), '[]'::jsonb) ELSE '[]'::jsonb END
      ) ORDER BY (r.resident_type IN ('landlord', 'owner')), r.created_at)
      FROM public.residents r
      JOIN public.properties p ON p.id = r.property_id
      JOIN public.zones z ON z.id = r.zone_id
      LEFT JOIN public.households h ON h.id = r.household_id
      WHERE r.profile_id = v_me
    ), '[]'::jsonb),

    -- Visitor codes this person created in the last 60 days.
    'visitors', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id,
        'resident_id', i.resident_id,
        'visitor_name', i.visitor_name,
        'visitor_phone', i.visitor_phone,
        'vehicle_plate', i.vehicle_plate,
        'visitor_code', i.visitor_code,
        'valid_from', i.valid_from,
        'valid_until', i.valid_until,
        'single_use', i.single_use,
        'status', CASE WHEN i.status = 'active' AND i.valid_until < now() THEN 'expired' ELSE i.status END,
        'used_at', i.used_at,
        'arrived_at', (SELECT min(g.occurred_at) FROM public.gate_access_logs g
                       WHERE g.invitation_id = i.id AND g.direction = 'entry' AND g.result = 'allowed')
      ) ORDER BY i.created_at DESC)
      FROM public.visitor_invitations i
      WHERE i.created_by = v_me AND i.created_at > now() - interval '60 days'
    ), '[]'::jsonb),

    -- Landlords: every unit in their buildings and the people living there.
    'landlord_properties', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'property_code', lp.property_code,
        'address', lp.address,
        'building_code', b.building_code,
        'building_name', COALESCE(b.building_name, b.physical_house_number),
        'units', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'property_code', u.property_code,
            'address', u.address,
            'property_name', u.property_name,
            'households', (SELECT count(*) FROM public.households hh
                           WHERE hh.property_id = u.id AND hh.status = 'approved'),
            'people', COALESCE((
              SELECT jsonb_agg(jsonb_build_object('full_name', o.full_name, 'resident_type', o.resident_type)
                               ORDER BY o.resident_type, o.full_name)
              FROM public.residents o
              WHERE o.property_id = u.id AND o.status = 'approved'
            ), '[]'::jsonb)
          ) ORDER BY u.property_code)
          FROM public.properties u
          WHERE (lp.building_id IS NOT NULL AND u.building_id = lp.building_id)
             OR (lp.building_id IS NULL AND u.id = lp.id)
        ), '[]'::jsonb)
      ) ORDER BY lp.property_code)
      FROM (
        SELECT DISTINCT ON (COALESCE(pp.building_id, pp.id)) pp.*
        FROM public.residents lr
        JOIN public.properties pp ON pp.id = lr.property_id
        WHERE lr.profile_id = v_me
          AND lr.status = 'approved'
          AND lr.resident_type IN ('landlord', 'owner')
        ORDER BY COALESCE(pp.building_id, pp.id), pp.property_code
      ) AS lp
      LEFT JOIN public.buildings b ON b.id = lp.building_id
    ), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.my_portal() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_portal() TO authenticated;
