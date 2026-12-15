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

  const token = authorization.slice("Bearer ".length);
  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const adminClient = createClient(url, serviceKey, {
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
      .select("role, zone_id, active, must_change_password")
      .eq("id", authData.user.id)
      .maybeSingle();

    if (
      callerError ||
      !caller ||
      caller.active !== true ||
      caller.must_change_password === true
    ) {
      return json({ error: "An active, fully authenticated staff profile is required." }, 403);
    }

    if (!["central_admin", "zone_admin"].includes(caller.role)) {
      return json({ error: "You are not permitted to create security accounts." }, 403);
    }

    let input: {
      full_name?: string;
      phone?: string;
      security_rank?: string;
    };

    try {
      input = await req.json();
    } catch {
      return json({ error: "The request body must be valid JSON." }, 400);
    }

    const fullName = input.full_name?.trim();
    const phone = input.phone?.trim() || null;
    const rank = input.security_rank;

    if (!fullName || fullName.length > 120) {
      return json({ error: "Enter a valid staff name." }, 400);
    }

    if (phone && phone.length > 40) {
      return json({ error: "The phone number is too long." }, 400);
    }

    if (!["officer", "chief"].includes(rank || "")) {
      return json({ error: "Choose a valid security rank." }, 400);
    }

    if (rank === "chief" && caller.role !== "central_admin") {
      return json({ error: "Only a Central Admin can create the Chief Security Officer account." }, 403);
    }


    const rate = await checkAndRecordRateLimit(
      adminClient, `create-security-account:user:${authData.user.id}`, 5,
    );
    if (!rate.allowed) {
      return rateLimitedResponse(rate.retryAfterSeconds, corsHeaders);
    }

    // PostgreSQL generates the username atomically to prevent sequence collisions.
    const { data: generatedUsername, error: usernameGenerationError } =
      await adminClient.rpc("generate_security_username");

    if (
      usernameGenerationError ||
      typeof generatedUsername !== "string" ||
      !/^IREPOSEC[0-9]{3,}$/.test(generatedUsername)
    ) {
      console.error(
        "Security username generation failed:",
        usernameGenerationError?.message || "Unexpected generated username result.",
      );
      return json({ error: "A security username could not be generated. No account was created." }, 500);
    }

    const username = generatedUsername;

    const { data: existing, error: lookupError } = await adminClient
      .from("profiles")
      .select("id")
      .ilike("username", username!)
      .maybeSingle();

    if (lookupError) {
      console.error("Security username lookup failed:", lookupError.message);
      return json({ error: "The username could not be checked." }, 500);
    }

    if (existing) {
      return json({ error: "That username is already in use." }, 409);
    }

    // The synthetic email is internal to Supabase Auth and is never returned.
    const internalEmail = `${username!.toLowerCase()}@security.irepo.invalid`;
    // Short, random temporary password; the officer must replace it at first login.
    const upperChars = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    const lowerChars = "abcdefghijkmnopqrstuvwxyz";
    const digitChars = "23456789";
    const allChars = upperChars + lowerChars + digitChars;
    const randomBytes = crypto.getRandomValues(new Uint8Array(6));

    const passwordChars = [
      upperChars[randomBytes[0] % upperChars.length],
      lowerChars[randomBytes[1] % lowerChars.length],
      digitChars[randomBytes[2] % digitChars.length],
      allChars[randomBytes[3] % allChars.length],
      allChars[randomBytes[4] % allChars.length],
      allChars[randomBytes[5] % allChars.length],
    ];

    for (let i = passwordChars.length - 1; i > 0; i--) {
      const randomIndex =
        crypto.getRandomValues(new Uint8Array(1))[0] % (i + 1);
      [passwordChars[i], passwordChars[randomIndex]] =
        [passwordChars[randomIndex], passwordChars[i]];
    }

    const temporaryPassword = passwordChars.join("");

    const { data: created, error: createError } =
      await adminClient.auth.admin.createUser({
        email: internalEmail,
        password: temporaryPassword,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      });

    if (createError || !created.user) {
      console.error("Security Auth user creation failed:", createError?.message);
      return json({ error: "The security account could not be created." }, 400);
    }

    const { data: savedProfile, error: profileError } = await adminClient
      .from("profiles")
      .update({
        full_name: fullName,
        phone,
        role: "security_officer",
        zone_id: null,
        created_by_zone_id: caller.role === "zone_admin" ? caller.zone_id : null,
        username: username!,
        security_rank: rank,
        must_change_password: true,
        active: true,
      })
      .eq("id", created.user.id)
      .select("id")
      .maybeSingle();

    if (profileError || !savedProfile) {
      const { error: rollbackError } =
        await adminClient.auth.admin.deleteUser(created.user.id);

      if (rollbackError) {
        console.error("Security account rollback failed:", rollbackError.message);
      }

      console.error(
        "Security profile save failed:",
        profileError?.message || "No profile row was updated.",
      );
      return json({
        error: "The security profile could not be saved. The account was rolled back where possible.",
      }, 500);
    }

    // This is the only response containing the temporary password.
    return json({
      message: "Security account created. Show the temporary password to the officer securely; it will not be shown again.",
      staff: {
        id: created.user.id,
        full_name: fullName,
        username: username!,
        role: "security_officer",
        security_rank: rank,
        phone,
        zone_id: null,
        active: true,
      },
      temporary_password: temporaryPassword,
    }, 201);
  } catch (error) {
    console.error("Unexpected security account function error:", error);
    return json({ error: "An unexpected server error occurred." }, 500);
  }
});
