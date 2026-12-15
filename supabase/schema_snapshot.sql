--
-- PostgreSQL database dump
--

\restrict z6lbhAowA0xvRcwryVV8QVoJG1sdr66mXPthIbEoby3XqbfOMX3D6XsLJnFVpN5

-- Dumped from database version 17.11
-- Dumped by pg_dump version 19.0

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: private; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA private;


--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA public;


--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: assign_building_code(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.assign_building_code() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_street_code text;
    v_street_zone uuid;
    v_next_number bigint;
BEGIN
    SELECT s.street_code, s.zone_id
    INTO v_street_code, v_street_zone
    FROM public.streets AS s
    WHERE s.id = NEW.street_id;

    IF v_street_code IS NULL THEN
        RAISE EXCEPTION 'Street not found';
    END IF;

    IF v_street_zone <> NEW.zone_id THEN
        RAISE EXCEPTION 'Building zone must match street zone';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.street_id IS DISTINCT FROM OLD.street_id
           OR NEW.building_number IS DISTINCT FROM OLD.building_number
           OR NEW.building_code IS DISTINCT FROM OLD.building_code THEN
            RAISE EXCEPTION
                'Street, building number and building code cannot be changed directly';
        END IF;

        RETURN NEW;
    END IF;

    INSERT INTO private.building_code_counters
        (street_id, last_number)
    VALUES (NEW.street_id, 1)
    ON CONFLICT (street_id)
    DO UPDATE SET last_number =
        private.building_code_counters.last_number + 1
    RETURNING last_number INTO v_next_number;

    NEW.building_number := v_next_number;
    NEW.building_code :=
        v_street_code || '-B' ||
        lpad(v_next_number::text, 3, '0');

    RETURN NEW;
END;
$$;


--
-- Name: assign_household_code(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.assign_household_code() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    zone_code text;
    next_number bigint;
BEGIN
    IF NEW.household_code IS NOT NULL
       AND btrim(NEW.household_code) <> '' THEN
        RETURN NEW;
    END IF;

    SELECT z.code
    INTO zone_code
    FROM public.zones AS z
    WHERE z.id = NEW.zone_id;

    IF zone_code IS NULL THEN
        RAISE EXCEPTION 'Cannot generate household code: zone not found';
    END IF;

    INSERT INTO private.household_code_counters (zone_id, last_number)
    VALUES (NEW.zone_id, 1)
    ON CONFLICT (zone_id)
    DO UPDATE SET last_number =
        private.household_code_counters.last_number + 1
    RETURNING last_number INTO next_number;

    NEW.household_code :=
        'IRE-' || zone_code || '-HH-' ||
        lpad(next_number::text, 4, '0');

    RETURN NEW;
END;
$$;


--
-- Name: assign_resident_codes(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.assign_resident_codes() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'private'
    AS $$
BEGIN
    IF NEW.person_code IS NULL OR trim(NEW.person_code) = '' THEN
        NEW.person_code :=
            private.generate_irepo_code(NEW.zone_id, 'PR');
    END IF;

    IF NEW.resident_type = 'landlord'
       AND (NEW.landlord_code IS NULL OR trim(NEW.landlord_code) = '') THEN
        NEW.landlord_code :=
            private.generate_irepo_code(NEW.zone_id, 'LD');
    END IF;

    IF NEW.resident_type = 'tenant'
       AND (NEW.tenant_code IS NULL OR trim(NEW.tenant_code) = '') THEN
        NEW.tenant_code :=
            private.generate_irepo_code(NEW.zone_id, 'TT');
    END IF;

    RETURN NEW;
END;
$$;


--
-- Name: assign_shop_code(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.assign_shop_code() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'private'
    AS $$
BEGIN
    IF NEW.property_type = 'shop'
       AND (NEW.shop_code IS NULL OR trim(NEW.shop_code) = '') THEN
        NEW.shop_code :=
            private.generate_irepo_code(NEW.zone_id, 'SH');
    END IF;

    RETURN NEW;
END;
$$;


--
-- Name: can_census_zone(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.can_census_zone(p_zone_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
    SELECT COALESCE(
        private.can_manage_zone(p_zone_id)
        OR private.has_active_census_assignment(p_zone_id),
        false
    );
$$;


--
-- Name: can_manage_zone(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.can_manage_zone(p_zone_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce(
    private.my_role() = 'central_admin'
    or (
      private.my_role() = 'zone_admin'
      and private.my_zone() = p_zone_id
    ),
    false
  );
$$;


--
-- Name: can_read_zone(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.can_read_zone(p_zone_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT COALESCE(
    private.my_role() IN ('central_admin', 'zone_admin')
    OR (
      private.my_role() = 'census_officer'
      AND private.my_zone() = p_zone_id
      AND private.has_active_census_assignment(p_zone_id)
    ),
    false
  );
$$;


--
-- Name: can_use_app(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.can_use_app() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = (SELECT auth.uid())
      AND p.active IS TRUE
      AND COALESCE(p.must_change_password, false) IS FALSE
  );
$$;


--
-- Name: generate_irepo_code(uuid, text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.generate_irepo_code(p_zone_id uuid, p_code_type text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'private'
    AS $$
DECLARE
    zone_code text;
    next_number bigint;
BEGIN
    IF p_code_type NOT IN ('PR', 'LD', 'TT', 'SH') THEN
        RAISE EXCEPTION 'Unsupported Irepo code type: %', p_code_type;
    END IF;

    SELECT upper(trim(z.code))
      INTO zone_code
      FROM public.zones AS z
     WHERE z.id = p_zone_id;

    IF zone_code IS NULL OR zone_code = '' THEN
        RAISE EXCEPTION 'Cannot generate a code for this zone';
    END IF;

    INSERT INTO private.irepo_code_counters
        (zone_id, code_type, last_number)
    VALUES
        (p_zone_id, p_code_type, 1)
    ON CONFLICT (zone_id, code_type)
    DO UPDATE SET
        last_number = private.irepo_code_counters.last_number + 1
    RETURNING last_number INTO next_number;

    RETURN 'IRE-' || zone_code || '-' || p_code_type || '-'
           || lpad(next_number::text, 4, '0');
END;
$$;


--
-- Name: generate_property_code(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.generate_property_code() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'private'
    AS $$
DECLARE
  zone_prefix text;
  next_number bigint;
BEGIN
  zone_prefix := CASE NEW.zone_id
    WHEN '73bc4d17-4971-4187-9814-875229e2c636'::uuid THEN 'IRE-A-'
    WHEN '0dcd0716-2c2f-4b5e-81f2-71b51436cbe6'::uuid THEN 'IRE-B-'
    WHEN '873097f3-de78-40bc-b8d6-aa2f8ee67938'::uuid THEN 'IRE-C-'
    WHEN '40cb3596-4758-4a4d-8b30-ce295d0edd00'::uuid THEN 'IRE-D-'
    ELSE NULL
  END;

  IF zone_prefix IS NULL THEN
    RAISE EXCEPTION 'Cannot generate a property code for this zone_id';
  END IF;

  INSERT INTO private.property_code_counters (zone_id, last_number)
  VALUES (NEW.zone_id, 1)
  ON CONFLICT (zone_id)
  DO UPDATE SET last_number =
    private.property_code_counters.last_number + 1
  RETURNING last_number INTO next_number;

  NEW.property_code :=
    zone_prefix || LPAD(next_number::text, 4, '0');

  RETURN NEW;
END;
$$;


--
-- Name: handle_new_user(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  insert into public.profiles (id, full_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', '')
  )
  on conflict (id) do nothing;

  return new;
end;
$$;


--
-- Name: has_active_census_assignment(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.has_active_census_assignment(p_zone_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
    SELECT COALESCE(
        EXISTS (
            SELECT 1
            FROM public.profiles p
            JOIN public.census_campaign_officers co
              ON co.officer_id = p.id
             AND co.zone_id = p.zone_id
            JOIN public.census_campaigns c
              ON c.id = co.campaign_id
            WHERE p.id = (SELECT auth.uid())
              AND p.active = true
              AND p.role = 'census_officer'
              AND p.zone_id = p_zone_id
              AND co.revoked_at IS NULL
              AND c.status = 'active'
        ),
        false
    );
$$;


--
-- Name: my_role(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.my_role() RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select p.role
  from public.profiles p
  where p.id = (select auth.uid())
    and p.active = true
  limit 1;
$$;


--
-- Name: my_zone(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.my_zone() RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select p.zone_id
  from public.profiles p
  where p.id = (select auth.uid())
    and p.active = true
  limit 1;
$$;


--
-- Name: validate_gate_access_event(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.validate_gate_access_event() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_zone_id uuid;
  v_resident_id uuid;
  v_invitation_status text;
  v_valid_from timestamptz;
  v_valid_until timestamptz;
BEGIN
  -- Validate a linked resident.
  IF NEW.resident_id IS NOT NULL THEN
    SELECT r.zone_id
      INTO v_zone_id
    FROM public.residents r
    WHERE r.id = NEW.resident_id;

    IF NOT FOUND OR v_zone_id IS DISTINCT FROM NEW.zone_id THEN
      RAISE EXCEPTION 'Resident does not belong to the event zone';
    END IF;
  END IF;

  -- Validate a linked vehicle and its associated resident.
  IF NEW.vehicle_id IS NOT NULL THEN
    SELECT v.zone_id, v.resident_id
      INTO v_zone_id, v_resident_id
    FROM public.vehicles v
    WHERE v.id = NEW.vehicle_id;

    IF NOT FOUND OR v_zone_id IS DISTINCT FROM NEW.zone_id THEN
      RAISE EXCEPTION 'Vehicle does not belong to the event zone';
    END IF;

    IF v_resident_id IS NOT NULL
       AND NEW.resident_id IS NOT NULL
       AND v_resident_id IS DISTINCT FROM NEW.resident_id THEN
      RAISE EXCEPTION 'Vehicle and resident do not match';
    END IF;
  END IF;

  -- Validate a linked visitor invitation.
  IF NEW.invitation_id IS NOT NULL THEN
    SELECT i.zone_id, i.resident_id, i.status,
           i.valid_from, i.valid_until
      INTO v_zone_id, v_resident_id, v_invitation_status,
           v_valid_from, v_valid_until
    FROM public.visitor_invitations i
    WHERE i.id = NEW.invitation_id;

    IF NOT FOUND OR v_zone_id IS DISTINCT FROM NEW.zone_id THEN
      RAISE EXCEPTION 'Invitation does not belong to the event zone';
    END IF;

    IF v_invitation_status <> 'active' THEN
      RAISE EXCEPTION 'Invitation is not active';
    END IF;

    IF now() < v_valid_from OR now() > v_valid_until THEN
      RAISE EXCEPTION 'Invitation is outside its validity window';
    END IF;

    IF v_resident_id IS NOT NULL
       AND NEW.resident_id IS NOT NULL
       AND v_resident_id IS DISTINCT FROM NEW.resident_id THEN
      RAISE EXCEPTION 'Invitation host and event resident do not match';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: assign_census_officer(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.assign_census_officer(p_campaign_id uuid, p_officer_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_role text;
    v_officer_zone uuid;
    v_officer_role text;
    v_officer_active boolean;
    v_campaign_status text;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'You must be signed in';
    END IF;

    SELECT p.role
    INTO v_role
    FROM public.profiles p
    WHERE p.id = v_user_id
      AND p.active = true;

    IF v_role IS NULL
       OR v_role NOT IN ('central_admin', 'zone_admin') THEN
        RAISE EXCEPTION 'You cannot assign census officers';
    END IF;

    SELECT p.zone_id, p.role, p.active
    INTO v_officer_zone, v_officer_role, v_officer_active
    FROM public.profiles p
    WHERE p.id = p_officer_id;

    IF NOT FOUND
       OR v_officer_role IS DISTINCT FROM 'census_officer'
       OR v_officer_active IS DISTINCT FROM true
       OR v_officer_zone IS NULL THEN
        RAISE EXCEPTION 'An active census officer profile is required';
    END IF;

    IF v_role = 'zone_admin'
       AND NOT private.can_manage_zone(v_officer_zone) THEN
        RAISE EXCEPTION 'Zone Admins can assign officers only in their own zone';
    END IF;

    SELECT c.status
    INTO v_campaign_status
    FROM public.census_campaigns c
    WHERE c.id = p_campaign_id
    FOR UPDATE;

    IF NOT FOUND OR v_campaign_status = 'closed' THEN
        RAISE EXCEPTION 'Campaign not found or already closed';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.census_campaign_zones cz
        WHERE cz.campaign_id = p_campaign_id
          AND cz.zone_id = v_officer_zone
    ) THEN
        RAISE EXCEPTION 'Officer zone is not included in this campaign';
    END IF;

    INSERT INTO public.census_campaign_officers (
        campaign_id, officer_id, zone_id, assigned_by,
        assigned_at, revoked_at, revoked_by
    )
    VALUES (
        p_campaign_id, p_officer_id, v_officer_zone, v_user_id,
        now(), NULL, NULL
    )
    ON CONFLICT (campaign_id, officer_id)
    DO UPDATE SET
        zone_id = EXCLUDED.zone_id,
        assigned_by = EXCLUDED.assigned_by,
        assigned_at = now(),
        revoked_at = NULL,
        revoked_by = NULL;

    INSERT INTO public.census_campaign_history (
        campaign_id, zone_id, officer_id, action, changed_by, note
    )
    VALUES (
        p_campaign_id, v_officer_zone, p_officer_id,
        'officer_assigned', v_user_id, 'Officer assigned to campaign'
    );
END;
$$;


--
-- Name: check_edge_function_rate_limit(text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.check_edge_function_rate_limit(p_rate_key text, p_limit integer, p_window_seconds integer) RETURNS TABLE(allowed boolean, retry_after_seconds integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_started timestamptz;
  v_count integer;
  v_retry integer;
BEGIN
  IF p_rate_key IS NULL
     OR length(p_rate_key) < 1
     OR length(p_rate_key) > 128
     OR p_limit IS NULL
     OR p_limit < 1
     OR p_limit > 1000
     OR p_window_seconds IS NULL
     OR p_window_seconds < 1
     OR p_window_seconds > 86400
  THEN
    RAISE EXCEPTION 'Invalid rate-limit parameters';
  END IF;

  SELECT r.window_started_at, r.request_count
    INTO v_started, v_count
  FROM private.edge_function_rate_limits AS r
  WHERE r.rate_key = p_rate_key;

  IF NOT FOUND
     OR v_started + pg_catalog.make_interval(secs => p_window_seconds)
        <= pg_catalog.clock_timestamp()
  THEN
    RETURN QUERY SELECT true, 0;
    RETURN;
  END IF;

  v_retry := GREATEST(
    0,
    CEIL(
      EXTRACT(
        EPOCH FROM (
          v_started
          + pg_catalog.make_interval(secs => p_window_seconds)
          - pg_catalog.clock_timestamp()
        )
      )
    )::integer
  );

  RETURN QUERY SELECT (v_count < p_limit), v_retry;
END;
$$;


--
-- Name: complete_active_census_street(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_active_census_street(p_zone_id uuid, p_note text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_active_street_id uuid;
    v_status text;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'You must be signed in';
    END IF;

    IF NOT private.can_manage_zone(p_zone_id) THEN
        RAISE EXCEPTION 'You are not authorised to manage this zone';
    END IF;

    SELECT zcs.active_street_id, zcs.street_status
      INTO v_active_street_id, v_status
    FROM public.zone_census_settings zcs
    WHERE zcs.zone_id = p_zone_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Census settings have not been configured for this zone';
    END IF;

    IF v_active_street_id IS NULL OR v_status <> 'in_progress' THEN
        RAISE EXCEPTION 'There is no active street in progress to complete';
    END IF;

    UPDATE public.zone_census_settings
    SET street_status = 'completed',
        updated_by = auth.uid(),
        updated_at = pg_catalog.now()
    WHERE zone_id = p_zone_id;

    INSERT INTO public.street_census_history (
        zone_id,
        previous_street_id,
        new_street_id,
        action,
        changed_by,
        note
    )
    VALUES (
        p_zone_id,
        v_active_street_id,
        NULL,
        'completed',
        auth.uid(),
        NULLIF(pg_catalog.btrim(p_note), '')
    );
END;
$$;


--
-- Name: consume_edge_function_rate_limit(text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.consume_edge_function_rate_limit(p_rate_key text, p_limit integer, p_window_seconds integer) RETURNS TABLE(allowed boolean, retry_after_seconds integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_started timestamptz;
  v_count integer;
  v_retry integer;
BEGIN
  IF p_rate_key IS NULL
     OR length(p_rate_key) < 1
     OR length(p_rate_key) > 128
     OR p_limit IS NULL
     OR p_limit < 1
     OR p_limit > 1000
     OR p_window_seconds IS NULL
     OR p_window_seconds < 1
     OR p_window_seconds > 86400
  THEN
    RAISE EXCEPTION 'Invalid rate-limit parameters';
  END IF;

  INSERT INTO private.edge_function_rate_limits AS current_limit
    (rate_key, window_started_at, request_count)
  VALUES
    (p_rate_key, pg_catalog.clock_timestamp(), 1)
  ON CONFLICT (rate_key) DO UPDATE
  SET
    window_started_at = CASE
      WHEN current_limit.window_started_at
           + pg_catalog.make_interval(secs => p_window_seconds)
           <= pg_catalog.clock_timestamp()
      THEN pg_catalog.clock_timestamp()
      ELSE current_limit.window_started_at
    END,
    request_count = CASE
      WHEN current_limit.window_started_at
           + pg_catalog.make_interval(secs => p_window_seconds)
           <= pg_catalog.clock_timestamp()
      THEN 1
      ELSE current_limit.request_count + 1
    END
  RETURNING current_limit.window_started_at, current_limit.request_count
  INTO v_started, v_count;

  v_retry := GREATEST(
    0,
    CEIL(
      EXTRACT(
        EPOCH FROM (
          v_started
          + pg_catalog.make_interval(secs => p_window_seconds)
          - pg_catalog.clock_timestamp()
        )
      )
    )::integer
  );

  IF pg_catalog.random() < 0.01 THEN
    DELETE FROM private.edge_function_rate_limits
    WHERE window_started_at
      < pg_catalog.clock_timestamp() - INTERVAL '1 day';
  END IF;

  RETURN QUERY SELECT (v_count <= p_limit), v_retry;
END;
$$;


--
-- Name: create_building_draft(uuid, uuid, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_building_draft(p_zone_id uuid, p_street_id uuid, p_physical_house_number text DEFAULT NULL::text, p_building_name text DEFAULT NULL::text, p_notes text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
    v_building_id uuid;
    v_active_street_id uuid;
    v_street_status text;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'You must be signed in to register a building';
    END IF;

    IF NOT private.can_census_zone(p_zone_id) THEN
        RAISE EXCEPTION 'You are not authorised to register buildings in this zone';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.streets AS s
        WHERE s.id = p_street_id
          AND s.zone_id = p_zone_id
    ) THEN
        RAISE EXCEPTION 'The selected street does not belong to this zone';
    END IF;

    SELECT zcs.active_street_id, zcs.street_status
    INTO v_active_street_id, v_street_status
    FROM public.zone_census_settings AS zcs
    WHERE zcs.zone_id = p_zone_id;

    IF v_active_street_id IS DISTINCT FROM p_street_id
       OR v_street_status IS DISTINCT FROM 'in_progress' THEN
        RAISE EXCEPTION
            'Buildings can only be registered on the zone''s active street while its census is in progress';
    END IF;

    INSERT INTO public.buildings (
        zone_id,
        street_id,
        physical_house_number,
        building_name,
        notes,
        status
    )
    VALUES (
        p_zone_id,
        p_street_id,
        NULLIF(btrim(p_physical_house_number), ''),
        NULLIF(btrim(p_building_name), ''),
        NULLIF(btrim(p_notes), ''),
        'draft'
    )
    RETURNING id INTO v_building_id;

    RETURN v_building_id;
END;
$$;


--
-- Name: create_census_campaign(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_census_campaign(p_name text, p_description text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_campaign_id uuid;
    v_role text;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'You must be signed in';
    END IF;

    SELECT p.role
    INTO v_role
    FROM public.profiles p
    WHERE p.id = v_user_id
      AND p.active = true;

    IF v_role IS DISTINCT FROM 'central_admin' THEN
        RAISE EXCEPTION 'Only the Central Admin can create campaigns';
    END IF;

    IF p_name IS NULL OR length(btrim(p_name)) = 0 THEN
        RAISE EXCEPTION 'Campaign name is required';
    END IF;

    IF (
        SELECT count(*)
        FROM public.zones
        WHERE code IN ('A', 'B', 'C', 'D')
    ) <> 4 THEN
        RAISE EXCEPTION 'Expected the four estate zones A, B, C and D';
    END IF;

    INSERT INTO public.census_campaigns (
        name, description, created_by
    )
    VALUES (
        btrim(p_name), NULLIF(btrim(p_description), ''), v_user_id
    )
    RETURNING id INTO v_campaign_id;

    INSERT INTO public.census_campaign_zones (campaign_id, zone_id)
    SELECT v_campaign_id, z.id
    FROM public.zones z
    WHERE z.code IN ('A', 'B', 'C', 'D');

    INSERT INTO public.census_campaign_history (
        campaign_id, action, changed_by, note
    )
    VALUES (
        v_campaign_id, 'created', v_user_id, 'Campaign created'
    );

    RETURN v_campaign_id;
END;
$$;


--
-- Name: generate_security_username(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.generate_security_username() RETURNS text
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
  SELECT 'IREPOSEC' ||
         CASE
           WHEN length(seq_value::text) < 3 THEN lpad(seq_value::text, 3, '0')
           ELSE seq_value::text
         END
    FROM (SELECT nextval('public.security_username_seq') AS seq_value) AS generated;
$$;


--
-- Name: review_building_submission(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.review_building_submission(p_submission_id uuid, p_decision text, p_notes text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_role text;
    v_zone_id uuid;
    v_submission public.census_submissions%ROWTYPE;
    v_building public.buildings%ROWTYPE;
    v_stage text;
    v_decision text := lower(btrim(p_decision));
    v_rows integer;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'You must be signed in to review a building';
    END IF;

    IF v_decision IS NULL OR v_decision NOT IN ('approve', 'reject') THEN
        RAISE EXCEPTION 'Decision must be approve or reject';
    END IF;

    SELECT p.role, p.zone_id
    INTO v_role, v_zone_id
    FROM public.profiles p
    WHERE p.id = v_user_id
      AND p.active = true;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'No active staff profile found';
    END IF;

    SELECT cs.*
    INTO v_submission
    FROM public.census_submissions cs
    WHERE cs.id = p_submission_id
      AND cs.target_type = 'building'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Building submission not found';
    END IF;

    SELECT b.*
    INTO v_building
    FROM public.buildings b
    WHERE b.id = v_submission.target_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Submitted building not found';
    END IF;

    IF v_building.zone_id IS DISTINCT FROM v_submission.zone_id THEN
        RAISE EXCEPTION 'Building zone does not match its census submission';
    END IF;

    IF v_role = 'central_admin' THEN
        NULL;
    ELSIF v_role = 'zone_admin'
       AND v_zone_id IS NOT DISTINCT FROM v_submission.zone_id THEN
        NULL;
    ELSE
        RAISE EXCEPTION 'You are not authorized to review this building';
    END IF;

    IF v_submission.status NOT IN ('pending_zone', 'pending_central') THEN
        RAISE EXCEPTION 'This submission is no longer awaiting review';
    END IF;

    v_stage := CASE
        WHEN v_submission.status = 'pending_zone' THEN 'zone'
        ELSE 'central'
    END;

    IF v_stage = 'zone' AND v_role <> 'zone_admin' THEN
        RAISE EXCEPTION 'Zone Admin approval is required first';
    END IF;

    IF v_stage = 'central' AND v_role <> 'central_admin' THEN
        RAISE EXCEPTION 'Central Admin approval is required at this stage';
    END IF;

    UPDATE public.approvals a
    SET decision = CASE
            WHEN v_decision = 'approve' THEN 'approved'
            ELSE 'rejected'
        END,
        reviewed_by = v_user_id,
        notes = p_notes,
        reviewed_at = now()
    WHERE a.submission_id = v_submission.id
      AND a.stage = v_stage
      AND a.decision = 'pending';

    GET DIAGNOSTICS v_rows = ROW_COUNT;

    IF v_rows <> 1 THEN
        RAISE EXCEPTION 'Pending approval record not found for this stage';
    END IF;

    IF v_decision = 'reject' THEN
        UPDATE public.census_submissions
        SET status = 'rejected', updated_at = now()
        WHERE id = v_submission.id;

        UPDATE public.buildings
        SET status = 'rejected'
        WHERE id = v_building.id;

    ELSIF v_stage = 'zone' THEN
        INSERT INTO public.approvals (
            zone_id, submission_id, stage, decision
        )
        VALUES (
            v_submission.zone_id, v_submission.id, 'central', 'pending'
        )
        ON CONFLICT (submission_id, stage) DO NOTHING;

        UPDATE public.census_submissions
        SET status = 'pending_central', updated_at = now()
        WHERE id = v_submission.id;

        UPDATE public.buildings
        SET status = 'pending_central'
        WHERE id = v_building.id;

    ELSE
        UPDATE public.census_submissions
        SET status = 'approved', updated_at = now()
        WHERE id = v_submission.id;

        UPDATE public.buildings
        SET status = 'approved'
        WHERE id = v_building.id;
    END IF;
END;
$$;


--
-- Name: revoke_census_officer_assignment(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.revoke_census_officer_assignment(p_campaign_id uuid, p_officer_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_role text;
    v_zone_id uuid;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'You must be signed in';
    END IF;

    SELECT p.role
    INTO v_role
    FROM public.profiles p
    WHERE p.id = v_user_id
      AND p.active = true;

    SELECT co.zone_id
    INTO v_zone_id
    FROM public.census_campaign_officers co
    WHERE co.campaign_id = p_campaign_id
      AND co.officer_id = p_officer_id
      AND co.revoked_at IS NULL;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active officer assignment not found';
    END IF;

    IF v_role IS NULL
       OR (
           v_role <> 'central_admin'
           AND NOT (
               v_role = 'zone_admin'
               AND private.can_manage_zone(v_zone_id)
           )
       ) THEN
        RAISE EXCEPTION 'You cannot revoke this assignment';
    END IF;

    UPDATE public.census_campaign_officers
    SET revoked_at = now(),
        revoked_by = v_user_id
    WHERE campaign_id = p_campaign_id
      AND officer_id = p_officer_id
      AND revoked_at IS NULL;

    INSERT INTO public.census_campaign_history (
        campaign_id, zone_id, officer_id, action, changed_by, note
    )
    VALUES (
        p_campaign_id, v_zone_id, p_officer_id,
        'officer_assignment_revoked', v_user_id,
        'Officer campaign assignment revoked'
    );
END;
$$;


--
-- Name: rls_auto_enable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


--
-- Name: select_active_census_street(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.select_active_census_street(p_zone_id uuid, p_street_id uuid, p_note text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_previous_street_id uuid;
    v_previous_status text;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'You must be signed in';
    END IF;

    IF NOT private.can_manage_zone(p_zone_id) THEN
        RAISE EXCEPTION 'You are not authorised to manage this zone';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.streets s
        WHERE s.id = p_street_id
          AND s.zone_id = p_zone_id
    ) THEN
        RAISE EXCEPTION 'The selected street does not belong to this zone';
    END IF;

    SELECT zcs.active_street_id, zcs.street_status
      INTO v_previous_street_id, v_previous_status
    FROM public.zone_census_settings zcs
    WHERE zcs.zone_id = p_zone_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Census settings have not been configured for this zone';
    END IF;

    IF v_previous_street_id = p_street_id
       AND v_previous_status = 'in_progress' THEN
        RETURN;
    END IF;

    IF v_previous_status = 'in_progress'
       AND v_previous_street_id IS NOT NULL THEN
        RAISE EXCEPTION 'Complete the current street before selecting another';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.street_census_history h
        WHERE h.zone_id = p_zone_id
          AND h.action = 'completed'
          AND h.previous_street_id = p_street_id
    ) THEN
        RAISE EXCEPTION 'This street is already marked as completed';
    END IF;

    UPDATE public.zone_census_settings
    SET active_street_id = p_street_id,
        street_status = 'in_progress',
        updated_by = auth.uid(),
        updated_at = pg_catalog.now()
    WHERE zone_id = p_zone_id;

    INSERT INTO public.street_census_history (
        zone_id, previous_street_id, new_street_id,
        action, changed_by, note
    )
    VALUES (
        p_zone_id, v_previous_street_id, p_street_id,
        'selected', auth.uid(), NULLIF(pg_catalog.btrim(p_note), '')
    );
END;
$$;


--
-- Name: set_census_campaign_status(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_census_campaign_status(p_campaign_id uuid, p_new_status text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_role text;
    v_old_status text;
    v_new_status text := lower(btrim(p_new_status));
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'You must be signed in';
    END IF;

    SELECT p.role
    INTO v_role
    FROM public.profiles p
    WHERE p.id = v_user_id
      AND p.active = true;

    IF v_role IS DISTINCT FROM 'central_admin' THEN
        RAISE EXCEPTION 'Only the Central Admin can change campaign status';
    END IF;

    IF v_new_status IS NULL OR v_new_status NOT IN ('active', 'paused', 'closed') THEN
        RAISE EXCEPTION 'Status must be active, paused or closed';
    END IF;

    SELECT c.status
    INTO v_old_status
    FROM public.census_campaigns c
    WHERE c.id = p_campaign_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Campaign not found';
    END IF;

    IF v_old_status = 'closed' THEN
        RAISE EXCEPTION 'A closed campaign cannot be reopened';
    END IF;

    IF v_new_status = 'active'
       AND v_old_status NOT IN ('created', 'paused') THEN
        RAISE EXCEPTION 'Only a new or paused campaign can be started';
    END IF;

    IF v_new_status = 'paused'
       AND v_old_status <> 'active' THEN
        RAISE EXCEPTION 'Only an active campaign can be paused';
    END IF;

    UPDATE public.census_campaigns
    SET status = v_new_status,
        updated_at = now(),
        started_at = CASE
            WHEN v_new_status = 'active'
            THEN COALESCE(started_at, now())
            ELSE started_at
        END,
        paused_at = CASE
            WHEN v_new_status = 'paused' THEN now()
            ELSE paused_at
        END,
        closed_at = CASE
            WHEN v_new_status = 'closed' THEN now()
            ELSE closed_at
        END
    WHERE id = p_campaign_id;

    INSERT INTO public.census_campaign_history (
        campaign_id, action, changed_by, note
    )
    VALUES (
        p_campaign_id, 'status_changed', v_user_id,
        v_old_status || ' -> ' || v_new_status
    );
END;
$$;


--
-- Name: submit_building_for_review(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_building_for_review(p_building_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_building public.buildings%ROWTYPE;
    v_submission_id uuid;
    v_user_id uuid;
BEGIN
    v_user_id := auth.uid();

    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'You must be signed in to submit a building';
    END IF;

    SELECT b.*
    INTO v_building
    FROM public.buildings AS b
    WHERE b.id = p_building_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Building not found';
    END IF;

    IF NOT private.can_census_zone(v_building.zone_id) THEN
        RAISE EXCEPTION 'You cannot submit buildings in this zone';
    END IF;

    IF v_building.status <> 'draft' THEN
        RAISE EXCEPTION 'Only draft buildings can be submitted';
    END IF;

    INSERT INTO public.census_submissions (
        zone_id,
        target_type,
        target_id,
        submitted_by,
        status
    )
    VALUES (
        v_building.zone_id,
        'building',
        v_building.id,
        v_user_id,
        'pending_zone'
    )
    RETURNING id INTO v_submission_id;

    UPDATE public.buildings
    SET status = 'pending_zone'
    WHERE id = v_building.id;

    INSERT INTO public.approvals (
        zone_id,
        submission_id,
        stage,
        decision
    )
    VALUES (
        v_building.zone_id,
        v_submission_id,
        'zone',
        'pending'
    );

    RETURN v_submission_id;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: building_code_counters; Type: TABLE; Schema: private; Owner: -
--

CREATE TABLE private.building_code_counters (
    street_id uuid NOT NULL,
    last_number bigint DEFAULT 0 NOT NULL,
    CONSTRAINT building_code_counters_last_number_check CHECK ((last_number >= 0))
);


--
-- Name: edge_function_rate_limits; Type: TABLE; Schema: private; Owner: -
--

CREATE TABLE private.edge_function_rate_limits (
    rate_key text NOT NULL,
    window_started_at timestamp with time zone NOT NULL,
    request_count integer NOT NULL,
    CONSTRAINT edge_function_rate_limits_rate_key_check CHECK (((length(rate_key) >= 1) AND (length(rate_key) <= 128))),
    CONSTRAINT edge_function_rate_limits_request_count_check CHECK ((request_count > 0))
);


--
-- Name: household_code_counters; Type: TABLE; Schema: private; Owner: -
--

CREATE TABLE private.household_code_counters (
    zone_id uuid NOT NULL,
    last_number bigint DEFAULT 0 NOT NULL,
    CONSTRAINT household_code_counters_last_number_check CHECK ((last_number >= 0))
);


--
-- Name: irepo_code_counters; Type: TABLE; Schema: private; Owner: -
--

CREATE TABLE private.irepo_code_counters (
    zone_id uuid NOT NULL,
    code_type text NOT NULL,
    last_number bigint DEFAULT 0 NOT NULL,
    CONSTRAINT irepo_code_counters_code_type_check CHECK ((code_type = ANY (ARRAY['PR'::text, 'LD'::text, 'TT'::text, 'SH'::text]))),
    CONSTRAINT irepo_code_counters_last_number_check CHECK ((last_number >= 0))
);


--
-- Name: property_code_counters; Type: TABLE; Schema: private; Owner: -
--

CREATE TABLE private.property_code_counters (
    zone_id uuid NOT NULL,
    last_number bigint DEFAULT 0 NOT NULL
);


--
-- Name: approvals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.approvals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    zone_id uuid NOT NULL,
    submission_id uuid NOT NULL,
    stage text NOT NULL,
    decision text DEFAULT 'pending'::text NOT NULL,
    reviewed_by uuid,
    notes text,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT approvals_decision_check CHECK ((decision = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text]))),
    CONSTRAINT approvals_stage_check CHECK ((stage = ANY (ARRAY['zone'::text, 'central'::text])))
);


--
-- Name: buildings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.buildings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    zone_id uuid NOT NULL,
    street_id uuid NOT NULL,
    building_number integer NOT NULL,
    building_code text NOT NULL,
    physical_house_number text,
    building_name text,
    notes text,
    status text DEFAULT 'draft'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT buildings_building_number_check CHECK ((building_number > 0)),
    CONSTRAINT buildings_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'pending_zone'::text, 'pending_central'::text, 'approved'::text, 'rejected'::text])))
);


--
-- Name: census_campaign_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.census_campaign_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    campaign_id uuid NOT NULL,
    zone_id uuid,
    officer_id uuid,
    action text NOT NULL,
    changed_by uuid NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT census_campaign_history_action_check CHECK ((action = ANY (ARRAY['created'::text, 'status_changed'::text, 'officer_assigned'::text, 'officer_assignment_revoked'::text])))
);


--
-- Name: census_campaign_officers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.census_campaign_officers (
    campaign_id uuid NOT NULL,
    officer_id uuid NOT NULL,
    zone_id uuid NOT NULL,
    assigned_by uuid NOT NULL,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    revoked_by uuid
);


--
-- Name: census_campaign_zones; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.census_campaign_zones (
    campaign_id uuid NOT NULL,
    zone_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: census_campaigns; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.census_campaigns (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    description text,
    status text DEFAULT 'created'::text NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    paused_at timestamp with time zone,
    closed_at timestamp with time zone,
    CONSTRAINT census_campaigns_name_check CHECK ((length(btrim(name)) > 0)),
    CONSTRAINT census_campaigns_status_check CHECK ((status = ANY (ARRAY['created'::text, 'active'::text, 'paused'::text, 'closed'::text])))
);


--
-- Name: census_submissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.census_submissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    zone_id uuid NOT NULL,
    target_type text NOT NULL,
    target_id uuid NOT NULL,
    submitted_by uuid NOT NULL,
    status text DEFAULT 'pending_zone'::text NOT NULL,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT census_submissions_status_check CHECK ((status = ANY (ARRAY['pending_zone'::text, 'pending_central'::text, 'approved'::text, 'rejected'::text]))),
    CONSTRAINT census_submissions_target_type_check CHECK ((target_type = ANY (ARRAY['property'::text, 'household'::text, 'resident'::text, 'vehicle'::text, 'building'::text])))
);


--
-- Name: gate_access_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gate_access_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    zone_id uuid NOT NULL,
    gate_type text NOT NULL,
    direction text NOT NULL,
    event_type text NOT NULL,
    resident_id uuid,
    vehicle_id uuid,
    invitation_id uuid,
    security_officer_id uuid,
    result text NOT NULL,
    notes text,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT gate_access_logs_direction_check CHECK ((direction = ANY (ARRAY['entry'::text, 'exit'::text]))),
    CONSTRAINT gate_access_logs_event_type_check CHECK ((event_type = ANY (ARRAY['resident'::text, 'visitor'::text, 'vehicle'::text, 'other'::text]))),
    CONSTRAINT gate_access_logs_gate_type_check CHECK ((gate_type = ANY (ARRAY['vehicle'::text, 'pedestrian'::text]))),
    CONSTRAINT gate_access_logs_result_check CHECK ((result = ANY (ARRAY['allowed'::text, 'denied'::text])))
);


--
-- Name: households; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.households (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    zone_id uuid NOT NULL,
    property_id uuid NOT NULL,
    household_code text NOT NULL,
    occupancy_type text DEFAULT 'owner_occupied'::text NOT NULL,
    household_size integer DEFAULT 1 NOT NULL,
    notes text,
    status text DEFAULT 'draft'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    building_id uuid,
    CONSTRAINT households_household_size_check CHECK ((household_size > 0)),
    CONSTRAINT households_occupancy_type_check CHECK ((occupancy_type = ANY (ARRAY['owner_occupied'::text, 'tenant_occupied'::text, 'mixed'::text, 'vacant'::text]))),
    CONSTRAINT households_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'pending_zone'::text, 'pending_central'::text, 'approved'::text, 'rejected'::text])))
);


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    full_name text DEFAULT ''::text NOT NULL,
    phone text,
    role text DEFAULT 'pending'::text NOT NULL,
    zone_id uuid,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    username text,
    security_rank text,
    must_change_password boolean DEFAULT false NOT NULL,
    created_by_zone_id uuid,
    CONSTRAINT profiles_check CHECK ((((role = ANY (ARRAY['zone_admin'::text, 'census_officer'::text])) AND (zone_id IS NOT NULL)) OR ((role = 'security_officer'::text) AND (zone_id IS NULL)) OR ((role = ANY (ARRAY['pending'::text, 'central_admin'::text])) AND (zone_id IS NULL)))),
    CONSTRAINT profiles_role_check CHECK ((role = ANY (ARRAY['pending'::text, 'central_admin'::text, 'zone_admin'::text, 'census_officer'::text, 'security_officer'::text]))),
    CONSTRAINT profiles_security_rank_check CHECK ((((role = 'security_officer'::text) AND (security_rank = ANY (ARRAY['officer'::text, 'chief'::text]))) OR ((role <> 'security_officer'::text) AND (security_rank IS NULL) AND (username IS NULL) AND (must_change_password = false))))
);


--
-- Name: properties; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.properties (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    zone_id uuid NOT NULL,
    property_code text NOT NULL,
    address text NOT NULL,
    property_name text,
    property_type text DEFAULT 'residential'::text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    shop_code text,
    street_id uuid,
    building_id uuid,
    CONSTRAINT properties_property_type_check CHECK ((property_type = ANY (ARRAY['residential'::text, 'shop'::text, 'church'::text, 'factory'::text, 'mixed_use'::text, 'other'::text]))),
    CONSTRAINT properties_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'pending_zone'::text, 'pending_central'::text, 'approved'::text, 'rejected'::text])))
);


--
-- Name: residents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.residents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    zone_id uuid NOT NULL,
    household_id uuid,
    property_id uuid NOT NULL,
    full_name text NOT NULL,
    phone text,
    email text,
    resident_type text DEFAULT 'family_member'::text NOT NULL,
    is_household_head boolean DEFAULT false NOT NULL,
    identity_reference text,
    status text DEFAULT 'draft'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    person_code text,
    landlord_code text,
    tenant_code text,
    occupation text,
    employment_status text,
    skills_services text,
    job_opportunities_opt_in boolean DEFAULT false NOT NULL,
    CONSTRAINT residents_resident_type_check CHECK ((resident_type = ANY (ARRAY['landlord'::text, 'tenant'::text, 'owner'::text, 'family_member'::text, 'staff'::text, 'other'::text]))),
    CONSTRAINT residents_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'pending_zone'::text, 'pending_central'::text, 'approved'::text, 'rejected'::text])))
);


--
-- Name: security_username_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.security_username_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: staff_directory; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_directory (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    full_name text NOT NULL,
    phone text,
    role text NOT NULL,
    zone_id uuid NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_directory_full_name_check CHECK (((char_length(TRIM(BOTH FROM full_name)) >= 1) AND (char_length(TRIM(BOTH FROM full_name)) <= 120))),
    CONSTRAINT staff_directory_role_check CHECK ((role = ANY (ARRAY['zone_admin'::text, 'census_officer'::text, 'security_officer'::text])))
);


--
-- Name: street_census_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.street_census_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    zone_id uuid NOT NULL,
    previous_street_id uuid,
    new_street_id uuid,
    action text NOT NULL,
    changed_by uuid,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT street_census_history_action_check CHECK ((action = ANY (ARRAY['street_selected'::text, 'street_completed'::text])))
);


--
-- Name: streets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.streets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    zone_id uuid NOT NULL,
    street_number integer NOT NULL,
    street_name text NOT NULL,
    street_code text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT streets_street_name_check CHECK ((btrim(street_name) <> ''::text)),
    CONSTRAINT streets_street_number_check CHECK ((street_number > 0))
);


--
-- Name: vehicles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vehicles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    zone_id uuid NOT NULL,
    household_id uuid,
    resident_id uuid,
    plate_number text NOT NULL,
    vehicle_type text DEFAULT 'car'::text NOT NULL,
    make text,
    colour text,
    qr_token uuid DEFAULT gen_random_uuid() NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vehicles_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'pending_zone'::text, 'pending_central'::text, 'approved'::text, 'rejected'::text, 'inactive'::text])))
);


--
-- Name: visitor_invitations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.visitor_invitations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    zone_id uuid NOT NULL,
    resident_id uuid,
    created_by uuid,
    visitor_name text NOT NULL,
    visitor_phone text,
    vehicle_plate text,
    access_token uuid DEFAULT gen_random_uuid() NOT NULL,
    valid_from timestamp with time zone DEFAULT now() NOT NULL,
    valid_until timestamp with time zone NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT visitor_invitations_check CHECK ((valid_until > valid_from)),
    CONSTRAINT visitor_invitations_status_check CHECK ((status = ANY (ARRAY['active'::text, 'used'::text, 'cancelled'::text, 'expired'::text])))
);


--
-- Name: zone_census_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.zone_census_settings (
    zone_id uuid NOT NULL,
    active_street_id uuid,
    street_status text DEFAULT 'not_started'::text NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT zone_census_settings_street_status_check CHECK ((street_status = ANY (ARRAY['not_started'::text, 'in_progress'::text, 'completed'::text])))
);


--
-- Name: zones; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.zones (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT zones_code_check CHECK ((code = ANY (ARRAY['A'::text, 'B'::text, 'C'::text, 'D'::text])))
);


--
-- Name: building_code_counters building_code_counters_pkey; Type: CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.building_code_counters
    ADD CONSTRAINT building_code_counters_pkey PRIMARY KEY (street_id);


--
-- Name: edge_function_rate_limits edge_function_rate_limits_pkey; Type: CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.edge_function_rate_limits
    ADD CONSTRAINT edge_function_rate_limits_pkey PRIMARY KEY (rate_key);


--
-- Name: household_code_counters household_code_counters_pkey; Type: CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.household_code_counters
    ADD CONSTRAINT household_code_counters_pkey PRIMARY KEY (zone_id);


--
-- Name: irepo_code_counters irepo_code_counters_pkey; Type: CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.irepo_code_counters
    ADD CONSTRAINT irepo_code_counters_pkey PRIMARY KEY (zone_id, code_type);


--
-- Name: property_code_counters property_code_counters_pkey; Type: CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.property_code_counters
    ADD CONSTRAINT property_code_counters_pkey PRIMARY KEY (zone_id);


--
-- Name: approvals approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approvals
    ADD CONSTRAINT approvals_pkey PRIMARY KEY (id);


--
-- Name: approvals approvals_submission_id_stage_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approvals
    ADD CONSTRAINT approvals_submission_id_stage_key UNIQUE (submission_id, stage);


--
-- Name: buildings buildings_building_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.buildings
    ADD CONSTRAINT buildings_building_code_key UNIQUE (building_code);


--
-- Name: buildings buildings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.buildings
    ADD CONSTRAINT buildings_pkey PRIMARY KEY (id);


--
-- Name: buildings buildings_street_number_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.buildings
    ADD CONSTRAINT buildings_street_number_unique UNIQUE (street_id, building_number);


--
-- Name: census_campaign_history census_campaign_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_campaign_history
    ADD CONSTRAINT census_campaign_history_pkey PRIMARY KEY (id);


--
-- Name: census_campaign_officers census_campaign_officers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_campaign_officers
    ADD CONSTRAINT census_campaign_officers_pkey PRIMARY KEY (campaign_id, officer_id);


--
-- Name: census_campaign_zones census_campaign_zones_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_campaign_zones
    ADD CONSTRAINT census_campaign_zones_pkey PRIMARY KEY (campaign_id, zone_id);


--
-- Name: census_campaigns census_campaigns_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_campaigns
    ADD CONSTRAINT census_campaigns_pkey PRIMARY KEY (id);


--
-- Name: census_submissions census_submissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_submissions
    ADD CONSTRAINT census_submissions_pkey PRIMARY KEY (id);


--
-- Name: gate_access_logs gate_access_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gate_access_logs
    ADD CONSTRAINT gate_access_logs_pkey PRIMARY KEY (id);


--
-- Name: households households_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.households
    ADD CONSTRAINT households_pkey PRIMARY KEY (id);


--
-- Name: households households_zone_id_household_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.households
    ADD CONSTRAINT households_zone_id_household_code_key UNIQUE (zone_id, household_code);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: properties properties_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.properties
    ADD CONSTRAINT properties_pkey PRIMARY KEY (id);


--
-- Name: properties properties_property_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.properties
    ADD CONSTRAINT properties_property_code_key UNIQUE (property_code);


--
-- Name: residents residents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.residents
    ADD CONSTRAINT residents_pkey PRIMARY KEY (id);


--
-- Name: staff_directory staff_directory_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_directory
    ADD CONSTRAINT staff_directory_pkey PRIMARY KEY (id);


--
-- Name: street_census_history street_census_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.street_census_history
    ADD CONSTRAINT street_census_history_pkey PRIMARY KEY (id);


--
-- Name: streets streets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.streets
    ADD CONSTRAINT streets_pkey PRIMARY KEY (id);


--
-- Name: streets streets_street_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.streets
    ADD CONSTRAINT streets_street_code_key UNIQUE (street_code);


--
-- Name: streets streets_zone_name_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.streets
    ADD CONSTRAINT streets_zone_name_unique UNIQUE (zone_id, street_name);


--
-- Name: streets streets_zone_number_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.streets
    ADD CONSTRAINT streets_zone_number_unique UNIQUE (zone_id, street_number);


--
-- Name: vehicles vehicles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vehicles
    ADD CONSTRAINT vehicles_pkey PRIMARY KEY (id);


--
-- Name: vehicles vehicles_qr_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vehicles
    ADD CONSTRAINT vehicles_qr_token_key UNIQUE (qr_token);


--
-- Name: vehicles vehicles_zone_id_plate_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vehicles
    ADD CONSTRAINT vehicles_zone_id_plate_number_key UNIQUE (zone_id, plate_number);


--
-- Name: visitor_invitations visitor_invitations_access_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visitor_invitations
    ADD CONSTRAINT visitor_invitations_access_token_key UNIQUE (access_token);


--
-- Name: visitor_invitations visitor_invitations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visitor_invitations
    ADD CONSTRAINT visitor_invitations_pkey PRIMARY KEY (id);


--
-- Name: zone_census_settings zone_census_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.zone_census_settings
    ADD CONSTRAINT zone_census_settings_pkey PRIMARY KEY (zone_id);


--
-- Name: zones zones_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.zones
    ADD CONSTRAINT zones_code_key UNIQUE (code);


--
-- Name: zones zones_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.zones
    ADD CONSTRAINT zones_pkey PRIMARY KEY (id);


--
-- Name: buildings_street_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX buildings_street_id_idx ON public.buildings USING btree (street_id);


--
-- Name: buildings_zone_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX buildings_zone_id_idx ON public.buildings USING btree (zone_id);


--
-- Name: census_campaign_history_campaign_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX census_campaign_history_campaign_idx ON public.census_campaign_history USING btree (campaign_id, created_at);


--
-- Name: census_campaign_history_zone_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX census_campaign_history_zone_idx ON public.census_campaign_history USING btree (zone_id, created_at);


--
-- Name: census_campaign_officers_officer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX census_campaign_officers_officer_idx ON public.census_campaign_officers USING btree (officer_id);


--
-- Name: census_campaign_officers_zone_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX census_campaign_officers_zone_idx ON public.census_campaign_officers USING btree (zone_id, campaign_id);


--
-- Name: census_campaigns_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX census_campaigns_status_idx ON public.census_campaigns USING btree (status);


--
-- Name: gate_logs_zone_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX gate_logs_zone_time_idx ON public.gate_access_logs USING btree (zone_id, occurred_at DESC);


--
-- Name: households_building_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX households_building_id_idx ON public.households USING btree (building_id);


--
-- Name: households_property_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX households_property_idx ON public.households USING btree (property_id);


--
-- Name: profiles_username_lower_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX profiles_username_lower_unique ON public.profiles USING btree (lower(username)) WHERE (username IS NOT NULL);


--
-- Name: properties_building_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX properties_building_id_idx ON public.properties USING btree (building_id);


--
-- Name: properties_property_code_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX properties_property_code_unique ON public.properties USING btree (property_code);


--
-- Name: properties_shop_code_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX properties_shop_code_uidx ON public.properties USING btree (shop_code) WHERE (shop_code IS NOT NULL);


--
-- Name: properties_street_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX properties_street_id_idx ON public.properties USING btree (street_id);


--
-- Name: properties_zone_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX properties_zone_idx ON public.properties USING btree (zone_id);


--
-- Name: residents_household_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX residents_household_idx ON public.residents USING btree (household_id);


--
-- Name: residents_landlord_code_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX residents_landlord_code_uidx ON public.residents USING btree (landlord_code) WHERE (landlord_code IS NOT NULL);


--
-- Name: residents_person_code_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX residents_person_code_uidx ON public.residents USING btree (person_code) WHERE (person_code IS NOT NULL);


--
-- Name: residents_tenant_code_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX residents_tenant_code_uidx ON public.residents USING btree (tenant_code) WHERE (tenant_code IS NOT NULL);


--
-- Name: submissions_zone_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX submissions_zone_status_idx ON public.census_submissions USING btree (zone_id, status);


--
-- Name: vehicles_resident_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX vehicles_resident_idx ON public.vehicles USING btree (resident_id);


--
-- Name: buildings assign_building_code; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER assign_building_code BEFORE INSERT OR UPDATE ON public.buildings FOR EACH ROW EXECUTE FUNCTION private.assign_building_code();


--
-- Name: households assign_household_code; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER assign_household_code BEFORE INSERT ON public.households FOR EACH ROW EXECUTE FUNCTION private.assign_household_code();


--
-- Name: residents assign_resident_codes_before_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER assign_resident_codes_before_insert BEFORE INSERT ON public.residents FOR EACH ROW EXECUTE FUNCTION private.assign_resident_codes();


--
-- Name: residents assign_resident_codes_before_role_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER assign_resident_codes_before_role_update BEFORE UPDATE OF zone_id, resident_type ON public.residents FOR EACH ROW EXECUTE FUNCTION private.assign_resident_codes();


--
-- Name: properties assign_shop_code_before_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER assign_shop_code_before_insert BEFORE INSERT ON public.properties FOR EACH ROW EXECUTE FUNCTION private.assign_shop_code();


--
-- Name: properties assign_shop_code_before_type_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER assign_shop_code_before_type_update BEFORE UPDATE OF zone_id, property_type ON public.properties FOR EACH ROW EXECUTE FUNCTION private.assign_shop_code();


--
-- Name: properties generate_property_code_before_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER generate_property_code_before_insert BEFORE INSERT ON public.properties FOR EACH ROW EXECUTE FUNCTION private.generate_property_code();


--
-- Name: gate_access_logs validate_gate_access_event_before_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER validate_gate_access_event_before_insert BEFORE INSERT ON public.gate_access_logs FOR EACH ROW EXECUTE FUNCTION private.validate_gate_access_event();


--
-- Name: building_code_counters building_code_counters_street_id_fkey; Type: FK CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.building_code_counters
    ADD CONSTRAINT building_code_counters_street_id_fkey FOREIGN KEY (street_id) REFERENCES public.streets(id);


--
-- Name: household_code_counters household_code_counters_zone_id_fkey; Type: FK CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.household_code_counters
    ADD CONSTRAINT household_code_counters_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id);


--
-- Name: irepo_code_counters irepo_code_counters_zone_id_fkey; Type: FK CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.irepo_code_counters
    ADD CONSTRAINT irepo_code_counters_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id);


--
-- Name: approvals approvals_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approvals
    ADD CONSTRAINT approvals_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.profiles(id);


--
-- Name: approvals approvals_submission_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approvals
    ADD CONSTRAINT approvals_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES public.census_submissions(id) ON DELETE CASCADE;


--
-- Name: approvals approvals_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approvals
    ADD CONSTRAINT approvals_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id);


--
-- Name: buildings buildings_street_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.buildings
    ADD CONSTRAINT buildings_street_id_fkey FOREIGN KEY (street_id) REFERENCES public.streets(id);


--
-- Name: buildings buildings_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.buildings
    ADD CONSTRAINT buildings_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id);


--
-- Name: census_campaign_history census_campaign_history_campaign_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_campaign_history
    ADD CONSTRAINT census_campaign_history_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES public.census_campaigns(id) ON DELETE RESTRICT;


--
-- Name: census_campaign_history census_campaign_history_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_campaign_history
    ADD CONSTRAINT census_campaign_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.profiles(id);


--
-- Name: census_campaign_history census_campaign_history_officer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_campaign_history
    ADD CONSTRAINT census_campaign_history_officer_id_fkey FOREIGN KEY (officer_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: census_campaign_history census_campaign_history_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_campaign_history
    ADD CONSTRAINT census_campaign_history_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id) ON DELETE RESTRICT;


--
-- Name: census_campaign_officers census_campaign_officers_assigned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_campaign_officers
    ADD CONSTRAINT census_campaign_officers_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES public.profiles(id);


--
-- Name: census_campaign_officers census_campaign_officers_campaign_id_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_campaign_officers
    ADD CONSTRAINT census_campaign_officers_campaign_id_zone_id_fkey FOREIGN KEY (campaign_id, zone_id) REFERENCES public.census_campaign_zones(campaign_id, zone_id) ON DELETE RESTRICT;


--
-- Name: census_campaign_officers census_campaign_officers_officer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_campaign_officers
    ADD CONSTRAINT census_campaign_officers_officer_id_fkey FOREIGN KEY (officer_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: census_campaign_officers census_campaign_officers_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_campaign_officers
    ADD CONSTRAINT census_campaign_officers_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.profiles(id);


--
-- Name: census_campaign_officers census_campaign_officers_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_campaign_officers
    ADD CONSTRAINT census_campaign_officers_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id) ON DELETE RESTRICT;


--
-- Name: census_campaign_zones census_campaign_zones_campaign_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_campaign_zones
    ADD CONSTRAINT census_campaign_zones_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES public.census_campaigns(id) ON DELETE RESTRICT;


--
-- Name: census_campaign_zones census_campaign_zones_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_campaign_zones
    ADD CONSTRAINT census_campaign_zones_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id) ON DELETE RESTRICT;


--
-- Name: census_campaigns census_campaigns_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_campaigns
    ADD CONSTRAINT census_campaigns_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id);


