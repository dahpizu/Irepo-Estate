BEGIN;

CREATE OR REPLACE FUNCTION public.check_edge_function_rate_limit(
  p_rate_key text,
  p_limit integer,
  p_window_seconds integer
)
RETURNS TABLE (
  allowed boolean,
  retry_after_seconds integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_started timestamptz;
  v_count integer;
  v_retry integer;
BEGIN
  IF p_rate_key IS NULL
     OR length(p_rate_key) < 1
     OR length(p_rate_key) > 128
     OR p_limit IS NULL
     OR p_limit < 1
     OR p_limit > 1000
     OR p_window_seconds IS NULL
     OR p_window_seconds < 1
     OR p_window_seconds > 86400
  THEN
    RAISE EXCEPTION 'Invalid rate-limit parameters';
  END IF;

  SELECT r.window_started_at, r.request_count
    INTO v_started, v_count
  FROM private.edge_function_rate_limits AS r
  WHERE r.rate_key = p_rate_key;

  IF NOT FOUND
     OR v_started + pg_catalog.make_interval(secs => p_window_seconds)
        <= pg_catalog.clock_timestamp()
  THEN
    RETURN QUERY SELECT true, 0;
    RETURN;
  END IF;

  v_retry := GREATEST(
    0,
    CEIL(
      EXTRACT(
        EPOCH FROM (
          v_started
          + pg_catalog.make_interval(secs => p_window_seconds)
          - pg_catalog.clock_timestamp()
        )
      )
    )::integer
  );

  RETURN QUERY SELECT (v_count < p_limit), v_retry;
END;
$function$;

REVOKE ALL ON FUNCTION public.check_edge_function_rate_limit(text, integer, integer)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.check_edge_function_rate_limit(text, integer, integer)
TO service_role;

COMMIT;
