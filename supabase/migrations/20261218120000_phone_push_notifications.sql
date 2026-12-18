-- Phone notifications (Web Push).
--
-- Each phone or browser that turns on alerts saves a push subscription here.
-- When a row lands in public.notifications, a trigger asks the send-push
-- edge function (through pg_net) to deliver it to that person's devices, so
-- alerts arrive even when the app is closed.
--
-- The trigger authenticates to the function with a shared secret kept in
-- Supabase Vault under the name 'push_webhook_secret' (set separately, never
-- committed). Until it exists, the trigger quietly does nothing.

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE CHECK (endpoint ~ '^https://'),
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_success_at timestamptz
);

CREATE INDEX IF NOT EXISTS push_subscriptions_profile_idx ON public.push_subscriptions (profile_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.push_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.push_subscriptions TO authenticated;

DROP POLICY IF EXISTS "Read own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Read own push subscriptions" ON public.push_subscriptions
  FOR SELECT TO authenticated
  USING (profile_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Remove own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Remove own push subscriptions" ON public.push_subscriptions
  FOR DELETE TO authenticated
  USING (profile_id = (SELECT auth.uid()));

-- Save this device for the signed-in person. A device moves to whoever
-- signed in on it last.
CREATE OR REPLACE FUNCTION public.save_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_user_agent text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_me uuid := auth.uid();
BEGIN
  IF v_me IS NULL OR NOT COALESCE(private.can_use_app(), false) THEN
    RAISE EXCEPTION 'Sign in first.' USING ERRCODE = '42501';
  END IF;
  IF p_endpoint IS NULL OR p_endpoint !~ '^https://' OR length(p_endpoint) > 1000
     OR coalesce(length(p_p256dh), 0) NOT BETWEEN 40 AND 200
     OR coalesce(length(p_auth), 0) NOT BETWEEN 10 AND 100 THEN
    RAISE EXCEPTION 'That device subscription is not valid.' USING ERRCODE = '22023';
  END IF;

  -- At most 10 devices per person; drop the oldest.
  DELETE FROM public.push_subscriptions
  WHERE id IN (
    SELECT id FROM public.push_subscriptions
    WHERE profile_id = v_me AND endpoint <> p_endpoint
    ORDER BY created_at DESC
    OFFSET 9
  );

  INSERT INTO public.push_subscriptions (profile_id, endpoint, p256dh, auth, user_agent)
  VALUES (v_me, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  ON CONFLICT (endpoint) DO UPDATE
    SET profile_id = EXCLUDED.profile_id,
        p256dh = EXCLUDED.p256dh,
        auth = EXCLUDED.auth,
        user_agent = EXCLUDED.user_agent,
        created_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.save_push_subscription(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_push_subscription(text, text, text, text) TO authenticated;

-- Hand each new notification to the send-push function.
CREATE OR REPLACE FUNCTION private.push_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_secret text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.push_subscriptions s WHERE s.profile_id = NEW.profile_id) THEN
    RETURN NULL;
  END IF;

  SELECT ds.decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets ds
  WHERE ds.name = 'push_webhook_secret';

  IF v_secret IS NULL THEN
    RETURN NULL;
  END IF;

  PERFORM net.http_post(
    url := 'https://qiigaywbgzandswzeszi.supabase.co/functions/v1/send-push',
    body := jsonb_build_object('notification_id', NEW.id),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret),
    timeout_milliseconds := 5000
  );

  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'push_notification: %', SQLERRM;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS push_notification ON public.notifications;
CREATE TRIGGER push_notification
  AFTER INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION private.push_notification();
