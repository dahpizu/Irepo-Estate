-- Drivers use their normal gate pass: there is no separate vehicle code.
-- When a pass is checked, the gate now also sees the cars registered to that
-- resident (plate, type, make, colour), so the guard can match the car at the
-- vehicle gate. A visitor code shows the plate the host gave, if any.
-- The offline gate list carries the same details.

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
  party_size integer,
  vehicles jsonb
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
  v_vehicles jsonb;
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
             i.valid_from, i.valid_until, i.visitor_name, i.zone_id, i.party_size, i.vehicle_plate,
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
      NULL::text, NULL::text, NULL::timestamptz, v_now, NULL::integer, NULL::jsonb;
    RETURN;
  END IF;

  IF v_found_resident THEN
    SELECT jsonb_agg(jsonb_build_object(
             'plate', v.plate_number, 'type', v.vehicle_type,
             'make', v.make, 'colour', v.colour, 'status', v.status)
           ORDER BY v.created_at)
      INTO v_vehicles
    FROM public.vehicles AS v
    WHERE v.resident_id = v_res.resident_id
      AND v.status NOT IN ('rejected', 'inactive');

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
      v_res.address::text, v_res.zone_name::text, NULL::timestamptz, v_now, NULL::integer,
      COALESCE(v_vehicles, '[]'::jsonb);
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
    v_vis.address::text, v_vis.zone_name::text, v_vis.valid_until, v_now, v_vis.party_size::integer,
    CASE WHEN v_vis.vehicle_plate IS NULL THEN '[]'::jsonb
         ELSE jsonb_build_array(jsonb_build_object('plate', v_vis.vehicle_plate, 'type', 'visitor')) END;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_access_code(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_access_code(text, text, text) TO authenticated;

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
    -- [hash, name, resident_type, address, property_code, zone, vehicles]
    'residents', COALESCE((
      SELECT jsonb_agg(jsonb_build_array(
        encode(extensions.digest(c.code, 'sha256'), 'hex'),
        r.full_name, r.resident_type, p.address, p.property_code, z.name,
        COALESCE((SELECT jsonb_agg(jsonb_build_array(v.plate_number, v.vehicle_type, v.make, v.colour))
                  FROM public.vehicles v
                  WHERE v.resident_id = r.id AND v.status NOT IN ('rejected', 'inactive')), '[]'::jsonb)))
      FROM public.resident_access_codes c
      JOIN public.residents r ON r.id = c.resident_id
      JOIN public.properties p ON p.id = r.property_id
      JOIN public.zones z ON z.id = r.zone_id
      WHERE c.status = 'active' AND r.status = 'approved'
    ), '[]'::jsonb),
    -- [hash, visitor_name, party_size, single_use, status, valid_from,
    --  valid_until, host_name, address, property_code, zone, vehicle_plate]
    'visitors', COALESCE((
      SELECT jsonb_agg(jsonb_build_array(
        encode(extensions.digest(i.visitor_code, 'sha256'), 'hex'),
        i.visitor_name, i.party_size, i.single_use, i.status, i.valid_from,
        i.valid_until, r.full_name, p.address, p.property_code, z.name, i.vehicle_plate))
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
