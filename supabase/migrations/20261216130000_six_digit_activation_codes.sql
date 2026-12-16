-- Resident activation codes become 6 digits (e.g. 482913).
-- Run AFTER 20261216120000_phone_login_for_everyone.sql.
--
-- A 6-digit code is easy to type but also easier to guess, so:
--   * a code only works together with the resident's phone number on record
--     (residents without a phone number can't be issued a code);
--   * codes last 3 days instead of 7;
--   * the activation function still allows only 5 tries per phone and
--     20 per IP address every 15 minutes.


-- 1. Two residents may hold the same 6 digits; the phone tells them apart.
ALTER TABLE private.resident_activations
  DROP CONSTRAINT IF EXISTS resident_activations_code_hash_key;

CREATE INDEX IF NOT EXISTS resident_activations_code_hash_idx
  ON private.resident_activations (code_hash);


-- 2. Six random digits from the cryptographic random source behind gen_random_uuid().
CREATE OR REPLACE FUNCTION private.new_activation_code()
RETURNS text
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
  SELECT lpad(
    (('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))::bit(48)::bigint % 1000000)::text,
    6, '0');
$$;

REVOKE ALL ON FUNCTION private.new_activation_code() FROM PUBLIC, anon, authenticated;


-- 3. Issue a code (admins of the resident's zone, approved residents with a phone).
CREATE OR REPLACE FUNCTION public.issue_resident_activation(p_resident_id uuid)
RETURNS TABLE (activation_code text, expires_at timestamptz, phone_on_record text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_zone_id uuid;
  v_status text;
  v_phone text;
  v_code text;
  v_expires timestamptz := now() + interval '3 days';
BEGIN
  IF NOT COALESCE(private.can_use_app(), false) THEN
    RAISE EXCEPTION 'You are not permitted to issue activation codes.' USING ERRCODE = '42501';
  END IF;

  SELECT r.zone_id, r.status, private.normalize_ng_phone(r.phone)
    INTO v_zone_id, v_status, v_phone
  FROM public.residents AS r
  WHERE r.id = p_resident_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Resident not found.';
  END IF;
  IF NOT COALESCE(private.can_manage_zone(v_zone_id), false) THEN
    RAISE EXCEPTION 'You are not permitted to issue activation codes in this zone.' USING ERRCODE = '42501';
  END IF;
  IF v_status <> 'approved' THEN
    RAISE EXCEPTION 'Only approved residents can get a portal account.';
  END IF;
  IF v_phone IS NULL THEN
    RAISE EXCEPTION 'Add a valid phone number to this resident first. They sign in with it.';
  END IF;

  -- Avoid giving the same digits to two people who share a phone number.
  LOOP
    v_code := private.new_activation_code();
    EXIT WHEN NOT EXISTS (
      SELECT 1
      FROM private.resident_activations AS a
      JOIN public.residents AS r ON r.id = a.resident_id
      WHERE a.code_hash = private.hash_code(v_code)
        AND a.resident_id <> p_resident_id
        AND private.normalize_ng_phone(r.phone) = v_phone
    );
  END LOOP;

  INSERT INTO private.resident_activations (resident_id, code_hash, expires_at, issued_by)
  VALUES (p_resident_id, private.hash_code(v_code), v_expires, auth.uid())
  ON CONFLICT (resident_id) DO UPDATE
    SET code_hash = EXCLUDED.code_hash,
        expires_at = EXCLUDED.expires_at,
        issued_by = EXCLUDED.issued_by,
        issued_at = now();

  RETURN QUERY SELECT v_code, v_expires, v_phone;
END;
$$;

REVOKE ALL ON FUNCTION public.issue_resident_activation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_resident_activation(uuid) TO authenticated;


-- 4. Check a code: it must match AND belong to a resident with this phone.
CREATE OR REPLACE FUNCTION public.check_resident_activation(p_code text, p_phone text)
RETURNS TABLE (resident_id uuid, full_name text, existing_profile_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text := private.normalize_ng_phone(p_phone);
  v_row record;
BEGIN
  IF v_phone IS NULL THEN
    RAISE EXCEPTION 'INVALID_PHONE';
  END IF;

  SELECT a.resident_id, a.expires_at, r.full_name, r.status
    INTO v_row
  FROM private.resident_activations AS a
  JOIN public.residents AS r ON r.id = a.resident_id
  WHERE a.code_hash = private.hash_code(p_code)
    AND private.normalize_ng_phone(r.phone) = v_phone
  ORDER BY a.issued_at DESC
  LIMIT 1;

  IF NOT FOUND OR v_row.expires_at < now() OR v_row.status <> 'approved' THEN
    RAISE EXCEPTION 'INVALID_CODE';
  END IF;

  IF EXISTS (SELECT 1 FROM public.profiles AS p
             WHERE p.phone = v_phone AND p.active AND p.role NOT IN ('resident', 'pending')) THEN
    RAISE EXCEPTION 'PHONE_IN_USE';
  END IF;

  RETURN QUERY
  SELECT v_row.resident_id, v_row.full_name,
         (SELECT p.id FROM public.profiles AS p
          WHERE p.role = 'resident' AND p.phone = v_phone
          LIMIT 1);
END;
$$;

REVOKE ALL ON FUNCTION public.check_resident_activation(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_resident_activation(text, text) TO service_role;
