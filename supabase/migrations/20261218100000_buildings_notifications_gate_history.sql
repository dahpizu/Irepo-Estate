-- Buildings for every home, in-app notifications, and gate history in the
-- resident and landlord portals.
--
-- 1. Every new property (a flat, shop or unit) must belong to a registered
--    building, and a person can only be registered to a property that has
--    one, so each resident can be traced to a building on a street.
--    Administrators can assign a building to older properties.
-- 2. public.notifications: one row per person per event, read only by that
--    person. Triggers write them for gate activity, visitor codes, gate
--    passes, census submissions and approvals. A notification never blocks
--    the action that caused it.
-- 3. my_portal() adds gate_history (the person's own entries and exits and
--    their visitors') and building details for each home.


-- 1. Buildings -----------------------------------------------------------

ALTER TABLE public.properties ADD COLUMN IF NOT EXISTS unit_label text;

CREATE INDEX IF NOT EXISTS properties_building_id_idx ON public.properties (building_id);

CREATE OR REPLACE FUNCTION private.require_property_building()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_zone uuid;
  v_status text;
BEGIN
  NEW.unit_label := NULLIF(btrim(NEW.unit_label), '');

  IF NEW.building_id IS NULL THEN
    IF TG_OP = 'INSERT' OR OLD.building_id IS NOT NULL THEN
      RAISE EXCEPTION 'Choose the building this property is in.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  SELECT b.zone_id, b.status INTO v_zone, v_status
  FROM public.buildings b WHERE b.id = NEW.building_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'That building could not be found.' USING ERRCODE = '23503';
  END IF;
  IF v_zone IS DISTINCT FROM NEW.zone_id THEN
    RAISE EXCEPTION 'That building is in a different zone from this property.' USING ERRCODE = '23514';
  END IF;
  IF v_status = 'rejected' THEN
    RAISE EXCEPTION 'That building was rejected. Choose another building.' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS require_property_building ON public.properties;
CREATE TRIGGER require_property_building
  BEFORE INSERT OR UPDATE OF building_id, zone_id, unit_label ON public.properties
  FOR EACH ROW EXECUTE FUNCTION private.require_property_building();

CREATE OR REPLACE FUNCTION private.require_resident_building()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_building uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.property_id IS NOT DISTINCT FROM OLD.property_id THEN
    RETURN NEW;
  END IF;

  SELECT p.building_id INTO v_building FROM public.properties p WHERE p.id = NEW.property_id;

  IF v_building IS NULL THEN
    RAISE EXCEPTION 'This property is not linked to a building yet. An administrator must assign its building first.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS require_resident_building ON public.residents;
CREATE TRIGGER require_resident_building
  BEFORE INSERT OR UPDATE OF property_id ON public.residents
  FOR EACH ROW EXECUTE FUNCTION private.require_resident_building();

-- Administrators assign (or change) the building of any property in a zone
-- they manage, including approved ones.
CREATE OR REPLACE FUNCTION public.assign_property_building(
  p_property_id uuid,
  p_building_id uuid,
  p_unit_label text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_zone uuid;
BEGIN
  SELECT p.zone_id INTO v_zone FROM public.properties p WHERE p.id = p_property_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Property not found.' USING ERRCODE = 'P0002';
  END IF;

  IF NOT COALESCE(private.can_use_app(), false)
     OR NOT COALESCE(private.can_manage_zone(v_zone), false) THEN
    RAISE EXCEPTION 'Only a zone or central administrator can change a property''s building.'
      USING ERRCODE = '42501';
  END IF;

  IF p_building_id IS NULL THEN
    RAISE EXCEPTION 'Choose the building this property is in.' USING ERRCODE = '23514';
  END IF;

  UPDATE public.properties
  SET building_id = p_building_id,
      unit_label = p_unit_label,
      updated_at = now()
  WHERE id = p_property_id;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_property_building(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_property_building(uuid, uuid, text) TO authenticated;


-- 2. Notifications -------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind text NOT NULL,
  title text NOT NULL,
  body text,
  link text,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);

CREATE INDEX IF NOT EXISTS notifications_profile_created_idx
  ON public.notifications (profile_id, created_at DESC);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.notifications TO authenticated;
GRANT UPDATE (read_at) ON public.notifications TO authenticated;

DROP POLICY IF EXISTS "Read own notifications" ON public.notifications;
CREATE POLICY "Read own notifications" ON public.notifications
  FOR SELECT TO authenticated
  USING (profile_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Mark own notifications read" ON public.notifications;
CREATE POLICY "Mark own notifications read" ON public.notifications
  FOR UPDATE TO authenticated
  USING (profile_id = (SELECT auth.uid()))
  WITH CHECK (profile_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Clear own notifications" ON public.notifications;
CREATE POLICY "Clear own notifications" ON public.notifications
  FOR DELETE TO authenticated
  USING (profile_id = (SELECT auth.uid()));

-- Live updates for the notification bell (rows still pass through RLS).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables
                     WHERE pubname = 'supabase_realtime'
                       AND schemaname = 'public' AND tablename = 'notifications') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;
END;
$$;

-- Send one notification. Never to the person who caused the event, and
-- notifications older than 90 days are cleared as new ones arrive.
CREATE OR REPLACE FUNCTION private.notify(
  p_profile uuid, p_kind text, p_title text, p_body text, p_link text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_profile IS NULL OR p_profile = (SELECT auth.uid()) THEN
    RETURN;
  END IF;

  INSERT INTO public.notifications (profile_id, kind, title, body, link)
  VALUES (p_profile, p_kind, p_title, p_body, p_link);

  DELETE FROM public.notifications
  WHERE profile_id = p_profile AND created_at < now() - interval '90 days';
END;
$$;

-- Notify every active staff member with a role (optionally in one zone).
-- Returns how many people were notified.
CREATE OR REPLACE FUNCTION private.notify_staff(
  p_role text, p_zone uuid, p_kind text, p_title text, p_body text, p_link text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  INSERT INTO public.notifications (profile_id, kind, title, body, link)
  SELECT pr.id, p_kind, p_title, p_body, p_link
  FROM public.profiles pr
  WHERE pr.active
    AND pr.role = p_role
    AND (p_zone IS NULL OR pr.zone_id = p_zone)
    AND pr.id IS DISTINCT FROM (SELECT auth.uid());
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION private.lagos_time(p_at timestamptz)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT lower(to_char(p_at AT TIME ZONE 'Africa/Lagos', 'FMHH12:MI am'))
$$;

CREATE OR REPLACE FUNCTION private.lagos_day(p_at timestamptz)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT to_char(p_at AT TIME ZONE 'Africa/Lagos', 'Dy FMDD Mon')
$$;

-- 2a. Census records: submitted, waiting, approved, rejected.
CREATE OR REPLACE FUNCTION private.notify_census_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row jsonb := to_jsonb(NEW);
  v_noun text;
  v_label text;
  v_page text;
  v_sent integer;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NULL;
  END IF;

  v_noun := CASE TG_TABLE_NAME
    WHEN 'residents' THEN 'person'
    WHEN 'properties' THEN 'property'
    WHEN 'households' THEN 'household'
    WHEN 'buildings' THEN 'building'
    WHEN 'vehicles' THEN 'vehicle'
    ELSE 'record' END;
  v_page := CASE TG_TABLE_NAME
    WHEN 'residents' THEN 'Residents'
    WHEN 'properties' THEN 'Properties'
    WHEN 'households' THEN 'Households'
    WHEN 'buildings' THEN 'Buildings'
    WHEN 'vehicles' THEN 'Vehicles'
    ELSE 'Dashboard' END;
  v_label := CASE TG_TABLE_NAME
    WHEN 'residents' THEN v_row->>'full_name'
    WHEN 'properties' THEN concat_ws(' — ', v_row->>'property_code', v_row->>'address')
    WHEN 'households' THEN v_row->>'household_code'
    WHEN 'buildings' THEN concat_ws(' — ', v_row->>'building_code', NULLIF(v_row->>'building_name', ''))
    WHEN 'vehicles' THEN v_row->>'plate_number'
    ELSE NULL END;

  IF NEW.status = 'pending_zone' THEN
    v_sent := private.notify_staff('zone_admin', NEW.zone_id, 'approval_waiting',
      'New ' || v_noun || ' waiting for approval', v_label, 'Approvals');
    IF v_sent = 0 THEN
      PERFORM private.notify_staff('central_admin', NULL, 'approval_waiting',
        'New ' || v_noun || ' waiting for approval', v_label, 'Approvals');
    END IF;
  ELSIF NEW.status = 'pending_central' THEN
    PERFORM private.notify_staff('central_admin', NULL, 'approval_waiting',
      'A ' || v_noun || ' needs final approval', concat_ws(' · ', v_label, 'approved by the zone'), 'Approvals');
  ELSIF TG_OP = 'UPDATE' AND NEW.status IN ('approved', 'rejected') THEN
    PERFORM private.notify(NULLIF(v_row->>'created_by', '')::uuid, 'record_' || NEW.status,
      initcap(v_noun) || ' ' || NEW.status, v_label, v_page);
  END IF;

  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'notify_census_change on %: %', TG_TABLE_NAME, SQLERRM;
  RETURN NULL;
END;
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['residents', 'properties', 'households', 'buildings', 'vehicles'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS notify_census_change ON public.%I', t);
    EXECUTE format('CREATE TRIGGER notify_census_change AFTER INSERT OR UPDATE OF status ON public.%I
                    FOR EACH ROW EXECUTE FUNCTION private.notify_census_change()', t);
  END LOOP;
END;
$$;

-- 2b. Residents: welcome on first sign-in link; landlords hear about new
--     approved people in their building.
CREATE OR REPLACE FUNCTION private.notify_resident_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_address text;
  v_unit text;
  v_building uuid;
  v_landlord record;
BEGIN
  SELECT p.address, COALESCE(p.unit_label, p.property_code), p.building_id
    INTO v_address, v_unit, v_building
  FROM public.properties p WHERE p.id = NEW.property_id;

  IF NEW.profile_id IS NOT NULL AND OLD.profile_id IS DISTINCT FROM NEW.profile_id THEN
    PERFORM private.notify(NEW.profile_id, 'welcome', 'Welcome to Irepo Estate',
      'Your home at ' || COALESCE(v_address, 'the estate') || ' is linked to your account. Your gate pass is under My pass.',
      'pass');
  END IF;

  IF NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved'
     AND v_building IS NOT NULL AND NEW.resident_type NOT IN ('landlord', 'owner') THEN
    FOR v_landlord IN
      SELECT DISTINCT l.profile_id
      FROM public.residents l
      JOIN public.properties lp ON lp.id = l.property_id
      WHERE lp.building_id = v_building
        AND l.status = 'approved'
        AND l.resident_type IN ('landlord', 'owner')
        AND l.profile_id IS NOT NULL
        AND l.id <> NEW.id
    LOOP
      PERFORM private.notify(v_landlord.profile_id, 'new_occupant', 'New resident in your building',
        NEW.full_name || ' is now registered at ' || v_unit || '.', 'buildings');
    END LOOP;
  END IF;

  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'notify_resident_events: %', SQLERRM;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS notify_resident_events ON public.residents;
CREATE TRIGGER notify_resident_events
  AFTER UPDATE OF status, profile_id ON public.residents
  FOR EACH ROW EXECUTE FUNCTION private.notify_resident_events();

-- 2c. Gate activity: tell the code holder.
CREATE OR REPLACE FUNCTION private.notify_gate_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_profile uuid;
  v_visitor text;
  v_party integer;
  v_who text;
  v_where text;
  v_reason text;
BEGIN
  IF NEW.resident_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT r.profile_id INTO v_profile FROM public.residents r WHERE r.id = NEW.resident_id;
  IF v_profile IS NULL THEN
    RETURN NULL;
  END IF;

  v_where := 'the ' || NEW.gate_type || ' gate at ' || private.lagos_time(NEW.occurred_at);

  IF NEW.event_type = 'visitor' AND NEW.invitation_id IS NOT NULL THEN
    SELECT i.visitor_name, i.party_size INTO v_visitor, v_party
    FROM public.visitor_invitations i WHERE i.id = NEW.invitation_id;
    v_who := COALESCE(v_visitor, 'Your visitor')
             || CASE WHEN v_party > 1 THEN ' (group of ' || v_party || ')' ELSE '' END;
    v_reason := CASE WHEN v_visitor IS NOT NULL AND left(NEW.notes, length(v_visitor) + 2) = v_visitor || ': '
                     THEN substr(NEW.notes, length(v_visitor) + 3) ELSE NEW.notes END;

    IF NEW.result = 'allowed' AND NEW.direction = 'entry' THEN
      PERFORM private.notify(v_profile, 'visitor_arrived', 'Your visitor has arrived',
        v_who || ' came in through ' || v_where || '.', 'history');
    ELSIF NEW.result = 'allowed' THEN
      PERFORM private.notify(v_profile, 'visitor_left', 'Your visitor has left',
        v_who || ' went out through ' || v_where || '.', 'history');
    ELSE
      PERFORM private.notify(v_profile, 'visitor_refused', 'Your visitor was turned away',
        v_who || ' was stopped at ' || v_where || '. Reason: ' || COALESCE(v_reason, 'code not valid') || '.', 'history');
    END IF;
  ELSE
    IF NEW.result = 'allowed' THEN
      PERFORM private.notify(v_profile, 'pass_used',
        CASE WHEN NEW.direction = 'entry' THEN 'You entered the estate' ELSE 'You left the estate' END,
        'Your gate pass was used at ' || v_where || '. Not you? Tell the estate office straight away.', 'history');
    ELSE
      PERFORM private.notify(v_profile, 'pass_refused', 'Your gate pass was refused',
        'Your pass was refused at ' || v_where || '. Reason: ' || COALESCE(NEW.notes, 'not valid') || '.', 'history');
    END IF;
  END IF;

  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'notify_gate_event: %', SQLERRM;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS notify_gate_event ON public.gate_access_logs;
CREATE TRIGGER notify_gate_event
  AFTER INSERT ON public.gate_access_logs
  FOR EACH ROW EXECUTE FUNCTION private.notify_gate_event();

CREATE INDEX IF NOT EXISTS gate_access_logs_resident_time_idx
  ON public.gate_access_logs (resident_id, occurred_at DESC);

-- 2d. Gate passes issued or cancelled.
CREATE OR REPLACE FUNCTION private.notify_access_code()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_profile uuid;
BEGIN
  SELECT r.profile_id INTO v_profile FROM public.residents r WHERE r.id = NEW.resident_id;

  IF TG_OP = 'INSERT' AND NEW.status = 'active' THEN
    PERFORM private.notify(v_profile, 'pass_ready', 'Your gate pass is ready',
      'Show it to security at the gate. You''ll find it under My pass.', 'pass');
  ELSIF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'active' THEN
    PERFORM private.notify(v_profile, 'pass_cancelled', 'Your gate pass was cancelled',
      'The estate office cancelled your old gate code. If you were given a new one, it''s under My pass.', 'pass');
  END IF;

  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'notify_access_code: %', SQLERRM;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS notify_access_code ON public.resident_access_codes;
CREATE TRIGGER notify_access_code
  AFTER INSERT OR UPDATE OF status ON public.resident_access_codes
  FOR EACH ROW EXECUTE FUNCTION private.notify_access_code();

-- 2e. Visitor codes: security learn who is expected; the resident hears
--     when the estate office makes or cancels one for them.
CREATE OR REPLACE FUNCTION private.notify_visitor_code()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_host_profile uuid;
  v_host_name text;
  v_address text;
  v_who text;
  v_when text;
BEGIN
  SELECT r.profile_id, r.full_name, p.address INTO v_host_profile, v_host_name, v_address
  FROM public.residents r
  JOIN public.properties p ON p.id = r.property_id
  WHERE r.id = NEW.resident_id;

  v_who := NEW.visitor_name || CASE WHEN NEW.party_size > 1 THEN ' (group of ' || NEW.party_size || ')' ELSE '' END;
  v_when := CASE WHEN private.lagos_day(NEW.valid_from) = private.lagos_day(NEW.valid_until)
                 THEN private.lagos_day(NEW.valid_from) || ', ' || private.lagos_time(NEW.valid_from)
                      || ' – ' || private.lagos_time(NEW.valid_until)
                 ELSE private.lagos_day(NEW.valid_from) || ' – ' || private.lagos_day(NEW.valid_until) END;

  IF TG_OP = 'INSERT' THEN
    PERFORM private.notify_staff('security_officer', NULL, 'visitor_expected', 'Expected visitor: ' || v_who,
      'Visiting ' || COALESCE(v_host_name, 'a resident') || ' at ' || COALESCE(v_address, 'the estate') || '. ' || v_when || '.',
      'Gate Check');

    IF NEW.created_by IS DISTINCT FROM v_host_profile THEN
      PERFORM private.notify(v_host_profile, 'visitor_code_by_office', 'The estate office made you a visitor code',
        'Code ' || NEW.visitor_code || ' for ' || v_who || ', ' || v_when || '.', 'visitors');
    END IF;
  ELSIF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    PERFORM private.notify(v_host_profile, 'visitor_code_cancelled', 'Visitor code cancelled',
      'The code for ' || v_who || ' can no longer be used.', 'visitors');
  END IF;

  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'notify_visitor_code: %', SQLERRM;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS notify_visitor_code ON public.visitor_invitations;
CREATE TRIGGER notify_visitor_code
  AFTER INSERT OR UPDATE OF status ON public.visitor_invitations
  FOR EACH ROW EXECUTE FUNCTION private.notify_visitor_code();

REVOKE ALL ON FUNCTION private.notify(uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_staff(text, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;


-- 3. Portal: gate history and building details ---------------------------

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
