-- Resident sign-in on approval, and group visitor codes.
-- Run AFTER 20261216130000_six_digit_activation_codes.sql.
--
-- * When an admin approves a resident who has a phone number, the app
--   (resident-login edge function) creates their account with a 6-character
--   temporary password. They sign in on the normal page and must choose
--   their own password. Activation codes are removed.
-- * People sharing one phone number share one account: the account holder
--   sees every home linked to it.
-- * Visitor codes can be for a group ("6 people"), and admins can create
--   visitor codes for residents who have no smartphone.


-- 1. Activation codes are no longer used -----------------------------------

DROP FUNCTION IF EXISTS public.issue_resident_activation(uuid);
DROP FUNCTION IF EXISTS public.complete_resident_activation(text, text, uuid);
DROP FUNCTION IF EXISTS public.check_resident_activation(text, text);
DROP FUNCTION IF EXISTS private.new_activation_code();
DROP TABLE IF EXISTS private.resident_activations;


-- 2. Resident accounts -------------------------------------------------------

-- Called with the admin's own login. Checks they may manage this resident and
-- says which account (if any) already owns the resident's phone number.
CREATE OR REPLACE FUNCTION public.resident_login_target(p_resident_id uuid)
RETURNS TABLE (
  resident_id uuid,
  full_name text,
  phone text,
  account_id uuid,
  account_role text,
  account_name text,
  account_active boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_res record;
  v_phone text;
BEGIN
  IF NOT COALESCE(private.can_use_app(), false)
     OR private.my_role() NOT IN ('central_admin', 'zone_admin') THEN
    RAISE EXCEPTION 'Only administrators can set up resident sign-in.' USING ERRCODE = '42501';
  END IF;

  SELECT r.id, r.zone_id, r.status, r.full_name, r.phone, r.profile_id
    INTO v_res
  FROM public.residents AS r
  WHERE r.id = p_resident_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Resident not found.';
  END IF;
  IF NOT COALESCE(private.can_manage_zone(v_res.zone_id), false) THEN
    RAISE EXCEPTION 'You can only set up sign-in for residents in your zone.' USING ERRCODE = '42501';
  END IF;
  IF v_res.status <> 'approved' THEN
    RAISE EXCEPTION 'Approve this resident first.';
  END IF;

  v_phone := private.normalize_ng_phone(v_res.phone);
  IF v_phone IS NULL THEN
    RAISE EXCEPTION 'NO_PHONE';
  END IF;

  RETURN QUERY
  SELECT v_res.id, v_res.full_name::text, v_phone, p.id, p.role::text, p.full_name::text, p.active
  FROM (SELECT 1) AS one
  LEFT JOIN LATERAL (
    SELECT p.id, p.role, p.full_name, p.active
    FROM public.profiles AS p
    WHERE p.id = v_res.profile_id
       OR (p.phone = v_phone AND (p.active OR p.role IN ('resident', 'pending')))
    ORDER BY (p.id = v_res.profile_id) DESC, p.active DESC
    LIMIT 1
  ) AS p ON true;
END;
$$;

REVOKE ALL ON FUNCTION public.resident_login_target(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resident_login_target(uuid) TO authenticated;

-- Used only by the resident-login edge function (service role): makes the
-- account a resident account and links it to the census record.
CREATE OR REPLACE FUNCTION public.link_resident_login(
  p_resident_id uuid,
  p_profile_id uuid,
  p_must_change boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text;
  v_name text;
  v_role text;
BEGIN
  SELECT private.normalize_ng_phone(r.phone), r.full_name INTO v_phone, v_name
  FROM public.residents AS r
  WHERE r.id = p_resident_id AND r.status = 'approved';
  IF NOT FOUND OR v_phone IS NULL THEN
    RAISE EXCEPTION 'RESIDENT_NOT_READY';
  END IF;

  SELECT p.role INTO v_role FROM public.profiles AS p WHERE p.id = p_profile_id;
  IF NOT FOUND OR v_role NOT IN ('pending', 'resident') THEN
    RAISE EXCEPTION 'ACCOUNT_CONFLICT';
  END IF;

  UPDATE public.profiles
  SET role = 'resident',
      zone_id = NULL,
      phone = v_phone,
      active = true,
      must_change_password = CASE WHEN p_must_change THEN true ELSE must_change_password END,
      full_name = CASE WHEN btrim(COALESCE(full_name, '')) = '' THEN v_name ELSE full_name END
  WHERE id = p_profile_id;

  PERFORM set_config('irepo.allow_profile_link', 'on', true);
  UPDATE public.residents SET profile_id = p_profile_id WHERE id = p_resident_id;
  PERFORM set_config('irepo.allow_profile_link', 'off', true);
END;
$$;

REVOKE ALL ON FUNCTION public.link_resident_login(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.link_resident_login(uuid, uuid, boolean) TO service_role;


-- 3. Group visits ----------------------------------------------------------

ALTER TABLE public.visitor_invitations
  ADD COLUMN IF NOT EXISTS party_size smallint NOT NULL DEFAULT 1
    CHECK (party_size BETWEEN 1 AND 30);


-- 4. Create / cancel visitor codes -----------------------------------------
-- Residents: for their own approved home, 10 codes a day.
-- Admins: for any approved resident in a zone they manage (for residents
-- without a smartphone), 100 codes a day.

DROP FUNCTION IF EXISTS public.create_visitor_invitation(uuid, text, text, text, timestamptz, timestamptz, boolean);

CREATE OR REPLACE FUNCTION public.create_visitor_invitation(
  p_resident_id uuid,
  p_visitor_name text,
  p_visitor_phone text DEFAULT NULL,
  p_vehicle_plate text DEFAULT NULL,
  p_valid_from timestamptz DEFAULT now(),
  p_valid_until timestamptz DEFAULT now() + interval '12 hours',
  p_single_use boolean DEFAULT true,
  p_party_size integer DEFAULT 1
)
RETURNS TABLE (invitation_id uuid, visitor_code text, valid_from timestamptz, valid_until timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_me uuid := auth.uid();
  v_role text := private.my_role();
  v_res record;
  v_name text := btrim(COALESCE(p_visitor_name, ''));
  v_party integer := COALESCE(p_party_size, 1);
  v_from timestamptz := GREATEST(COALESCE(p_valid_from, now()), now() - interval '5 minutes');
  v_until timestamptz := p_valid_until;
  v_daily_limit integer;
  v_code text;
  v_id uuid;
  v_attempt integer := 0;
BEGIN
  IF v_me IS NULL OR NOT COALESCE(private.can_use_app(), false) THEN
    RAISE EXCEPTION 'Please sign in again.' USING ERRCODE = '42501';
  END IF;

  SELECT r.zone_id, r.status, r.profile_id INTO v_res
  FROM public.residents AS r
  WHERE r.id = p_resident_id;

  IF NOT FOUND OR v_res.status <> 'approved' THEN
    RAISE EXCEPTION 'Visitor codes can only be made for an approved resident.';
  END IF;

  IF v_role = 'resident' THEN
    IF v_res.profile_id IS DISTINCT FROM v_me THEN
      RAISE EXCEPTION 'You can only invite visitors to your own home.' USING ERRCODE = '42501';
    END IF;
    v_daily_limit := 10;
  ELSIF v_role IN ('central_admin', 'zone_admin') THEN
    IF NOT COALESCE(private.can_manage_zone(v_res.zone_id), false) THEN
      RAISE EXCEPTION 'You can only make visitor codes for residents in your zone.' USING ERRCODE = '42501';
    END IF;
    v_daily_limit := 100;
  ELSE
    RAISE EXCEPTION 'You are not permitted to create visitor codes.' USING ERRCODE = '42501';
  END IF;

  IF length(v_name) < 2 OR length(v_name) > 80 THEN
    RAISE EXCEPTION 'Enter the visitor''s name.';
  END IF;
  IF v_party < 1 OR v_party > 30 THEN
    RAISE EXCEPTION 'A visitor code can cover 1 to 30 people.';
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
      WHERE i.created_by = v_me AND i.created_at > now() - interval '24 hours') >= v_daily_limit THEN
    RAISE EXCEPTION 'You can create up to % visitor codes a day.', v_daily_limit;
  END IF;

  LOOP
    v_attempt := v_attempt + 1;
    v_code := private.new_access_code();
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.resident_access_codes AS c WHERE c.code = v_code)
                  AND v_attempt < 5;
    BEGIN
      INSERT INTO public.visitor_invitations
        (zone_id, resident_id, created_by, visitor_name, visitor_phone, vehicle_plate,
         valid_from, valid_until, status, visitor_code, single_use, party_size)
      VALUES
        (v_res.zone_id, p_resident_id, v_me, v_name,
         NULLIF(btrim(COALESCE(p_visitor_phone, '')), ''),
         NULLIF(upper(btrim(COALESCE(p_vehicle_plate, ''))), ''),
         v_from, v_until, 'active', v_code, COALESCE(p_single_use, true), v_party)
      RETURNING id INTO v_id;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF v_attempt >= 5 THEN RAISE; END IF;
    END;
  END LOOP;

  RETURN QUERY SELECT v_id, v_code, v_from, v_until;
END;
$$;

REVOKE ALL ON FUNCTION public.create_visitor_invitation(uuid, text, text, text, timestamptz, timestamptz, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_visitor_invitation(uuid, text, text, text, timestamptz, timestamptz, boolean, integer) TO authenticated;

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
      OR (private.my_role() IN ('central_admin', 'zone_admin')
          AND COALESCE(private.can_manage_zone(i.zone_id), false))
    );

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This visitor code cannot be cancelled.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_visitor_invitation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_visitor_invitation(uuid) TO authenticated;


-- 5. Gate check shows the group size -------------------------------------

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


-- 6. Portal: group size, and codes the office made for the resident ------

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

    -- Visitor codes for this person's homes (their own, or made for them by
    -- the estate office) from the last 60 days.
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
        'party_size', i.party_size,
        'created_by_office', i.created_by IS DISTINCT FROM v_me,
        'status', CASE WHEN i.status = 'active' AND i.valid_until < now() THEN 'expired' ELSE i.status END,
        'used_at', i.used_at,
        'arrived_at', (SELECT min(g.occurred_at) FROM public.gate_access_logs g
                       WHERE g.invitation_id = i.id AND g.direction = 'entry' AND g.result = 'allowed')
      ) ORDER BY i.created_at DESC)
      FROM public.visitor_invitations i
      WHERE i.created_at > now() - interval '60 days'
        AND (i.created_by = v_me
             OR EXISTS (SELECT 1 FROM public.residents hr
                        WHERE hr.id = i.resident_id AND hr.profile_id = v_me))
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