--
-- Name: census_submissions census_submissions_submitted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_submissions
    ADD CONSTRAINT census_submissions_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES public.profiles(id);


--
-- Name: census_submissions census_submissions_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.census_submissions
    ADD CONSTRAINT census_submissions_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id);


--
-- Name: gate_access_logs gate_access_logs_invitation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gate_access_logs
    ADD CONSTRAINT gate_access_logs_invitation_id_fkey FOREIGN KEY (invitation_id) REFERENCES public.visitor_invitations(id);


--
-- Name: gate_access_logs gate_access_logs_resident_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gate_access_logs
    ADD CONSTRAINT gate_access_logs_resident_id_fkey FOREIGN KEY (resident_id) REFERENCES public.residents(id);


--
-- Name: gate_access_logs gate_access_logs_security_officer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gate_access_logs
    ADD CONSTRAINT gate_access_logs_security_officer_id_fkey FOREIGN KEY (security_officer_id) REFERENCES public.profiles(id);


--
-- Name: gate_access_logs gate_access_logs_vehicle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gate_access_logs
    ADD CONSTRAINT gate_access_logs_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.vehicles(id);


--
-- Name: gate_access_logs gate_access_logs_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gate_access_logs
    ADD CONSTRAINT gate_access_logs_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id);


--
-- Name: households households_building_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.households
    ADD CONSTRAINT households_building_id_fkey FOREIGN KEY (building_id) REFERENCES public.buildings(id);


