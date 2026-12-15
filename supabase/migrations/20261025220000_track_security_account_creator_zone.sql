-- Track the creating zone for management visibility without assigning
-- estate-wide security officers to a census zone.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS created_by_zone_id uuid
  REFERENCES public.zones(id) ON DELETE SET NULL;

GRANT SELECT (created_by_zone_id)
  ON public.profiles TO authenticated;

GRANT SELECT, INSERT, UPDATE (created_by_zone_id)
  ON public.profiles TO service_role;
