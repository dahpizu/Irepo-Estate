// Activate (or reset) a resident portal login.
//
// The resident enters their phone number, the one-time activation code an
// admin gave them, and a new password. If the code is valid for that phone,
// this creates their login (or sets a new password on their existing one)
// and links it to their census record.
//
// Residents sign in with phone + password. Behind the scenes the login is an
// internal address 234XXXXXXXXXX@residents.irepo.invalid, so no SMS service
// is needed.
//
// Deploy with JWT verification OFF (the resident is not signed in yet).
// Self-contained on purpose so it can be pasted into the dashboard editor.

import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const INVALID = "That phone number and activation code don't match. Check both, or ask your zone office for a new code.";

function normalizePhone(value: unknown): string | null {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (/^234[789][01]\d{8}$/.test(digits)) return digits;
  if (/^0[789][01]\d{8}$/.test(digits)) return "234" + digits.slice(1);
  if (/^[789][01]\d{8}$/.test(digits)) return "234" + digits;
  return null;
}

async function hashKey(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return "rl:" + Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST for this request." }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "Server configuration is incomplete." }, 500);

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let input: Record<string, unknown>;
  try {
    input = await req.json();
  } catch {
    return json({ error: "Invalid request." }, 400);
  }

  const phone = normalizePhone(input.phone);
  const code = String(input.code ?? "").trim();
  const password = String(input.password ?? "");

  if (!phone) return json({ error: "Enter a valid Nigerian phone number, e.g. 0803 123 4567." }, 400);
  if (!/^[A-Za-z0-9-\s]{6,12}$/.test(code)) return json({ error: INVALID }, 400);
  if (password.length < 8 || password.length > 128 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return json({ error: "Use a password of at least 8 characters with letters and numbers." }, 400);
  }

  // Rate limit every attempt: 5 per phone and 20 per IP in 15 minutes.
  try {
    const ip = req.headers.get("cf-connecting-ip")?.trim();
    const keys = [[`resident-activate:phone:${phone}`, 5]] as [string, number][];
    if (ip) keys.push([`resident-activate:ip:${ip}`, 20]);
    for (const [key, limit] of keys) {
      const { data, error } = await admin.rpc("consume_edge_function_rate_limit", {
        p_rate_key: await hashKey(key),
        p_limit: limit,
        p_window_seconds: 900,
      });
      if (error || !data?.[0]) throw error ?? new Error("no result");
      if (!data[0].allowed) {
        const minutes = Math.max(1, Math.ceil(Number(data[0].retry_after_seconds) / 60));
        return json({ error: `Too many attempts. Try again in ${minutes} minutes.` }, 429);
      }
    }
  } catch (error) {
    console.error("Activation rate limit failed:", error);
    return json({ error: "Activation is temporarily unavailable. Try again shortly." }, 503);
  }

  // 1. Is the code valid for this phone?
  const { data: check, error: checkError } = await admin.rpc("check_resident_activation", {
    p_code: code,
    p_phone: phone,
  });
  if (checkError && /PHONE_IN_USE/.test(checkError.message)) {
    return json({ error: "This phone number is already used by a staff account. Ask the estate office for help." }, 409);
  }
  if (checkError || !check?.[0]) {
    if (checkError && !/INVALID_(CODE|PHONE)/.test(checkError.message)) {
      console.error("Activation check failed:", checkError.message);
      return json({ error: "Activation is temporarily unavailable. Try again shortly." }, 503);
    }
    return json({ error: INVALID }, 400);
  }

  const { full_name: fullName, existing_profile_id: existingId } = check[0];
  const email = `${phone}@residents.irepo.invalid`;
  let profileId: string = existingId;
  let createdNew = false;

  // 2. Create the login, or set the new password on the existing one.
  if (profileId) {
    const { error } = await admin.auth.admin.updateUserById(profileId, { password, ban_duration: "none" });
    if (error) {
      console.error("Resident password reset failed:", error.message);
      return json({ error: "Your account could not be updated. Try again shortly." }, 500);
    }
  } else {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName },
    });
    if (error || !data.user) {
      console.error("Resident account creation failed:", error?.message);
      return json({ error: "Your account could not be created. Ask your zone office for help." }, 500);
    }
    profileId = data.user.id;
    createdNew = true;
  }

  // 3. Link the account to the census record and use up the code.
  const { error: linkError } = await admin.rpc("complete_resident_activation", {
    p_code: code,
    p_phone: phone,
    p_profile_id: profileId,
  });
  if (linkError) {
    console.error("Resident activation link failed:", linkError.message);
    if (createdNew) await admin.auth.admin.deleteUser(profileId);
    return json({ error: "Your account could not be linked. Ask your zone office for help." }, 500);
  }

  return json({ ok: true, phone });
});