--
-- Name: households households_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.households
    ADD CONSTRAINT households_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id);


--
-- Name: households households_property_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.households
    ADD CONSTRAINT households_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id);


--
-- Name: households households_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.households
    ADD CONSTRAINT households_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id);


--
-- Name: profiles profiles_created_by_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_created_by_zone_id_fkey FOREIGN KEY (created_by_zone_id) REFERENCES public.zones(id) ON DELETE SET NULL;


--
-- Name: profiles profiles_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: profiles profiles_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id);


--
-- Name: properties properties_building_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.properties
    ADD CONSTRAINT properties_building_id_fkey FOREIGN KEY (building_id) REFERENCES public.buildings(id);


--
-- Name: properties properties_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.properties
    ADD CONSTRAINT properties_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id);


--
-- Name: properties properties_street_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.properties
    ADD CONSTRAINT properties_street_id_fkey FOREIGN KEY (street_id) REFERENCES public.streets(id);


--
-- Name: properties properties_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.properties
    ADD CONSTRAINT properties_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id);


--
-- Name: residents residents_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.residents
    ADD CONSTRAINT residents_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id);


--
-- Name: residents residents_household_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.residents
    ADD CONSTRAINT residents_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.households(id);


--
-- Name: residents residents_property_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.residents
    ADD CONSTRAINT residents_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id);


