// An administrator resets a staff or security member's password.
//
// Returns a one-time temporary password for the admin to hand over. The
// person must choose a new password at their next sign-in.
//   Central admins: any staff or security account.
//   Zone admins: staff in their zone and security accounts they created.
// Residents get a new password from their record (resident-login).

import { createClient } from "npm:@supabase/supabase-js@2";
import { temporaryPassword } from "../_shared/accounts.ts";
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

const STAFF_ROLES = ["central_admin", "zone_admin", "census_officer", "security_officer"];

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

    const { data: caller } = await admin
      .from("profiles")
      .select("id, role, zone_id, active, must_change_password")
      .eq("id", authData.user.id)
      .maybeSingle();

    if (!caller || caller.active !== true || caller.must_change_password === true ||
        !["central_admin", "zone_admin"].includes(caller.role)) {
      return json({ error: "Only administrators can reset passwords." }, 403);
    }

    const input = await req.json().catch(() => ({}));
    const profileId = String(input.profile_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(profileId)) return json({ error: "Choose a staff member." }, 400);
    if (profileId === caller.id) {
      return json({ error: "You can't reset your own password here. Ask another administrator." }, 400);
    }

    const { data: target } = await admin
      .from("profiles")
      .select("id, full_name, role, zone_id, created_by_zone_id, phone, active")
      .eq("id", profileId)
      .maybeSingle();

    if (!target || !STAFF_ROLES.includes(target.role)) {
      return json({ error: "Staff account not found. For residents, use Get sign-in password on their record." }, 404);
    }

    if (caller.role === "zone_admin") {
      const allowed =
        (["zone_admin", "census_officer"].includes(target.role) && target.zone_id === caller.zone_id) ||
        (target.role === "security_officer" && target.created_by_zone_id === caller.zone_id);
      if (!allowed || target.role === "central_admin") {
        return json({ error: "You can only reset passwords for staff in your zone." }, 403);
      }
    }

    if (!target.phone) {
      return json({ error: "Add a phone number for this person first. They sign in with it." }, 400);
    }

    const rate = await checkAndRecordRateLimit(admin, `reset-staff-password:user:${caller.id}`, 10);
    if (!rate.allowed) return rateLimitedResponse(rate.retryAfterSeconds, corsHeaders);

    const temporary = temporaryPassword();
    const { error: updateError } = await admin.auth.admin.updateUserById(profileId, {
      password: temporary,
      ban_duration: "none",
    });
    if (updateError) {
      console.error("Password reset failed:", updateError.message);
      return json({ error: "The password could not be reset." }, 500);
    }

    const { error: flagError } = await admin
      .from("profiles")
      .update({ must_change_password: true })
      .eq("id", profileId);
    if (flagError) console.error("Could not flag password change:", flagError.message);

    return json({
      full_name: target.full_name,
      phone: target.phone,
      temporary_password: temporary,
    });
  } catch (error) {
    console.error("Reset staff password error:", error);
    return json({ error: "An unexpected server error occurred." }, 500);
  }
});
