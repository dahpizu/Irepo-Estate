-- One sign-in for everyone: phone number + password.
-- Run AFTER 20261216100000_resident_and_landlord_portals.sql.
--
-- Every account is found by its phone number (stored as 234XXXXXXXXXX),
-- so a phone number can belong to only one active account. After sign-in
-- the app sends each person to the right place based on their role.


-- 1. Store phone numbers in one format. Existing numbers that can be
--    understood are converted; anything else is left for an admin to fix.
UPDATE public.profiles
SET phone = private.normalize_ng_phone(phone)
WHERE private.normalize_ng_phone(phone) IS NOT NULL
  AND phone IS DISTINCT FROM private.normalize_ng_phone(phone);

CREATE OR REPLACE FUNCTION private.normalize_profile_phone()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.phone IS NULL OR btrim(NEW.phone) = '' THEN
    NEW.phone := NULL;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.phone IS NOT DISTINCT FROM OLD.phone THEN
    RETURN NEW;
  END IF;

  NEW.phone := private.normalize_ng_phone(NEW.phone);
  IF NEW.phone IS NULL THEN
    RAISE EXCEPTION 'Enter a valid Nigerian phone number, e.g. 0803 123 4567.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS normalize_profile_phone ON public.profiles;
CREATE TRIGGER normalize_profile_phone
  BEFORE INSERT OR UPDATE OF phone ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.normalize_profile_phone();


-- 2. One active account per phone number. If this step fails, two active
--    accounts share a number: the error names it. Fix one of them, then
--    run this file again.
DO $$
DECLARE
  v_dupes text;
BEGIN
  SELECT string_agg(phone || ' (' || n || ' accounts)', ', ')
    INTO v_dupes
  FROM (
    SELECT phone, count(*) AS n
    FROM public.profiles
    WHERE phone IS NOT NULL AND active
    GROUP BY phone
    HAVING count(*) > 1
  ) AS d;

  IF v_dupes IS NOT NULL THEN
    RAISE EXCEPTION 'These phone numbers are used by more than one active account: %', v_dupes;
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_active_phone_unique
  ON public.profiles (phone)
  WHERE phone IS NOT NULL AND active;


-- 3. The phone number is now a login, so people can't change their own.
--    Admins change staff numbers with set_account_phone(); residents' numbers
--    are set when they activate.
REVOKE UPDATE ON public.profiles FROM authenticated;
GRANT UPDATE (full_name) ON public.profiles TO authenticated;


-- 4. Any new account (not just security) can require a password change at
--    first sign-in. Usernames remain for security accounts only.
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_security_rank_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_security_rank_check CHECK (
  (role = 'security_officer' AND security_rank IN ('officer', 'chief'))
  OR (role <> 'security_officer' AND security_rank IS NULL AND username IS NULL)
);


-- 5. Sign-in lookup, used only by the phone-login edge function.
CREATE OR REPLACE FUNCTION public.find_login_by_phone(p_phone text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.id
  FROM public.profiles AS p
  WHERE p.phone = private.normalize_ng_phone(p_phone)
    AND p.active
    AND p.role <> 'pending'
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.find_login_by_phone(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_login_by_phone(text) TO service_role;


-- 6. Admins set or correct a staff member's phone number.
--    Central admins: any staff or security account.
--    Zone admins: staff in their zone and security accounts they created.
CREATE OR REPLACE FUNCTION public.set_account_phone(p_profile_id uuid, p_phone text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_target record;
  v_phone text := private.normalize_ng_phone(p_phone);
  v_my_role text := private.my_role();
BEGIN
  IF NOT COALESCE(private.can_use_app(), false)
     OR v_my_role NOT IN ('central_admin', 'zone_admin') THEN
    RAISE EXCEPTION 'Only administrators can change phone numbers.' USING ERRCODE = '42501';
  END IF;
  IF v_phone IS NULL THEN
    RAISE EXCEPTION 'Enter a valid Nigerian phone number, e.g. 0803 123 4567.';
  END IF;

  SELECT p.role, p.zone_id, p.created_by_zone_id INTO v_target
  FROM public.profiles AS p WHERE p.id = p_profile_id;

  IF NOT FOUND OR v_target.role IN ('resident', 'pending') THEN
    RAISE EXCEPTION 'Staff account not found.';
  END IF;

  IF v_my_role = 'zone_admin' AND NOT (
       (v_target.role IN ('zone_admin', 'census_officer') AND v_target.zone_id = private.my_zone())
       OR (v_target.role = 'security_officer' AND v_target.created_by_zone_id = private.my_zone())
     ) THEN
    RAISE EXCEPTION 'You can only change phone numbers for staff in your zone.' USING ERRCODE = '42501';
  END IF;

  IF v_target.role = 'central_admin' AND v_my_role <> 'central_admin' THEN
    RAISE EXCEPTION 'Only a central admin can change this account.' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM public.profiles AS o
             WHERE o.phone = v_phone AND o.active AND o.id <> p_profile_id) THEN
    RAISE EXCEPTION 'That phone number already belongs to another account.';
  END IF;

  UPDATE public.profiles SET phone = v_phone WHERE id = p_profile_id;
  RETURN v_phone;
END;
$$;

REVOKE ALL ON FUNCTION public.set_account_phone(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_account_phone(uuid, text) TO authenticated;


-- 7. Resident activation: refuse clearly if the phone number already
--    belongs to a staff or security account (one phone = one login).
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

  SELECT a.resident_id, a.expires_at, r.full_name, r.status, r.phone, r.profile_id
    INTO v_row
  FROM private.resident_activations AS a
  JOIN public.residents AS r ON r.id = a.resident_id
  WHERE a.code_hash = private.hash_code(p_code);

  IF NOT FOUND OR v_row.expires_at < now() OR v_row.status <> 'approved' THEN
    RAISE EXCEPTION 'INVALID_CODE';
  END IF;

  IF private.normalize_ng_phone(v_row.phone) IS NOT NULL
     AND private.normalize_ng_phone(v_row.phone) <> v_phone THEN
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