--
-- Name: residents residents_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.residents
    ADD CONSTRAINT residents_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id);


--
-- Name: staff_directory staff_directory_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_directory
    ADD CONSTRAINT staff_directory_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id);


--
-- Name: staff_directory staff_directory_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_directory
    ADD CONSTRAINT staff_directory_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id);


--
-- Name: street_census_history street_census_history_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.street_census_history
    ADD CONSTRAINT street_census_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: street_census_history street_census_history_new_street_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.street_census_history
    ADD CONSTRAINT street_census_history_new_street_id_fkey FOREIGN KEY (new_street_id) REFERENCES public.streets(id) ON DELETE SET NULL;


--
-- Name: street_census_history street_census_history_previous_street_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.street_census_history
    ADD CONSTRAINT street_census_history_previous_street_id_fkey FOREIGN KEY (previous_street_id) REFERENCES public.streets(id) ON DELETE SET NULL;


--
-- Name: street_census_history street_census_history_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.street_census_history
    ADD CONSTRAINT street_census_history_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id);


--
-- Name: streets streets_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.streets
    ADD CONSTRAINT streets_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id);


--
-- Name: vehicles vehicles_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vehicles
    ADD CONSTRAINT vehicles_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id);


--
-- Name: vehicles vehicles_household_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vehicles
    ADD CONSTRAINT vehicles_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.households(id);


