import { t } from "./i18n";
import { must, supabase } from "./supabase";

export function pushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

/** Ask permission, subscribe this phone, and save it so the server can notify it. */
export async function enablePush(): Promise<void> {
  if (!pushSupported()) throw new Error(t("This browser can't receive notifications. Install the app first."));
  const rows = must(
    await supabase().from("app_config").select("value").eq("key", "vapid_public_key").maybeSingle(),
  ) as { value: string } | null;
  if (!rows) throw new Error(t("The server hasn't made its notification key yet. It appears after the first collector run."));
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error(t("Notifications were blocked. Allow them in your phone's settings."));
  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(rows.value) }));
  const json = sub.toJSON();
  must(
    await supabase()
      .from("push_subscriptions")
      .upsert(
        { endpoint: sub.endpoint, p256dh: json.keys?.p256dh, auth: json.keys?.auth, user_agent: navigator.userAgent },
        { onConflict: "endpoint" },
      ),
  );
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  await supabase().from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
  await sub.unsubscribe();
}

/**
 * Keep this phone's notifications working without a tap. When the server
 * finds a subscription dead (the push service says it expired) it deletes it;
 * the phone still holds the old one and would never hear anything again. If
 * notifications are allowed and this phone's subscription is no longer saved,
 * make a fresh one and save that. Returns true when this phone is subscribed.
 */
export async function repairPush(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== "granted") return false;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return false;
  const { data, error } = await supabase().from("push_subscriptions").select("id").eq("endpoint", sub.endpoint).maybeSingle();
  if (error || data) return !error;
  await sub.unsubscribe();
  await enablePush();
  return true;
}
