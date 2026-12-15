-- Sequential, estate-wide usernames for security accounts.
-- Preserve the sequence after any previously issued IREPOSEC numeric username.

CREATE SEQUENCE public.security_username_seq
  AS bigint
  START WITH 1
  INCREMENT BY 1
  NO MINVALUE
  NO MAXVALUE
  NO CYCLE;

DO $$
DECLARE
  last_suffix bigint;
BEGIN
  SELECT max((regexp_match(upper(username), '^IREPOSEC([0-9]+)$'))[1]::bigint)
    INTO last_suffix
    FROM public.profiles
   WHERE upper(username) ~ '^IREPOSEC[0-9]+$';

  IF last_suffix IS NULL OR last_suffix = 0 THEN
    PERFORM setval('public.security_username_seq', 1, false);
  ELSE
    PERFORM setval('public.security_username_seq', last_suffix, true);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.generate_security_username()
RETURNS text
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT 'IREPOSEC' ||
         CASE
           WHEN length(seq_value::text) < 3 THEN lpad(seq_value::text, 3, '0')
           ELSE seq_value::text
         END
    FROM (SELECT nextval('public.security_username_seq') AS seq_value) AS generated;
$$;

REVOKE ALL ON FUNCTION public.generate_security_username() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_security_username() TO service_role;

REVOKE ALL ON SEQUENCE public.security_username_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.security_username_seq TO service_role;