--
-- Name: vehicles vehicles_resident_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vehicles
    ADD CONSTRAINT vehicles_resident_id_fkey FOREIGN KEY (resident_id) REFERENCES public.residents(id);


--
-- Name: vehicles vehicles_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vehicles
    ADD CONSTRAINT vehicles_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id);


--
-- Name: visitor_invitations visitor_invitations_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visitor_invitations
    ADD CONSTRAINT visitor_invitations_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id);


--
-- Name: visitor_invitations visitor_invitations_resident_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visitor_invitations
    ADD CONSTRAINT visitor_invitations_resident_id_fkey FOREIGN KEY (resident_id) REFERENCES public.residents(id);


--
-- Name: visitor_invitations visitor_invitations_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visitor_invitations
    ADD CONSTRAINT visitor_invitations_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id);


--
-- Name: zone_census_settings zone_census_settings_active_street_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.zone_census_settings
    ADD CONSTRAINT zone_census_settings_active_street_id_fkey FOREIGN KEY (active_street_id) REFERENCES public.streets(id) ON DELETE SET NULL;


--
-- Name: zone_census_settings zone_census_settings_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.zone_census_settings
    ADD CONSTRAINT zone_census_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: zone_census_settings zone_census_settings_zone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.zone_census_settings
    ADD CONSTRAINT zone_census_settings_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES public.zones(id) ON DELETE CASCADE;


