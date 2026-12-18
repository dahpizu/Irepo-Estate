-- Landlord portal: each unit says whether it is a shop, and each person
-- whether it is the landlord themselves and since when they are recorded,
-- for the "My tenants" list.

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
        'unit_label', p.unit_label,
        'building_code', b.building_code,
        'building_name', COALESCE(NULLIF(b.building_name, ''), b.physical_house_number),
        'street_name', s.street_name,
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
      LEFT JOIN public.buildings b ON b.id = p.building_id
      LEFT JOIN public.streets s ON s.id = b.street_id
      LEFT JOIN public.households h ON h.id = r.household_id
      WHERE r.profile_id = v_me
    ), '[]'::jsonb),

    -- Gate history for codes this person holds: their own entries and
    -- exits, and those of visitors coming to their homes (60 days).
    'gate_history', COALESCE((
      SELECT jsonb_agg(x.item ORDER BY x.occurred_at DESC)
      FROM (
        SELECT g.occurred_at, jsonb_build_object(
          'id', g.id,
          'occurred_at', g.occurred_at,
          'direction', g.direction,
          'result', g.result,
          'gate_type', g.gate_type,
          'event_type', g.event_type,
          'who', CASE WHEN g.event_type = 'visitor' THEN i.visitor_name ELSE r.full_name END,
          'party_size', i.party_size,
          'reason', CASE WHEN g.result = 'denied' THEN
                      CASE WHEN i.visitor_name IS NOT NULL
                                AND left(g.notes, length(i.visitor_name) + 2) = i.visitor_name || ': '
                           THEN substr(g.notes, length(i.visitor_name) + 3)
                           ELSE g.notes END
                    END,
          'address', p.address
        ) AS item
        FROM public.gate_access_logs g
        JOIN public.residents r ON r.id = g.resident_id
        JOIN public.properties p ON p.id = r.property_id
        LEFT JOIN public.visitor_invitations i ON i.id = g.invitation_id
        WHERE r.profile_id = v_me
          AND g.occurred_at > now() - interval '60 days'
        ORDER BY g.occurred_at DESC
        LIMIT 100
      ) AS x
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
            'unit_label', u.unit_label,
            'property_type', u.property_type,
            'households', (SELECT count(*) FROM public.households hh
                           WHERE hh.property_id = u.id AND hh.status = 'approved'),
            'people', COALESCE((
              SELECT jsonb_agg(jsonb_build_object('full_name', o.full_name, 'resident_type', o.resident_type,
                                                  'is_me', o.profile_id = v_me, 'since', o.created_at::date)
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
