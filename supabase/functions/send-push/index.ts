// Delivers one notification to the phones and browsers its person has
// turned alerts on for (Web Push), so it arrives even when the app is closed.
//
// Called only by the database (trigger private.push_notification through
// pg_net) with the shared secret from Vault in the x-push-secret header.
// Devices the push service reports as gone (404/410) are removed.
//
// Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT,
// PUSH_WEBHOOK_SECRET. Deploy with JWT verification OFF.

import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function sameSecret(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Where a tap on the alert should open, per notification link.
const portalTabs = new Set(["pass", "visitors", "history", "home", "buildings"]);

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const secret = Deno.env.get("PUSH_WEBHOOK_SECRET") ?? "";
  if (!sameSecret(req.headers.get("x-push-secret") ?? "", secret)) {
    return json({ error: "Not allowed" }, 401);
  }

  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  const subject = Deno.env.get("VAPID_SUBJECT") ?? "https://dahpizu.github.io/Irepo-Estate/";
  if (!publicKey || !privateKey) return json({ error: "Push keys are not configured" }, 500);
  webpush.setVapidDetails(subject, publicKey, privateKey);

  let notificationId = "";
  try {
    notificationId = String((await req.json())?.notification_id ?? "");
  } catch {
    return json({ error: "Invalid body" }, 400);
  }
  if (!/^[0-9a-f-]{36}$/i.test(notificationId)) return json({ error: "Invalid notification" }, 400);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: note, error: noteError } = await admin
    .from("notifications")
    .select("id, profile_id, kind, title, body, link, read_at")
    .eq("id", notificationId)
    .maybeSingle();
  if (noteError) return json({ error: noteError.message }, 500);
  if (!note || note.read_at) return json({ sent: 0 });

  const { data: devices, error: deviceError } = await admin
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .eq("profile_id", note.profile_id);
  if (deviceError) return json({ error: deviceError.message }, 500);
  if (!devices?.length) return json({ sent: 0 });

  const payload = JSON.stringify({
    id: note.id,
    title: note.title,
    body: note.body ?? "",
    tab: portalTabs.has(note.link ?? "") ? note.link : null,
    page: portalTabs.has(note.link ?? "") ? null : note.link,
  });

  let sent = 0;
  const gone: string[] = [];
  const delivered: string[] = [];
  const failures: string[] = [];

  await Promise.all(devices.map(async (device) => {
    try {
      await webpush.sendNotification(
        { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
        payload,
        { TTL: 60 * 60 * 24, urgency: "high", topic: note.id.replace(/-/g, "").slice(0, 32) },
      );
      sent++;
      delivered.push(device.id);
    } catch (error) {
      const status = (error as { statusCode?: number })?.statusCode;
      if (status === 404 || status === 410) gone.push(device.id);
      else failures.push(`${status ?? "error"}: ${(error as Error)?.message ?? error}`.slice(0, 200));
    }
  }));

  if (gone.length) await admin.from("push_subscriptions").delete().in("id", gone);
  if (delivered.length) {
    await admin.from("push_subscriptions").update({ last_success_at: new Date().toISOString() }).in("id", delivered);
  }

  return json({ sent, removed: gone.length, failures });
});