--
-- Name: building_code_counters; Type: ROW SECURITY; Schema: private; Owner: -
--

ALTER TABLE private.building_code_counters ENABLE ROW LEVEL SECURITY;

--
-- Name: edge_function_rate_limits; Type: ROW SECURITY; Schema: private; Owner: -
--

ALTER TABLE private.edge_function_rate_limits ENABLE ROW LEVEL SECURITY;

--
-- Name: household_code_counters; Type: ROW SECURITY; Schema: private; Owner: -
--

ALTER TABLE private.household_code_counters ENABLE ROW LEVEL SECURITY;

--
-- Name: irepo_code_counters; Type: ROW SECURITY; Schema: private; Owner: -
--

ALTER TABLE private.irepo_code_counters ENABLE ROW LEVEL SECURITY;

--
-- Name: property_code_counters; Type: ROW SECURITY; Schema: private; Owner: -
--

ALTER TABLE private.property_code_counters ENABLE ROW LEVEL SECURITY;

--
-- Name: approvals Admins create approvals for their stage; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins create approvals for their stage" ON public.approvals FOR INSERT TO authenticated WITH CHECK ((((stage = 'zone'::text) AND ( SELECT private.can_manage_zone(approvals.zone_id) AS can_manage_zone)) OR ((stage = 'central'::text) AND (( SELECT private.my_role() AS my_role) = 'central_admin'::text))));


