BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE private.edge_function_rate_limits (
  rate_key text PRIMARY KEY,
  window_started_at timestamptz NOT NULL,
  request_count integer NOT NULL CHECK (request_count > 0),
  CHECK (length(rate_key) BETWEEN 1 AND 128)
);

ALTER TABLE private.edge_function_rate_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE private.edge_function_rate_limits
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.consume_edge_function_rate_limit(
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

  INSERT INTO private.edge_function_rate_limits AS current_limit
    (rate_key, window_started_at, request_count)
  VALUES
    (p_rate_key, pg_catalog.clock_timestamp(), 1)
  ON CONFLICT (rate_key) DO UPDATE
  SET
    window_started_at = CASE
      WHEN current_limit.window_started_at
           + pg_catalog.make_interval(secs => p_window_seconds)
           <= pg_catalog.clock_timestamp()
      THEN pg_catalog.clock_timestamp()
      ELSE current_limit.window_started_at
    END,
    request_count = CASE
      WHEN current_limit.window_started_at
           + pg_catalog.make_interval(secs => p_window_seconds)
           <= pg_catalog.clock_timestamp()
      THEN 1
      ELSE current_limit.request_count + 1
    END
  RETURNING current_limit.window_started_at, current_limit.request_count
  INTO v_started, v_count;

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

  IF pg_catalog.random() < 0.01 THEN
    DELETE FROM private.edge_function_rate_limits
    WHERE window_started_at
      < pg_catalog.clock_timestamp() - INTERVAL '1 day';
  END IF;

  RETURN QUERY SELECT (v_count <= p_limit), v_retry;
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_edge_function_rate_limit(text, integer, integer)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.consume_edge_function_rate_limit(text, integer, integer)
TO service_role;

COMMIT;
