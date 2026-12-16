// Gives an approved resident a sign-in account, or a new temporary password.
//
// Called by an admin (central admin, or the zone admin of the resident's
// zone) right after approving a resident, or later from the resident's
// record ("Get sign-in password"). The resident signs in on the normal page
// with their phone number and the 6-character temporary password, then must
// choose their own password.
//
// Results:
//   created  - new account, temporary_password returned
//   reset    - existing account, new temporary_password returned
//   shared   - the phone number already has a resident account (someone in
//              the same home); this record is linked to it, no new password
//   no_phone - the record has no valid phone number, nothing was created

import { createClient } from "npm:@supabase/supabase-js@2";
import { residentTemporaryPassword } from "../_shared/accounts.ts";
import { checkAndRecordRateLimit, rateLimitedResponse } from "../_shared/rate-limit.ts";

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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST for this request." }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = req.headers.get("Authorization");

  if (!url || !anonKey || !serviceKey) return json({ error: "Server configuration is incomplete." }, 500);
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Please sign in first." }, 401);

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return json({ error: "Your login could not be verified." }, 401);

    const input = await req.json().catch(() => ({}));
    const residentId = String(input.resident_id ?? "");
    const wantReset = input.reset === true;
    if (!/^[0-9a-f-]{36}$/i.test(residentId)) return json({ error: "Choose a resident." }, 400);

    // Permission and zone checks run as the admin, in the database.
    const { data: rows, error: targetError } = await userClient.rpc("resident_login_target", {
      p_resident_id: residentId,
    });
    if (targetError) {
      if (/NO_PHONE/.test(targetError.message)) {
        return json({ status: "no_phone", message: "This resident has no valid phone number, so no sign-in was created. Add their phone number to give them one." });
      }
      return json({ error: targetError.message }, 403);
    }
    const target = rows?.[0];
    if (!target) return json({ error: "Resident not found." }, 404);

    const rate = await checkAndRecordRateLimit(admin, `resident-login:user:${authData.user.id}`, 60);
    if (!rate.allowed) return rateLimitedResponse(rate.retryAfterSeconds, corsHeaders);

    const base = { full_name: target.full_name, phone: target.phone };

    // The phone number belongs to a staff or security account.
    if (target.account_id && !["resident", "pending"].includes(target.account_role)) {
      return json({
        error: "This phone number already belongs to a staff account. Use a different number for the resident.",
      }, 409);
    }

    // Someone else in the home already has an account on this phone: share it.
    const sharedWithOther = target.account_id && target.account_role === "resident" &&
      target.account_active && !wantReset;
    if (sharedWithOther) {
      const { data: linked } = await admin
        .from("residents")
        .select("id")
        .eq("id", residentId)
        .eq("profile_id", target.account_id)
        .maybeSingle();
      if (linked) return json({ ...base, status: "has_account" });

      const { error } = await admin.rpc("link_resident_login", {
        p_resident_id: residentId,
        p_profile_id: target.account_id,
        p_must_change: false,
      });
      if (error) throw error;
      return json({ ...base, status: "shared", holder_name: target.account_name });
    }

    const temporary = residentTemporaryPassword();

    if (target.account_id) {
      // Existing account (password reset, or re-enabling an old account).
      const { error } = await admin.auth.admin.updateUserById(target.account_id, {
        password: temporary,
        ban_duration: "none",
      });
      if (error) throw error;
      const { error: linkError } = await admin.rpc("link_resident_login", {
        p_resident_id: residentId,
        p_profile_id: target.account_id,
        p_must_change: true,
      });
      if (linkError) throw linkError;
      return json({ ...base, status: "reset", temporary_password: temporary });
    }

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email: `${target.phone}@residents.irepo.invalid`,
      password: temporary,
      email_confirm: true,
      user_metadata: { full_name: target.full_name },
    });
    if (createError || !created.user) {
      console.error("Resident account creation failed:", createError?.message);
      return json({ error: `The sign-in account could not be created: ${createError?.message ?? "unknown error"}` }, 500);
    }

    const { error: linkError } = await admin.rpc("link_resident_login", {
      p_resident_id: residentId,
      p_profile_id: created.user.id,
      p_must_change: true,
    });
    if (linkError) {
      console.error("Resident account link failed:", linkError.message);
      await admin.auth.admin.deleteUser(created.user.id);
      return json({ error: "The sign-in account could not be set up. Try again shortly." }, 500);
    }

    return json({ ...base, status: "created", temporary_password: temporary });
  } catch (error) {
    console.error("resident-login error:", error);
    return json({ error: "Sign-in could not be set up. Try again shortly." }, 500);
  }
});