--
-- Name: households Admins delete households in assigned zone; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins delete households in assigned zone" ON public.households FOR DELETE TO authenticated USING (( SELECT private.can_manage_zone(households.zone_id) AS can_manage_zone));


--
-- Name: properties Admins delete properties in assigned zone; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins delete properties in assigned zone" ON public.properties FOR DELETE TO authenticated USING (( SELECT private.can_manage_zone(properties.zone_id) AS can_manage_zone));


--
-- Name: residents Admins delete residents in assigned zone; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins delete residents in assigned zone" ON public.residents FOR DELETE TO authenticated USING (( SELECT private.can_manage_zone(residents.zone_id) AS can_manage_zone));


--
-- Name: vehicles Admins delete vehicles in assigned zone; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins delete vehicles in assigned zone" ON public.vehicles FOR DELETE TO authenticated USING (( SELECT private.can_manage_zone(vehicles.zone_id) AS can_manage_zone));


--
-- Name: approvals Admins update approvals for their stage; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins update approvals for their stage" ON public.approvals FOR UPDATE TO authenticated USING ((((stage = 'zone'::text) AND ( SELECT private.can_manage_zone(approvals.zone_id) AS can_manage_zone)) OR ((stage = 'central'::text) AND (( SELECT private.my_role() AS my_role) = 'central_admin'::text)))) WITH CHECK ((((stage = 'zone'::text) AND ( SELECT private.can_manage_zone(approvals.zone_id) AS can_manage_zone)) OR ((stage = 'central'::text) AND (( SELECT private.my_role() AS my_role) = 'central_admin'::text))));


--
-- Name: census_submissions Admins update submissions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins update submissions" ON public.census_submissions FOR UPDATE TO authenticated USING (( SELECT private.can_manage_zone(census_submissions.zone_id) AS can_manage_zone)) WITH CHECK (( SELECT private.can_manage_zone(census_submissions.zone_id) AS can_manage_zone));


--
-- Name: staff_directory Authorised managers can create staff directory records; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorised managers can create staff directory records" ON public.staff_directory FOR INSERT TO authenticated WITH CHECK (((created_by = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = ( SELECT auth.uid() AS uid)) AND (p.active = true) AND ((p.role = 'central_admin'::text) OR ((p.role = 'zone_admin'::text) AND (p.zone_id = staff_directory.zone_id) AND (staff_directory.role <> 'zone_admin'::text))))))));


--
-- Name: staff_directory Authorised managers can view staff directory records; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorised managers can view staff directory records" ON public.staff_directory FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = ( SELECT auth.uid() AS uid)) AND (p.active = true) AND ((p.role = 'central_admin'::text) OR ((p.role = 'zone_admin'::text) AND (p.zone_id = staff_directory.zone_id)))))));


--
-- Name: properties Authorised reviewers approve properties; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorised reviewers approve properties" ON public.properties FOR UPDATE TO authenticated USING ((((( SELECT private.my_role() AS my_role) = 'central_admin'::text) AND (status = ANY (ARRAY['pending_zone'::text, 'pending_central'::text]))) OR ((( SELECT private.my_role() AS my_role) = 'zone_admin'::text) AND (zone_id = ( SELECT private.my_zone() AS my_zone)) AND (status = ANY (ARRAY['pending_zone'::text, 'pending_central'::text]))))) WITH CHECK ((((( SELECT private.my_role() AS my_role) = 'central_admin'::text) AND (status = ANY (ARRAY['pending_zone'::text, 'pending_central'::text, 'approved'::text, 'rejected'::text]))) OR ((( SELECT private.my_role() AS my_role) = 'zone_admin'::text) AND (zone_id = ( SELECT private.my_zone() AS my_zone)) AND (status = ANY (ARRAY['pending_zone'::text, 'pending_central'::text, 'approved'::text, 'rejected'::text])))));


--
-- Name: properties Create census properties in assigned zone; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Create census properties in assigned zone" ON public.properties FOR INSERT TO authenticated WITH CHECK ((( SELECT private.can_census_zone(properties.zone_id) AS can_census_zone) AND (created_by = ( SELECT auth.uid() AS uid))));


--
-- Name: households Create households in assigned zone; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Create households in assigned zone" ON public.households FOR INSERT TO authenticated WITH CHECK ((( SELECT private.can_census_zone(households.zone_id) AS can_census_zone) AND (created_by = ( SELECT auth.uid() AS uid))));


--
-- Name: residents Create residents in assigned zone; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Create residents in assigned zone" ON public.residents FOR INSERT TO authenticated WITH CHECK ((( SELECT private.can_census_zone(residents.zone_id) AS can_census_zone) AND (created_by = ( SELECT auth.uid() AS uid))));


--
-- Name: vehicles Create vehicles in assigned zone; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Create vehicles in assigned zone" ON public.vehicles FOR INSERT TO authenticated WITH CHECK ((( SELECT private.can_census_zone(vehicles.zone_id) AS can_census_zone) AND (created_by = ( SELECT auth.uid() AS uid))));


--
-- Name: visitor_invitations Create visitor invitations in assigned zone; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Create visitor invitations in assigned zone" ON public.visitor_invitations FOR INSERT TO authenticated WITH CHECK ((( SELECT private.can_census_zone(visitor_invitations.zone_id) AS can_census_zone) AND (created_by = ( SELECT auth.uid() AS uid))));


--
-- Name: visitor_invitations Manage visitor invitations in assigned zone; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Manage visitor invitations in assigned zone" ON public.visitor_invitations FOR UPDATE TO authenticated USING (( SELECT private.can_census_zone(visitor_invitations.zone_id) AS can_census_zone)) WITH CHECK (( SELECT private.can_census_zone(visitor_invitations.zone_id) AS can_census_zone));


--
-- Name: census_submissions Officers submit census records; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Officers submit census records" ON public.census_submissions FOR INSERT TO authenticated WITH CHECK ((( SELECT private.can_census_zone(census_submissions.zone_id) AS can_census_zone) AND (submitted_by = ( SELECT auth.uid() AS uid))));


--
-- Name: approvals Read permitted approvals; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Read permitted approvals" ON public.approvals FOR SELECT TO authenticated USING (( SELECT private.can_read_zone(approvals.zone_id) AS can_read_zone));


--
-- Name: census_submissions Read permitted census submissions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Read permitted census submissions" ON public.census_submissions FOR SELECT TO authenticated USING (( SELECT private.can_read_zone(census_submissions.zone_id) AS can_read_zone));


--
-- Name: households Read permitted households; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Read permitted households" ON public.households FOR SELECT TO authenticated USING (( SELECT private.can_read_zone(households.zone_id) AS can_read_zone));


--
-- Name: properties Read permitted properties; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Read permitted properties" ON public.properties FOR SELECT TO authenticated USING (( SELECT private.can_read_zone(properties.zone_id) AS can_read_zone));


--
-- Name: residents Read permitted residents; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Read permitted residents" ON public.residents FOR SELECT TO authenticated USING (( SELECT private.can_read_zone(residents.zone_id) AS can_read_zone));


--
-- Name: vehicles Read permitted vehicles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Read permitted vehicles" ON public.vehicles FOR SELECT TO authenticated USING (( SELECT private.can_read_zone(vehicles.zone_id) AS can_read_zone));


--
-- Name: visitor_invitations Read permitted visitor invitations; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Read permitted visitor invitations" ON public.visitor_invitations FOR SELECT TO authenticated USING (( SELECT private.can_read_zone(visitor_invitations.zone_id) AS can_read_zone));


--
-- Name: street_census_history Read street census history; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Read street census history" ON public.street_census_history FOR SELECT TO authenticated USING (( SELECT private.can_read_zone(street_census_history.zone_id) AS can_read_zone));


--
-- Name: zone_census_settings Read zone census settings; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Read zone census settings" ON public.zone_census_settings FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = ( SELECT auth.uid() AS uid)) AND (p.active = true) AND ((p.role = 'central_admin'::text) OR (p.zone_id = zone_census_settings.zone_id))))));


--
-- Name: gate_access_logs Security and central admin read gate logs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Security and central admin read gate logs" ON public.gate_access_logs FOR SELECT TO authenticated USING ((private.can_use_app() AND ((private.my_role() = 'central_admin'::text) OR ((private.my_role() = 'security_officer'::text) AND (EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = ( SELECT auth.uid() AS uid)) AND (p.active IS TRUE) AND (p.role = 'security_officer'::text) AND (COALESCE(p.must_change_password, false) IS FALSE))))))));


--
-- Name: gate_access_logs Security officers record own gate events; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Security officers record own gate events" ON public.gate_access_logs FOR INSERT TO authenticated WITH CHECK ((private.can_use_app() AND (security_officer_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = ( SELECT auth.uid() AS uid)) AND (p.active IS TRUE) AND (p.role = 'security_officer'::text) AND (COALESCE(p.must_change_password, false) IS FALSE))))));


--
-- Name: zones Signed in users can view zones; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Signed in users can view zones" ON public.zones FOR SELECT TO authenticated USING (true);


--
-- Name: households Update households in assigned zone; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Update households in assigned zone" ON public.households FOR UPDATE TO authenticated USING (( SELECT private.can_census_zone(households.zone_id) AS can_census_zone)) WITH CHECK (( SELECT private.can_census_zone(households.zone_id) AS can_census_zone));


--
-- Name: residents Update residents in assigned zone; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Update residents in assigned zone" ON public.residents FOR UPDATE TO authenticated USING (( SELECT private.can_census_zone(residents.zone_id) AS can_census_zone)) WITH CHECK (( SELECT private.can_census_zone(residents.zone_id) AS can_census_zone));


--
-- Name: vehicles Update vehicles in assigned zone; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Update vehicles in assigned zone" ON public.vehicles FOR UPDATE TO authenticated USING (( SELECT private.can_census_zone(vehicles.zone_id) AS can_census_zone)) WITH CHECK (( SELECT private.can_census_zone(vehicles.zone_id) AS can_census_zone));


