-- Make each role's access match its job.
-- Run AFTER 20261215120000_add_resident_access_codes.sql.
--
--   central_admin     everything, every zone
--   zone_admin        manage and approve census records in their own zone only
--   census_officer    add/edit draft records in their zone while assigned to an
--                     active census campaign; cannot approve anything
--   security_officer  gate checks only; sees their own checks (chief sees all)
--   pending           nothing until an admin sets up the account


-- 1. Zone admins could read every zone's census data. Limit them to
--    their own zone (central admins and assigned census officers unchanged).
CREATE OR REPLACE FUNCTION private.can_read_zone(p_zone_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    private.my_role() = 'central_admin'
    OR (
      private.my_role() = 'zone_admin'
      AND private.my_zone() = p_zone_id
    )
    OR (
      private.my_role() = 'census_officer'
      AND private.my_zone() = p_zone_id
      AND private.has_active_census_assignment(p_zone_id)
    ),
    false
  );
$$;


-- 2. Users may only edit their own name and phone number. Role, zone,
--    active flag and security fields are changed by admins through
--    edge functions (service role), never from the browser.
REVOKE INSERT, UPDATE, DELETE ON public.profiles FROM anon, authenticated;
GRANT UPDATE (full_name, phone) ON public.profiles TO authenticated;


-- 3. Only admins can approve. Census officers (and anyone else who is
--    not an admin for the record's zone) can create and edit records,
--    but only as draft or submitted, and cannot change approved records.
--    Server-side code with no signed-in user (SQL editor, service role)
--    is not restricted.
CREATE OR REPLACE FUNCTION private.guard_census_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RETURN NEW;
  END IF;

  IF COALESCE(private.can_manage_zone(NEW.zone_id), false) THEN
    RETURN NEW;
  END IF;

  IF NEW.status NOT IN ('draft', 'pending_zone') THEN
    RAISE EXCEPTION 'Only a zone or central administrator can approve or reject records.'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status NOT IN ('draft', 'pending_zone', 'rejected') THEN
    RAISE EXCEPTION 'This record has already been reviewed. Ask an administrator to change it.'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.zone_id IS DISTINCT FROM OLD.zone_id THEN
    RAISE EXCEPTION 'Only an administrator can move a record to another zone.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_census_status() FROM PUBLIC;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['residents', 'households', 'vehicles', 'properties', 'buildings'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS guard_census_status ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER guard_census_status
         BEFORE INSERT OR UPDATE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION private.guard_census_status()',
      t
    );
  END LOOP;
END;
$$;


-- 4. A resident who is no longer approved (rejected, back to draft)
--    loses their gate access code automatically.
CREATE OR REPLACE FUNCTION private.revoke_codes_when_unapproved()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.status = 'approved' AND NEW.status <> 'approved' THEN
    UPDATE public.resident_access_codes AS c
    SET status = 'revoked',
        revoked_at = now(),
        revoked_by = (SELECT auth.uid()),
        revoke_reason = 'Resident is no longer approved'
    WHERE c.resident_id = NEW.id
      AND c.status = 'active';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.revoke_codes_when_unapproved() FROM PUBLIC;

DROP TRIGGER IF EXISTS revoke_codes_when_unapproved ON public.residents;
CREATE TRIGGER revoke_codes_when_unapproved
  AFTER UPDATE OF status ON public.residents
  FOR EACH ROW EXECUTE FUNCTION private.revoke_codes_when_unapproved();


-- 5. Gate logs.
--    Reading: central admins all; zone admins their zone (added in the
--    previous migration); security chief all; other officers their own.
--    Writing: only through verify_access_code(), so nobody can insert a
--    fake "allowed" entry directly.
DROP POLICY IF EXISTS "Security and central admin read gate logs" ON public.gate_access_logs;
DROP POLICY IF EXISTS "Read permitted gate logs" ON public.gate_access_logs;
DROP POLICY IF EXISTS "Security officers record own gate events" ON public.gate_access_logs;
DROP POLICY IF EXISTS "Security staff record gate events" ON public.gate_access_logs;

CREATE POLICY "Central admins and security read gate logs"
  ON public.gate_access_logs
  FOR SELECT
  TO authenticated
  USING (
    (SELECT private.my_role()) = 'central_admin'
    OR (
      (SELECT private.my_role()) = 'security_officer'
      AND (
        security_officer_id = (SELECT auth.uid())
        OR EXISTS (
          SELECT 1
          FROM public.profiles AS me
          WHERE me.id = (SELECT auth.uid())
            AND me.active = true
            AND me.security_rank = 'chief'
        )
      )
    )
  );

REVOKE INSERT, UPDATE, DELETE ON public.gate_access_logs FROM anon, authenticated;


-- 6. Visitor invitations are for residents (coming with the resident
--    portal), not census officers. Remove the census-officer write
--    policies for now; admins can still read them.
DROP POLICY IF EXISTS "Create visitor invitations in assigned zone" ON public.visitor_invitations;
DROP POLICY IF EXISTS "Manage visitor invitations in assigned zone" ON public.visitor_invitations;
