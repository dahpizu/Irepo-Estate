import { createClient } from "npm:@supabase/supabase-js@2";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { checkRateLimit, recordRateLimitAttempt, rateLimitedResponse } from "../_shared/rate-limit.ts";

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

async function failedLoginResponse(
  adminClient: SupabaseClient,
  username: string,
  clientIp: string | null,
) {
  try {
    const userResult = await recordRateLimitAttempt(
      adminClient, `security-login:user:${username}`, 5,
    );
    const ipResult = clientIp
      ? await recordRateLimitAttempt(
          adminClient, `security-login:ip:${clientIp}`, 5,
        )
      : null;

    if (!userResult.allowed || (ipResult && !ipResult.allowed)) {
      const retry = Math.max(
        !userResult.allowed ? userResult.retryAfterSeconds : 1,
        ipResult && !ipResult.allowed ? ipResult.retryAfterSeconds : 1,
      );
      return rateLimitedResponse(retry, corsHeaders);
    }
    return json({ error: "Invalid username or password." }, 401);
  } catch (error) {
    console.error("Failed-login rate-limit update failed:", error);
    return json({ error: "Login protection is temporarily unavailable." }, 503);
  }
}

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

  if (!url || !anonKey || !serviceKey) {
    return json({ error: "Server configuration is incomplete." }, 500);
  }

  try {
    const input = await req.json();
    const username = String(input.username ?? "").trim().toUpperCase();
    const password = String(input.password ?? "");

    if (
      !/^[A-Z0-9]{4,32}$/.test(username) ||
      password.length < 1 ||
      password.length > 256
    ) {
      return json({ error: "Invalid username or password." }, 401);
    }

    const adminClient = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Use only the trusted edge-provided IP header; do not trust request-body IPs.
    const clientIp = req.headers.get("cf-connecting-ip")?.trim() || null;
    if (!clientIp) {
      console.warn("Trusted client IP unavailable; username rate limit remains active.");
    }

    try {
      const userLimit = await checkRateLimit(
        adminClient, `security-login:user:${username}`, 5,
      );
      const ipLimit = clientIp
        ? await checkRateLimit(adminClient, `security-login:ip:${clientIp}`, 5)
        : null;

      if (!userLimit.allowed || (ipLimit && !ipLimit.allowed)) {
        const retry = Math.max(
          !userLimit.allowed ? userLimit.retryAfterSeconds : 1,
          ipLimit && !ipLimit.allowed ? ipLimit.retryAfterSeconds : 1,
        );
        return rateLimitedResponse(retry, corsHeaders);
      }
    } catch (error) {
      console.error("Login rate-limit precheck failed:", error);
      return json({ error: "Login protection is temporarily unavailable." }, 503);
    }

    const { data: profile, error: profileError } = await adminClient
      .from("profiles")
      .select("id, active, role, username")
      .ilike("username", username)
      .maybeSingle();

    if (profileError) {
      console.error("Security login profile lookup failed:", profileError.message);
      return json({ error: "Login is temporarily unavailable." }, 503);
    }

    if (
      !profile ||
      profile.active !== true ||
      profile.role !== "security_officer"
    ) {
      return await failedLoginResponse(adminClient, username, clientIp);
    }

    const internalEmail =
      `${String(profile.username).toLowerCase()}@security.irepo.invalid`;

    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data, error } = await authClient.auth.signInWithPassword({
      email: internalEmail,
      password,
    });

    if (error || !data.session) {
      return await failedLoginResponse(adminClient, username, clientIp);
    }

    return json({
      session: data.session,
      user: {
        id: profile.id,
        username: profile.username,
        role: "security_officer",
      },
    });
  } catch (error) {
    console.error("Security login error:", error);
    return json({ error: "Login could not be completed." }, 500);
  }
});
