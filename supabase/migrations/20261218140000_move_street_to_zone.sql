-- Streets can be moved to another zone (central admin), taking everything on
-- them along: buildings, properties, households, people, vehicles, gate
-- passes, visitor codes, gate history and review records. Codes that carry
-- the zone letter (street, building, property, shop, household, person,
-- landlord and tenant codes) are reissued in the new zone so they stay
-- consistent. Random gate pass and visitor codes do not change.
--
-- streets.gate_order records the street's position counted from the estate
-- gate, for listing streets in the order people walk them.

ALTER TABLE public.streets ADD COLUMN IF NOT EXISTS gate_order integer;

-- Building codes may only change inside move_street_to_zone().
CREATE OR REPLACE FUNCTION private.assign_building_code()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_street_code text;
  v_street_zone uuid;
  v_next_number bigint;
BEGIN
  SELECT s.street_code, s.zone_id INTO v_street_code, v_street_zone
  FROM public.streets AS s
  WHERE s.id = NEW.street_id;

  IF v_street_code IS NULL THEN
    RAISE EXCEPTION 'Street not found';
  END IF;

  IF v_street_zone <> NEW.zone_id THEN
    RAISE EXCEPTION 'Building zone must match street zone';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF current_setting('irepo.allow_code_move', true) = 'on' THEN
      RETURN NEW;
    END IF;
    IF NEW.street_id IS DISTINCT FROM OLD.street_id
       OR NEW.building_number IS DISTINCT FROM OLD.building_number
       OR NEW.building_code IS DISTINCT FROM OLD.building_code THEN
      RAISE EXCEPTION 'Street, building number and building code cannot be changed directly';
    END IF;
    RETURN NEW;
  END IF;

  INSERT INTO private.building_code_counters (street_id, last_number)
  VALUES (NEW.street_id, 1)
  ON CONFLICT (street_id)
  DO UPDATE SET last_number = private.building_code_counters.last_number + 1
  RETURNING last_number INTO v_next_number;

  NEW.building_number := v_next_number;
  NEW.building_code := v_street_code || '-B' || lpad(v_next_number::text, 3, '0');

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.move_street_to_zone(p_street_id uuid, p_zone_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_old_zone uuid;
  v_name text;
  v_zone_code text;
  v_number integer;
  v_code text;
  v_next bigint;
  v_buildings uuid[];
  v_properties uuid[];
  v_households uuid[];
  v_residents uuid[];
  v_row record;
BEGIN
  IF NOT COALESCE(private.can_use_app(), false)
     OR private.my_role() IS DISTINCT FROM 'central_admin' THEN
    RAISE EXCEPTION 'Only the central administrator can move a street to another zone.'
      USING ERRCODE = '42501';
  END IF;

  SELECT s.zone_id, s.street_name INTO v_old_zone, v_name
  FROM public.streets s WHERE s.id = p_street_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Street not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT upper(btrim(z.code)) INTO v_zone_code FROM public.zones z WHERE z.id = p_zone_id;
  IF v_zone_code IS NULL THEN
    RAISE EXCEPTION 'Zone not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_old_zone = p_zone_id THEN
    RETURN (SELECT s.street_code FROM public.streets s WHERE s.id = p_street_id);
  END IF;

  IF EXISTS (SELECT 1 FROM public.streets s
             WHERE s.zone_id = p_zone_id AND lower(s.street_name) = lower(v_name)) THEN
    RAISE EXCEPTION 'That zone already has a street called %.', v_name USING ERRCODE = '23505';
  END IF;

  -- New street number and code in the target zone.
  SELECT COALESCE(max(s.street_number), 0) + 1 INTO v_number FROM public.streets s WHERE s.zone_id = p_zone_id;
  v_code := 'IRE-' || v_zone_code || '-' || lpad(v_number::text, 2, '0');
  WHILE EXISTS (SELECT 1 FROM public.streets s WHERE s.street_code = v_code) LOOP
    v_number := v_number + 1;
    v_code := 'IRE-' || v_zone_code || '-' || lpad(v_number::text, 2, '0');
  END LOOP;

  -- The old zone can no longer be working on this street.
  UPDATE public.zone_census_settings
  SET active_street_id = NULL, street_status = 'not_started', updated_by = auth.uid(), updated_at = now()
  WHERE active_street_id = p_street_id;

  v_buildings := ARRAY(SELECT b.id FROM public.buildings b WHERE b.street_id = p_street_id);
  v_properties := ARRAY(SELECT p.id FROM public.properties p
                        WHERE p.building_id = ANY(v_buildings) OR p.street_id = p_street_id);
  v_households := ARRAY(SELECT h.id FROM public.households h
                        WHERE h.property_id = ANY(v_properties) OR h.building_id = ANY(v_buildings));
  v_residents := ARRAY(SELECT r.id FROM public.residents r WHERE r.property_id = ANY(v_properties));

  PERFORM set_config('irepo.allow_code_move', 'on', true);

  UPDATE public.streets
  SET zone_id = p_zone_id, street_number = v_number, street_code = v_code
  WHERE id = p_street_id;

  UPDATE public.buildings
  SET zone_id = p_zone_id,
      building_code = v_code || '-B' || lpad(building_number::text, 3, '0')
  WHERE id = ANY(v_buildings);

  PERFORM set_config('irepo.allow_code_move', 'off', true);

  FOR v_row IN SELECT p.id, p.shop_code FROM public.properties p WHERE p.id = ANY(v_properties) ORDER BY p.property_code LOOP
    INSERT INTO private.property_code_counters (zone_id, last_number)
    VALUES (p_zone_id, 1)
    ON CONFLICT (zone_id) DO UPDATE SET last_number = private.property_code_counters.last_number + 1
    RETURNING last_number INTO v_next;

    UPDATE public.properties
    SET zone_id = p_zone_id,
        property_code = 'IRE-' || v_zone_code || '-' || lpad(v_next::text, 4, '0'),
        shop_code = CASE WHEN v_row.shop_code IS NOT NULL THEN private.generate_irepo_code(p_zone_id, 'SH') END,
        updated_at = now()
    WHERE id = v_row.id;
  END LOOP;

  FOR v_row IN SELECT h.id FROM public.households h WHERE h.id = ANY(v_households) ORDER BY h.household_code LOOP
    INSERT INTO private.household_code_counters (zone_id, last_number)
    VALUES (p_zone_id, 1)
    ON CONFLICT (zone_id) DO UPDATE SET last_number = private.household_code_counters.last_number + 1
    RETURNING last_number INTO v_next;

    UPDATE public.households
    SET zone_id = p_zone_id,
        household_code = 'IRE-' || v_zone_code || '-HH-' || lpad(v_next::text, 4, '0')
    WHERE id = v_row.id;
  END LOOP;

  FOR v_row IN SELECT r.id, r.landlord_code, r.tenant_code FROM public.residents r
               WHERE r.id = ANY(v_residents) ORDER BY r.person_code LOOP
    UPDATE public.residents
    SET zone_id = p_zone_id,
        person_code = private.generate_irepo_code(p_zone_id, 'PR'),
        landlord_code = CASE WHEN v_row.landlord_code IS NOT NULL THEN private.generate_irepo_code(p_zone_id, 'LD') END,
        tenant_code = CASE WHEN v_row.tenant_code IS NOT NULL THEN private.generate_irepo_code(p_zone_id, 'TT') END
    WHERE id = v_row.id;
  END LOOP;

  UPDATE public.vehicles SET zone_id = p_zone_id
  WHERE resident_id = ANY(v_residents) OR household_id = ANY(v_households);

  UPDATE public.resident_access_codes SET zone_id = p_zone_id WHERE resident_id = ANY(v_residents);
  UPDATE public.visitor_invitations SET zone_id = p_zone_id WHERE resident_id = ANY(v_residents);
  UPDATE public.gate_access_logs SET zone_id = p_zone_id WHERE resident_id = ANY(v_residents);

  UPDATE public.census_submissions SET zone_id = p_zone_id
  WHERE target_id = ANY(v_buildings || v_properties || v_households || v_residents);
  UPDATE public.approvals SET zone_id = p_zone_id
  WHERE submission_id IN (SELECT cs.id FROM public.census_submissions cs
                          WHERE cs.target_id = ANY(v_buildings || v_properties || v_households || v_residents));

  RETURN v_code;
END;
$$;

REVOKE ALL ON FUNCTION public.move_street_to_zone(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.move_street_to_zone(uuid, uuid) TO authenticated;
