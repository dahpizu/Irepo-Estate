-- Site visits: lets the site owner see who opens the app and who signs in.
-- No IP addresses are stored: each browser gets a random id, plus the kind of
-- device and browser. Only the site owner can read the list, through
-- site_visit_report(); everyone (even before sign-in) can add a visit through
-- log_site_visit(), which is rate limited.

CREATE TABLE IF NOT EXISTS public.site_visits (
  id bigserial PRIMARY KEY,
  visitor_id uuid NOT NULL,
  event text NOT NULL CHECK (event IN ('open', 'sign_in', 'page')),
  detail text,
  profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  device text,
  browser text,
  installed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS site_visits_created_idx ON public.site_visits (created_at DESC);
CREATE INDEX IF NOT EXISTS site_visits_visitor_idx ON public.site_visits (visitor_id, created_at DESC);
ALTER TABLE public.site_visits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_visits FROM anon, authenticated;

-- Who counts as the site owner (gets the alerts and can open the report).
CREATE TABLE IF NOT EXISTS private.site_owners (
  profile_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE
);
INSERT INTO private.site_owners (profile_id)
SELECT id FROM public.profiles WHERE phone = '2348000000000'
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION private.is_site_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM private.site_owners WHERE profile_id = auth.uid());
$$;
REVOKE ALL ON FUNCTION private.is_site_owner() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.log_site_visit(
  p_visitor uuid,
  p_event text,
  p_detail text DEFAULT NULL,
  p_device text DEFAULT NULL,
  p_browser text DEFAULT NULL,
  p_installed boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_profile uuid := auth.uid();
  v_detail text := left(nullif(btrim(coalesce(p_detail, '')), ''), 80);
  v_device text := left(nullif(btrim(coalesce(p_device, '')), ''), 40);
  v_browser text := left(nullif(btrim(coalesce(p_browser, '')), ''), 40);
  v_owner_device boolean;
  v_visits integer;
  v_name text;
  v_role text;
  v_where text;
  v_owner record;
BEGIN
  IF p_visitor IS NULL OR p_event NOT IN ('open', 'sign_in', 'page') THEN
    RETURN;
  END IF;

  -- Guard against floods: a few hundred events a minute across the whole site.
  IF (SELECT count(*) FROM public.site_visits WHERE created_at > now() - interval '1 minute') > 300 THEN
    RETURN;
  END IF;

  -- Skip repeats: one "open" per browser per 30 minutes, one sign-in per
  -- account per browser per 10 minutes, one page view per 2 minutes.
  IF EXISTS (
    SELECT 1 FROM public.site_visits
    WHERE visitor_id = p_visitor
      AND event = p_event
      AND coalesce(detail, '') = coalesce(v_detail, '')
      AND profile_id IS NOT DISTINCT FROM v_profile
      AND created_at > now() - CASE p_event
        WHEN 'open' THEN interval '30 minutes'
        WHEN 'sign_in' THEN interval '10 minutes'
        ELSE interval '2 minutes' END
  ) THEN
    RETURN;
  END IF;

  INSERT INTO public.site_visits (visitor_id, event, detail, profile_id, device, browser, installed)
  VALUES (p_visitor, p_event, v_detail, v_profile, v_device, v_browser, coalesce(p_installed, false));

  IF p_event = 'page' THEN
    RETURN;
  END IF;

  -- The owner's own phones and computers never trigger alerts.
  SELECT EXISTS (
    SELECT 1 FROM public.site_visits s
    JOIN private.site_owners o ON o.profile_id = s.profile_id
    WHERE s.visitor_id = p_visitor
  ) INTO v_owner_device;
  IF v_owner_device OR EXISTS (SELECT 1 FROM private.site_owners WHERE profile_id = v_profile) THEN
    RETURN;
  END IF;

  v_where := concat_ws(' · ', v_device, v_browser, CASE WHEN p_installed THEN 'installed app' END);

  IF p_event = 'open' THEN
    SELECT count(DISTINCT date_trunc('hour', created_at)) INTO v_visits
    FROM public.site_visits WHERE visitor_id = p_visitor AND event = 'open';
    FOR v_owner IN SELECT profile_id FROM private.site_owners LOOP
      INSERT INTO public.notifications (profile_id, kind, title, body, link)
      VALUES (v_owner.profile_id, 'site_visit',
        CASE WHEN v_visits <= 1 THEN 'New visitor opened Irepo Estate' ELSE 'Someone came back to Irepo Estate' END,
        concat_ws(' · ', nullif(v_where, ''), CASE WHEN v_visits > 1 THEN 'visit ' || v_visits END),
        'Site Visits');
    END LOOP;
  ELSE
    SELECT p.full_name, p.role INTO v_name, v_role FROM public.profiles p WHERE p.id = v_profile;
    FOR v_owner IN SELECT profile_id FROM private.site_owners LOOP
      INSERT INTO public.notifications (profile_id, kind, title, body, link)
      VALUES (v_owner.profile_id, 'site_sign_in',
        coalesce(v_name, 'Someone') || ' signed in',
        concat_ws(' · ', replace(initcap(replace(coalesce(v_role, 'user'), '_', ' ')), 'Resident', 'Resident portal'), nullif(v_where, '')),
        'Site Visits');
    END LOOP;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.log_site_visit(uuid, text, text, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.log_site_visit(uuid, text, text, text, text, boolean) TO anon, authenticated;

-- The owner's report: totals, the latest events and every account's last sign-in.
CREATE OR REPLACE FUNCTION public.site_visit_report(p_days integer DEFAULT 7)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_since timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 7), 90)));
  v_today timestamptz := date_trunc('day', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos';
  v_owner_devices uuid[];
BEGIN
  IF NOT private.is_site_owner() THEN
    RAISE EXCEPTION 'Only the site owner can see site visits.' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(array_agg(DISTINCT s.visitor_id), '{}') INTO v_owner_devices
  FROM public.site_visits s JOIN private.site_owners o ON o.profile_id = s.profile_id;

  RETURN jsonb_build_object(
    'today', jsonb_build_object(
      'opens', (SELECT count(*) FROM public.site_visits WHERE event = 'open' AND created_at >= v_today AND NOT visitor_id = ANY (v_owner_devices)),
      'people', (SELECT count(DISTINCT visitor_id) FROM public.site_visits WHERE created_at >= v_today AND NOT visitor_id = ANY (v_owner_devices)),
      'sign_ins', (SELECT count(*) FROM public.site_visits WHERE event = 'sign_in' AND created_at >= v_today AND NOT visitor_id = ANY (v_owner_devices))
    ),
    'period', jsonb_build_object(
      'days', greatest(1, least(coalesce(p_days, 7), 90)),
      'opens', (SELECT count(*) FROM public.site_visits WHERE event = 'open' AND created_at >= v_since AND NOT visitor_id = ANY (v_owner_devices)),
      'people', (SELECT count(DISTINCT visitor_id) FROM public.site_visits WHERE created_at >= v_since AND NOT visitor_id = ANY (v_owner_devices)),
      'sign_ins', (SELECT count(*) FROM public.site_visits WHERE event = 'sign_in' AND created_at >= v_since AND NOT visitor_id = ANY (v_owner_devices))
    ),
    'events', coalesce((
      SELECT jsonb_agg(e ORDER BY e->>'at' DESC) FROM (
        SELECT jsonb_build_object(
          'id', s.id,
          'at', s.created_at,
          'event', s.event,
          'detail', s.detail,
          'visitor', left(s.visitor_id::text, 8),
          'device', s.device,
          'browser', s.browser,
          'installed', s.installed,
          'name', p.full_name,
          'role', p.role,
          'phone', p.phone,
          'mine', s.visitor_id = ANY (v_owner_devices),
          'first_seen', (SELECT min(f.created_at) FROM public.site_visits f WHERE f.visitor_id = s.visitor_id)
        ) AS e
        FROM public.site_visits s
        LEFT JOIN public.profiles p ON p.id = s.profile_id
        WHERE s.created_at >= v_since
        ORDER BY s.created_at DESC
        LIMIT 300
      ) list
    ), '[]'::jsonb),
    'accounts', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'name', p.full_name, 'role', p.role, 'phone', p.phone,
        'last_sign_in', u.last_sign_in_at,
        'is_owner', EXISTS (SELECT 1 FROM private.site_owners o WHERE o.profile_id = p.id)
      ) ORDER BY u.last_sign_in_at DESC)
      FROM public.profiles p
      JOIN auth.users u ON u.id = p.id
      WHERE u.last_sign_in_at >= v_since
    ), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.site_visit_report(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_visit_report(integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.am_site_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT private.is_site_owner();
$$;
REVOKE ALL ON FUNCTION public.am_site_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.am_site_owner() TO authenticated;
