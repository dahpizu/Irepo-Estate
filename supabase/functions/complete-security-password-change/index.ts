import { createClient } from "npm:@supabase/supabase-js@2";
import { checkAndRecordRateLimit, rateLimitedResponse } from "../_shared/rate-limit.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ error: "Use POST for this request." }, 405);
  }

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = req.headers.get("Authorization");

  if (!url || !anonKey || !serviceKey) {
    return json({ error: "Server configuration is incomplete." }, 500);
  }

  if (!authorization?.startsWith("Bearer ")) {
    return json({ error: "Please sign in first." }, 401);
  }

  try {
    const token = authorization.slice("Bearer ".length);

    const userClient = createClient(url, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const adminClient = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: authData, error: authError } =
      await userClient.auth.getUser();

    if (authError || !authData.user) {
      return json({ error: "Your session could not be verified." }, 401);
    }

    const input = await req.json();
    const newPassword = String(input.new_password ?? "");

    const { data: profile, error: profileError } = await adminClient
      .from("profiles")
      .select("id, role, active, must_change_password")
      .eq("id", authData.user.id)
      .maybeSingle();

    if (
      profileError ||
      !profile ||
      profile.active !== true ||
      profile.must_change_password !== true
    ) {
      return json({
        error: "This account is not eligible for the required password change.",
      }, 403);
    }

    // Residents: at least 8 characters with letters and numbers.
    // Staff and security: at least 12 with upper case, lower case and a number.
    const isResident = profile.role === "resident";
    const strongEnough = isResident
      ? newPassword.length >= 8 && /[A-Za-z]/.test(newPassword) && /[0-9]/.test(newPassword)
      : newPassword.length >= 12 && /[a-z]/.test(newPassword) && /[A-Z]/.test(newPassword) && /[0-9]/.test(newPassword);
    if (!strongEnough || newPassword.length > 128) {
      return json({
        error: isResident
          ? "Use at least 8 characters with letters and numbers."
          : "Use at least 12 characters, including uppercase, lowercase, and a number.",
      }, 400);
    }

    const rate = await checkAndRecordRateLimit(
      adminClient,
      `complete-security-password-change:user:${authData.user.id}`,
      5,
    );
    if (!rate.allowed) {
      return rateLimitedResponse(rate.retryAfterSeconds, corsHeaders);
    }

    const { error: passwordError } =
      await adminClient.auth.admin.updateUserById(authData.user.id, {
        password: newPassword,
      });

    if (passwordError) {
      console.error("Security password update failed:", passwordError.message);
      return json({ error: "The password could not be updated." }, 400);
    }

    const { data: updated, error: flagError } = await adminClient
      .from("profiles")
      .update({ must_change_password: false })
      .eq("id", authData.user.id)
      .eq("must_change_password", true)
      .select("id")
      .maybeSingle();

    if (flagError || !updated) {
      // Keep the account gated if the database flag could not be cleared.
      console.error(
        "Password changed but the required-change flag was not cleared:",
        flagError?.message || "No profile row updated.",
      );
      return json({
        error: "The password changed, but account activation could not be completed. Contact the Central Admin before signing out.",
      }, 500);
    }

    return json({ message: "Password updated successfully. You can now use the security system." });
  } catch (error) {
    console.error("Security password-change error:", error);
    return json({ error: "The password change could not be completed." }, 400);
  }
});
