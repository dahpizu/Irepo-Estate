CREATE TABLE IF NOT EXISTS public.staff_directory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL
    CHECK (char_length(trim(full_name)) BETWEEN 1 AND 120),
  phone text,
  role text NOT NULL
    CHECK (role IN ('zone_admin', 'census_officer', 'security_officer')),
  zone_id uuid NOT NULL REFERENCES public.zones(id),
  active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.staff_directory ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.staff_directory FROM anon;
REVOKE ALL ON TABLE public.staff_directory FROM authenticated;

GRANT SELECT, INSERT ON TABLE public.staff_directory TO authenticated;

CREATE POLICY "Authorised managers can view staff directory records"
ON public.staff_directory
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = (SELECT auth.uid())
      AND p.active = true
      AND (
        p.role = 'central_admin'
        OR (p.role = 'zone_admin' AND p.zone_id = staff_directory.zone_id)
      )
  )
);

CREATE POLICY "Authorised managers can create staff directory records"
ON public.staff_directory
FOR INSERT
TO authenticated
WITH CHECK (
  created_by = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = (SELECT auth.uid())
      AND p.active = true
      AND (
        p.role = 'central_admin'
        OR (
          p.role = 'zone_admin'
          AND p.zone_id = staff_directory.zone_id
          AND staff_directory.role <> 'zone_admin'
        )
      )
  )
);
