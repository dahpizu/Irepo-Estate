// One sign-in for everyone: phone number + password.
//
// Finds the active account that owns the phone number, signs in to it, and
// returns the session. The app then routes the person by role (admin,
// census officer, security, resident / landlord).
//
// Failed attempts are limited to 5 per phone number and 20 per IP address
// every 15 minutes. Every failure returns the same message so the response
// never reveals whether a number has an account.
//
// Deploy with JWT verification OFF (the person is not signed in yet).

import { createClient } from "npm:@supabase/supabase-js@2";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { checkRateLimit, rateLimitedResponse, recordRateLimitAttempt } from "../_shared/rate-limit.ts";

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

const INVALID = "That phone number and password don't match.";
const PHONE_LIMIT = 5;
const IP_LIMIT = 20;

function normalizePhone(value: unknown): string | null {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (/^234[789][01]\d{8}$/.test(digits)) return digits;
  if (/^0[789][01]\d{8}$/.test(digits)) return "234" + digits.slice(1);
  if (/^[789][01]\d{8}$/.test(digits)) return "234" + digits;
  return null;
}

async function failed(admin: SupabaseClient, phone: string, ip: string | null) {
  try {
    const byPhone = await recordRateLimitAttempt(admin, `phone-login:phone:${phone}`, PHONE_LIMIT);
    const byIp = ip ? await recordRateLimitAttempt(admin, `phone-login:ip:${ip}`, IP_LIMIT) : null;
    if (!byPhone.allowed || (byIp && !byIp.allowed)) {
      const retry = Math.max(
        byPhone.allowed ? 1 : byPhone.retryAfterSeconds,
        byIp && !byIp.allowed ? byIp.retryAfterSeconds : 1,
      );
      return rateLimitedResponse(retry, corsHeaders);
    }
    return json({ error: INVALID }, 401);
  } catch (error) {
    console.error("Failed-login rate-limit update failed:", error);
    return json({ error: "Sign-in is temporarily unavailable." }, 503);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST for this request." }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return json({ error: "Server configuration is incomplete." }, 500);

  try {
    const input = await req.json();
    const phone = normalizePhone(input.phone);
    const password = String(input.password ?? "");

    if (!phone) return json({ error: "Enter a valid phone number, e.g. 0803 123 4567." }, 400);
    if (password.length < 1 || password.length > 256) return json({ error: INVALID }, 401);

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Only the edge-provided client IP is trusted.
    const ip = req.headers.get("cf-connecting-ip")?.trim() || null;

    try {
      const byPhone = await checkRateLimit(admin, `phone-login:phone:${phone}`, PHONE_LIMIT);
      const byIp = ip ? await checkRateLimit(admin, `phone-login:ip:${ip}`, IP_LIMIT) : null;
      if (!byPhone.allowed || (byIp && !byIp.allowed)) {
        const retry = Math.max(
          byPhone.allowed ? 1 : byPhone.retryAfterSeconds,
          byIp && !byIp.allowed ? byIp.retryAfterSeconds : 1,
        );
        return rateLimitedResponse(retry, corsHeaders);
      }
    } catch (error) {
      console.error("Login rate-limit precheck failed:", error);
      return json({ error: "Sign-in is temporarily unavailable." }, 503);
    }

    const { data: profileId, error: lookupError } = await admin.rpc("find_login_by_phone", { p_phone: phone });
    if (lookupError) {
      console.error("Phone lookup failed:", lookupError.message);
      return json({ error: "Sign-in is temporarily unavailable." }, 503);
    }
    if (!profileId) return await failed(admin, phone, ip);

    const { data: userData, error: userError } = await admin.auth.admin.getUserById(profileId);
    if (userError || !userData?.user?.email) return await failed(admin, phone, ip);

    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    let { data, error } = await authClient.auth.signInWithPassword({
      email: userData.user.email,
      password,
    });

    // Resident temporary passwords are 6 capital letters and digits. Phones
    // often type them in lower case, so try the capitalised form too.
    if ((error || !data.session) && /^[A-Za-z0-9]{6}$/.test(password) && password !== password.toUpperCase()) {
      ({ data, error } = await authClient.auth.signInWithPassword({
        email: userData.user.email,
        password: password.toUpperCase(),
      }));
    }
    if (error || !data.session) return await failed(admin, phone, ip);

    return json({ session: data.session });
  } catch (error) {
    console.error("Phone login error:", error);
    return json({ error: "Sign-in could not be completed." }, 500);
  }
});
