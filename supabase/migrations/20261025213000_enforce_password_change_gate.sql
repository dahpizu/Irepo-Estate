CREATE OR REPLACE FUNCTION private.can_use_app()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = (SELECT auth.uid())
      AND p.active IS TRUE
      AND COALESCE(p.must_change_password, false) IS FALSE
  );
$$;

REVOKE ALL ON FUNCTION private.can_use_app() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.can_use_app() TO authenticated;

DO $$
DECLARE
  table_name text;
  protected_tables text[] := ARRAY[
    'approvals',
    'buildings',
    'census_campaign_history',
    'census_campaign_officers',
    'census_campaign_zones',
    'census_campaigns',
    'census_submissions',
    'gate_access_logs',
    'households',
    'properties',
    'residents',
    'staff_directory',
    'street_census_history',
    'streets',
    'vehicles',
    'visitor_invitations',
    'zone_census_settings'
  ];
BEGIN
  FOREACH table_name IN ARRAY protected_tables LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS require_completed_password_change ON public.%I',
      table_name
    );

    EXECUTE format(
      'CREATE POLICY require_completed_password_change
       ON public.%I
       AS RESTRICTIVE
       FOR ALL
       TO authenticated
       USING ((SELECT private.can_use_app()))
       WITH CHECK ((SELECT private.can_use_app()))',
      table_name
    );
  END LOOP;
END;
$$;
