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

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = req.headers.get("Authorization");

  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json({ error: "Server configuration is incomplete." }, 500);
  }

  if (!authorization?.startsWith("Bearer ")) {
    return json({ error: "Please sign in first." }, 401);
  }

  const token = authorization.slice("Bearer ".length);

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const { data: authData, error: authError } =
      await userClient.auth.getUser();

    if (authError || !authData.user) {
      return json({ error: "Your login could not be verified." }, 401);
    }

    const { data: caller, error: callerError } = await adminClient
      .from("profiles")
      .select("role, zone_id, active")
      .eq("id", authData.user.id)
      .single();

    if (callerError || !caller || caller.active !== true) {
      console.error("Staff creator profile lookup failed:", {
        authUserId: authData.user.id,
        errorCode: callerError?.code || null,
        errorMessage: callerError?.message || null,
        profileFound: Boolean(caller),
        active: caller?.active ?? null,
      });
      return json({ error: "An active staff profile is required." }, 403);
    }

    if (!["central_admin", "zone_admin"].includes(caller.role)) {
      return json({ error: "You are not permitted to add staff." }, 403);
    }

    let input: {
      full_name?: string;
      email?: string;
      phone?: string;
      role?: string;
      zone_name?: string;
    };

    try {
      input = await req.json();
    } catch {
      return json({ error: "The request body must be valid JSON." }, 400);
    }

    const fullName = input.full_name?.trim();
    const email = input.email?.trim().toLowerCase();
    const phone = input.phone?.trim() || null;
    const role = input.role;
    const zoneName = input.zone_name?.trim();

    if (!fullName || fullName.length > 120) {
      return json({ error: "Enter a valid staff name." }, 400);
    }

    if (
      !email ||
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      return json({ error: "Enter a valid staff email address." }, 400);
    }

    if (phone && phone.length > 40) {
      return json({ error: "The phone number is too long." }, 400);
    }

    const allowedRoles = [
      "zone_admin",
      "census_officer",
      "security_officer",
    ];

    if (!role || !allowedRoles.includes(role)) {
      return json({ error: "Choose a permitted staff role." }, 400);
    }

    if (caller.role === "zone_admin" && role === "zone_admin") {
      return json(
        { error: "Only a Central Admin can create Zone Admin accounts." },
        403,
      );
    }

    if (!zoneName) {
      return json({ error: "Choose a zone for this staff member." }, 400);
    }

    const { data: zoneRow, error: zoneError } = await adminClient
      .from("zones")
      .select("id, name")
      .eq("name", zoneName)
      .single();

    if (zoneError || !zoneRow) {
      return json({ error: "The selected zone was not found." }, 400);
    }

    if (
      caller.role === "zone_admin" &&
      (!caller.zone_id || caller.zone_id !== zoneRow.id)
    ) {
      return json(
        { error: "Zone Admins can add staff only in their own zone." },
        403,
      );
    }

    const rate = await checkAndRecordRateLimit(
      adminClient, `create-staff-account:user:${authData.user.id}`, 5,
    );
    if (!rate.allowed) {
      return rateLimitedResponse(rate.retryAfterSeconds, corsHeaders);
    }

    // Send a Supabase invitation instead of accepting a password from the browser.
    const { data: invited, error: inviteError } =
      await adminClient.auth.admin.inviteUserByEmail(email, {
        data: { full_name: fullName },
      });

    if (inviteError || !invited.user) {
      return json({
        error: inviteError?.message || "The staff invitation could not be created.",
      }, 400);
    }

    const { data: updatedProfile, error: profileError } = await adminClient
      .from("profiles")
      .update({
        full_name: fullName,
        phone,
        role,
        zone_id: zoneRow.id,
        active: true,
      })
      .eq("id", invited.user.id)
      .select("id")
      .maybeSingle();

    if (profileError || !updatedProfile) {
      // Avoid leaving an invited account without a staff profile.
      const { error: rollbackError } =
        await adminClient.auth.admin.deleteUser(invited.user.id);

      if (rollbackError) {
        console.error("Staff account rollback failed:", rollbackError.message);
      }

      console.error(
        "Staff profile creation failed:",
        profileError?.message || "No profile row was updated.",
      );
      return json({
        error: "The staff profile could not be saved. No completed staff account was created.",
      }, 500);
    }

    return json({
      message: "Staff invitation sent and profile saved.",
      staff: {
        id: invited.user.id,
        full_name: fullName,
        email,
        phone,
        role,
        zone_id: zoneRow.id,
        zone_name: zoneRow.name,
        active: true,
      },
    }, 201);
  } catch (error) {
    console.error("Unexpected staff function error:", error);
    return json({ error: "An unexpected server error occurred." }, 500);
  }
});
