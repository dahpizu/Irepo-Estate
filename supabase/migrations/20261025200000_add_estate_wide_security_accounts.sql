-- Security accounts are estate-wide, not tied to one census zone.
-- Keep the main role as security_officer and store the rank separately.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS username text,
  ADD COLUMN IF NOT EXISTS security_rank text,
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;

-- Existing security accounts receive the ordinary rank.
UPDATE public.profiles
SET security_rank = 'officer'
WHERE role = 'security_officer'
  AND security_rank IS NULL;

-- Security officers may have no assigned census zone.
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_check CHECK (
    (
      role IN ('zone_admin', 'census_officer')
      AND zone_id IS NOT NULL
    )
    OR (
      role = 'security_officer'
      AND zone_id IS NULL
    )
    OR (
      role IN ('pending', 'central_admin')
      AND zone_id IS NULL
    )
  );

-- Rank and username are valid only for security accounts.
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_security_rank_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_security_rank_check CHECK (
    (
      role = 'security_officer'
      AND security_rank IN ('officer', 'chief')
    )
    OR (
      role <> 'security_officer'
      AND security_rank IS NULL
      AND username IS NULL
      AND must_change_password = false
    )
  );

-- Usernames are case-insensitively unique.
CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_lower_unique
  ON public.profiles (lower(username))
  WHERE username IS NOT NULL;

-- Allow reading these fields through existing profile RLS,
-- but do not grant authenticated users permission to update them.
GRANT SELECT (username, security_rank, must_change_password)
  ON public.profiles TO authenticated;

GRANT SELECT, INSERT, UPDATE
  (username, security_rank, must_change_password)
  ON public.profiles TO service_role;

-- Gate officers may log an event in any estate zone,
-- but an officer can only record events under their own identity.
DROP POLICY IF EXISTS "Security staff record gate events"
  ON public.gate_access_logs;

CREATE POLICY "Security staff record gate events"
  ON public.gate_access_logs
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (
      private.my_role() = 'security_officer'
      AND security_officer_id = (SELECT auth.uid())
    )
    OR (
      private.my_role() = 'central_admin'
      AND (
        security_officer_id IS NULL
        OR security_officer_id = (SELECT auth.uid())
      )
    )
  );

-- Managers retain their existing zone-based visibility.
-- Security officers can read their own logs; the chief can read
-- all gate logs without gaining access to census tables.
DROP POLICY IF EXISTS "Read permitted gate logs"
  ON public.gate_access_logs;

CREATE POLICY "Read permitted gate logs"
  ON public.gate_access_logs
  FOR SELECT
  TO authenticated
  USING (
    private.can_read_zone(zone_id)
    OR (
      private.my_role() = 'security_officer'
      AND (
        security_officer_id = (SELECT auth.uid())
        OR EXISTS (
          SELECT 1
          FROM public.profiles AS me
          WHERE me.id = (SELECT auth.uid())
            AND me.active = true
            AND me.role = 'security_officer'
            AND me.security_rank = 'chief'
        )
      )
    )
  );
