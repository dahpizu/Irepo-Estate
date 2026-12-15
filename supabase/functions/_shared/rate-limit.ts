import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const WINDOW_SECONDS = 15 * 60;

async function hashKey(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

  return `rl:${hex}`;
}

export async function checkRateLimit(
  client: SupabaseClient,
  key: string,
  limit: number,
) {
  const rateKey = await hashKey(key);
  const { data, error } = await client.rpc(
    "check_edge_function_rate_limit",
    {
      p_rate_key: rateKey,
      p_limit: limit,
      p_window_seconds: WINDOW_SECONDS,
    },
  );

  if (error || !Array.isArray(data) || !data[0]) {
    console.error("Rate-limit check failed:", error?.message ?? "No result");
    throw new Error("RATE_LIMIT_SERVICE_UNAVAILABLE");
  }

  return {
    allowed: data[0].allowed === true,
    retryAfterSeconds: Math.max(
      1,
      Number(data[0].retry_after_seconds) || WINDOW_SECONDS,
    ),
  };
}

export async function checkAndRecordRateLimit(
  client: SupabaseClient,
  key: string,
  limit: number,
) {
  const current = await checkRateLimit(client, key, limit);

  if (!current.allowed) {
    return current;
  }

  // The atomic consume RPC is the final enforcement check under concurrency.
  return await recordRateLimitAttempt(client, key, limit);
}

export async function recordRateLimitAttempt(
  client: SupabaseClient,
  key: string,
  limit: number,
) {
  const rateKey = await hashKey(key);
  const { data, error } = await client.rpc(
    "consume_edge_function_rate_limit",
    {
      p_rate_key: rateKey,
      p_limit: limit,
      p_window_seconds: WINDOW_SECONDS,
    },
  );

  if (error || !Array.isArray(data) || !data[0]) {
    console.error("Rate-limit counter update failed:", error?.message ?? "No result");
    throw new Error("RATE_LIMIT_SERVICE_UNAVAILABLE");
  }

  return {
    allowed: data[0].allowed === true,
    retryAfterSeconds: Math.max(
      1,
      Number(data[0].retry_after_seconds) || WINDOW_SECONDS,
    ),
  };
}

export function rateLimitedResponse(
  retryAfterSeconds: number,
  corsHeaders: Record<string, string>,
) {
  return new Response(
    JSON.stringify({
      error: "Too many requests. Please try again later.",
      retry_after_seconds: retryAfterSeconds,
    }),
    {
      status: 429,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
        "Retry-After": String(retryAfterSeconds),
      },
    },
  );
}