--
-- Name: profiles Users can update their own basic profile; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update their own basic profile" ON public.profiles FOR UPDATE TO authenticated USING ((id = ( SELECT auth.uid() AS uid))) WITH CHECK ((id = ( SELECT auth.uid() AS uid)));


--
-- Name: profiles Users can view permitted staff profiles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view permitted staff profiles" ON public.profiles FOR SELECT TO authenticated USING (((id = ( SELECT auth.uid() AS uid)) OR (private.my_role() = 'central_admin'::text) OR ((private.my_role() = 'zone_admin'::text) AND ((zone_id = private.my_zone()) OR ((role = 'security_officer'::text) AND (created_by_zone_id = private.my_zone()))))));


--
-- Name: approvals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.approvals ENABLE ROW LEVEL SECURITY;

--
-- Name: buildings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.buildings ENABLE ROW LEVEL SECURITY;

--
-- Name: buildings buildings_insert_census_zones; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY buildings_insert_census_zones ON public.buildings FOR INSERT TO authenticated WITH CHECK (( SELECT private.can_census_zone(buildings.zone_id) AS can_census_zone));


--
-- Name: buildings buildings_read_authorized_zones; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY buildings_read_authorized_zones ON public.buildings FOR SELECT TO authenticated USING (( SELECT private.can_read_zone(buildings.zone_id) AS can_read_zone));


--
-- Name: buildings buildings_update_managed_zones; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY buildings_update_managed_zones ON public.buildings FOR UPDATE TO authenticated USING (( SELECT private.can_manage_zone(buildings.zone_id) AS can_manage_zone)) WITH CHECK (( SELECT private.can_manage_zone(buildings.zone_id) AS can_manage_zone));


--
-- Name: census_campaign_history; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.census_campaign_history ENABLE ROW LEVEL SECURITY;

--
-- Name: census_campaign_history census_campaign_history_read_authorized; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY census_campaign_history_read_authorized ON public.census_campaign_history FOR SELECT TO authenticated USING (((private.my_role() = 'central_admin'::text) OR ((zone_id IS NOT NULL) AND private.can_read_zone(zone_id)) OR (officer_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM public.census_campaign_zones cz
  WHERE ((cz.campaign_id = census_campaign_history.campaign_id) AND private.can_read_zone(cz.zone_id))))));


--
-- Name: census_campaign_officers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.census_campaign_officers ENABLE ROW LEVEL SECURITY;

--
-- Name: census_campaign_officers census_campaign_officers_read_authorized; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY census_campaign_officers_read_authorized ON public.census_campaign_officers FOR SELECT TO authenticated USING (((officer_id = ( SELECT auth.uid() AS uid)) OR private.can_manage_zone(zone_id)));


--
-- Name: census_campaign_zones; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.census_campaign_zones ENABLE ROW LEVEL SECURITY;

--
-- Name: census_campaign_zones census_campaign_zones_read_authorized; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY census_campaign_zones_read_authorized ON public.census_campaign_zones FOR SELECT TO authenticated USING ((private.can_read_zone(zone_id) OR (EXISTS ( SELECT 1
   FROM public.census_campaign_officers co
  WHERE ((co.campaign_id = census_campaign_zones.campaign_id) AND (co.zone_id = census_campaign_zones.zone_id) AND (co.officer_id = ( SELECT auth.uid() AS uid)))))));


--
-- Name: census_campaigns; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.census_campaigns ENABLE ROW LEVEL SECURITY;

--
-- Name: census_campaigns census_campaigns_read_authorized; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY census_campaigns_read_authorized ON public.census_campaigns FOR SELECT TO authenticated USING (((private.my_role() = 'central_admin'::text) OR (EXISTS ( SELECT 1
   FROM public.census_campaign_zones cz
  WHERE ((cz.campaign_id = census_campaigns.id) AND private.can_read_zone(cz.zone_id)))) OR (EXISTS ( SELECT 1
   FROM public.census_campaign_officers co
  WHERE ((co.campaign_id = census_campaigns.id) AND (co.officer_id = ( SELECT auth.uid() AS uid)))))));


--
-- Name: census_submissions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.census_submissions ENABLE ROW LEVEL SECURITY;

--
-- Name: gate_access_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.gate_access_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: households; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.households ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: properties; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.properties ENABLE ROW LEVEL SECURITY;

--
-- Name: approvals require_completed_password_change; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY require_completed_password_change ON public.approvals AS RESTRICTIVE TO authenticated USING (( SELECT private.can_use_app() AS can_use_app)) WITH CHECK (( SELECT private.can_use_app() AS can_use_app));


--
-- Name: buildings require_completed_password_change; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY require_completed_password_change ON public.buildings AS RESTRICTIVE TO authenticated USING (( SELECT private.can_use_app() AS can_use_app)) WITH CHECK (( SELECT private.can_use_app() AS can_use_app));


--
-- Name: census_campaign_history require_completed_password_change; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY require_completed_password_change ON public.census_campaign_history AS RESTRICTIVE TO authenticated USING (( SELECT private.can_use_app() AS can_use_app)) WITH CHECK (( SELECT private.can_use_app() AS can_use_app));


--
-- Name: census_campaign_officers require_completed_password_change; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY require_completed_password_change ON public.census_campaign_officers AS RESTRICTIVE TO authenticated USING (( SELECT private.can_use_app() AS can_use_app)) WITH CHECK (( SELECT private.can_use_app() AS can_use_app));


--
-- Name: census_campaign_zones require_completed_password_change; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY require_completed_password_change ON public.census_campaign_zones AS RESTRICTIVE TO authenticated USING (( SELECT private.can_use_app() AS can_use_app)) WITH CHECK (( SELECT private.can_use_app() AS can_use_app));


--
-- Name: census_campaigns require_completed_password_change; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY require_completed_password_change ON public.census_campaigns AS RESTRICTIVE TO authenticated USING (( SELECT private.can_use_app() AS can_use_app)) WITH CHECK (( SELECT private.can_use_app() AS can_use_app));


--
-- Name: census_submissions require_completed_password_change; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY require_completed_password_change ON public.census_submissions AS RESTRICTIVE TO authenticated USING (( SELECT private.can_use_app() AS can_use_app)) WITH CHECK (( SELECT private.can_use_app() AS can_use_app));


--
-- Name: gate_access_logs require_completed_password_change; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY require_completed_password_change ON public.gate_access_logs AS RESTRICTIVE TO authenticated USING (( SELECT private.can_use_app() AS can_use_app)) WITH CHECK (( SELECT private.can_use_app() AS can_use_app));


--
-- Name: households require_completed_password_change; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY require_completed_password_change ON public.households AS RESTRICTIVE TO authenticated USING (( SELECT private.can_use_app() AS can_use_app)) WITH CHECK (( SELECT private.can_use_app() AS can_use_app));


--
-- Name: properties require_completed_password_change; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY require_completed_password_change ON public.properties AS RESTRICTIVE TO authenticated USING (( SELECT private.can_use_app() AS can_use_app)) WITH CHECK (( SELECT private.can_use_app() AS can_use_app));


--
-- Name: residents require_completed_password_change; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY require_completed_password_change ON public.residents AS RESTRICTIVE TO authenticated USING (( SELECT private.can_use_app() AS can_use_app)) WITH CHECK (( SELECT private.can_use_app() AS can_use_app));


--
-- Name: staff_directory require_completed_password_change; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY require_completed_password_change ON public.staff_directory AS RESTRICTIVE TO authenticated USING (( SELECT private.can_use_app() AS can_use_app)) WITH CHECK (( SELECT private.can_use_app() AS can_use_app));


--
-- Name: street_census_history require_completed_password_change; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY require_completed_password_change ON public.street_census_history AS RESTRICTIVE TO authenticated USING (( SELECT private.can_use_app() AS can_use_app)) WITH CHECK (( SELECT private.can_use_app() AS can_use_app));


--
-- Name: streets require_completed_password_change; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY require_completed_password_change ON public.streets AS RESTRICTIVE TO authenticated USING (( SELECT private.can_use_app() AS can_use_app)) WITH CHECK (( SELECT private.can_use_app() AS can_use_app));


--
-- Name: vehicles require_completed_password_change; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY require_completed_password_change ON public.vehicles AS RESTRICTIVE TO authenticated USING (( SELECT private.can_use_app() AS can_use_app)) WITH CHECK (( SELECT private.can_use_app() AS can_use_app));


--
-- Name: visitor_invitations require_completed_password_change; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY require_completed_password_change ON public.visitor_invitations AS RESTRICTIVE TO authenticated USING (( SELECT private.can_use_app() AS can_use_app)) WITH CHECK (( SELECT private.can_use_app() AS can_use_app));


--
-- Name: zone_census_settings require_completed_password_change; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY require_completed_password_change ON public.zone_census_settings AS RESTRICTIVE TO authenticated USING (( SELECT private.can_use_app() AS can_use_app)) WITH CHECK (( SELECT private.can_use_app() AS can_use_app));


--
-- Name: residents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.residents ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_directory; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_directory ENABLE ROW LEVEL SECURITY;

--
-- Name: street_census_history; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.street_census_history ENABLE ROW LEVEL SECURITY;

--
-- Name: streets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.streets ENABLE ROW LEVEL SECURITY;

--
-- Name: streets streets_insert_managed_zones; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY streets_insert_managed_zones ON public.streets FOR INSERT TO authenticated WITH CHECK (( SELECT private.can_manage_zone(streets.zone_id) AS can_manage_zone));


--
-- Name: streets streets_read_authorized_zones; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY streets_read_authorized_zones ON public.streets FOR SELECT TO authenticated USING (( SELECT private.can_read_zone(streets.zone_id) AS can_read_zone));


--
-- Name: streets streets_update_managed_zones; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY streets_update_managed_zones ON public.streets FOR UPDATE TO authenticated USING (( SELECT private.can_manage_zone(streets.zone_id) AS can_manage_zone)) WITH CHECK (( SELECT private.can_manage_zone(streets.zone_id) AS can_manage_zone));


--
-- Name: vehicles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;

--
-- Name: visitor_invitations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.visitor_invitations ENABLE ROW LEVEL SECURITY;

--
-- Name: zone_census_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.zone_census_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: zones; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.zones ENABLE ROW LEVEL SECURITY;

--
-- PostgreSQL database dump complete
--

\unrestrict z6lbhAowA0xvRcwryVV8QVoJG1sdr66mXPthIbEoby3XqbfOMX3D6XsLJnFVpN5

