import webpush, { type PushSubscription } from "web-push";
import type { Alert } from "./alerts";
import { describeAlert } from "./alertGuide";
import { SITE_NAME } from "./config";
import { REAL_ALERTS_AFTER } from "./demoSwitch";
import { ALERTS_TABLE, getWriteClient } from "./supabaseWrite";

// Web Push: the server sends each new alert straight to the devices that turned notifications on
// (Demo page), even when the site isn't open. Needs NEXT_PUBLIC_VAPID_PUBLIC_KEY and
// VAPID_PRIVATE_KEY (server only) in the environment.
//
// Subscriptions are kept as rows in water_alerts, so there is no extra table to create: like the
// demo switch row, they sit on 1 January 1970 (one second each, picked from the endpoint) with
// status "resolved" and cause "push-subscription", which every alert query skips.

const CAUSE = "push-subscription";
const DAY_START = Date.parse("1970-01-01T00:00:00Z");

/** The row time for a subscription: a second on 1 Jan 1970 from a hash of the endpoint (never 00:00:00). */
function slotFor(endpoint: string): string {
  let h = 0;
  for (let i = 0; i < endpoint.length; i++) h = (h * 31 + endpoint.charCodeAt(i)) >>> 0;
  return new Date(DAY_START + (1 + (h % 86_000)) * 1000).toISOString();
}

let configured: boolean | null = null;
function setUp(): boolean {
  if (configured !== null) return configured;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim() || (host ? `https://${host}` : "https://localhost");
  configured = Boolean(publicKey && privateKey);
  if (configured) webpush.setVapidDetails(subject, publicKey!, privateKey!);
  return configured;
}

export async function saveSubscription(sub: PushSubscription) {
  const { db } = getWriteClient();
  const at = slotFor(sub.endpoint);
  const res = await db.from(ALERTS_TABLE).upsert({
    started_at: at, ended_at: at, kind: "spike", peak_litres: 0, total_litres: 0, readings: 0,
    status: "resolved", cause: CAUSE, note: JSON.stringify(sub), updated_at: new Date().toISOString(),
  }, { onConflict: "started_at" });
  if (res.error) throw new Error(res.error.message);
}

export async function removeSubscription(endpoint: string) {
  const { db } = getWriteClient();
  const res = await db.from(ALERTS_TABLE).delete().eq("started_at", slotFor(endpoint)).eq("cause", CAUSE);
  if (res.error) throw new Error(res.error.message);
}

/** Sends each alert to every subscribed device; returns how many notifications went out. */
export async function pushAlerts(alerts: Alert[]): Promise<number> {
  if (alerts.length === 0 || !setUp()) return 0;
  const { db } = getWriteClient();
  const res = await db.from(ALERTS_TABLE).select("started_at, note").eq("cause", CAUSE).lt("started_at", REAL_ALERTS_AFTER);
  if (res.error) {
    console.error(`[AquaWatch] couldn't read push subscriptions: ${res.error.message}`);
    return 0;
  }
  const subs = (res.data as { started_at: string; note: string | null }[]).flatMap((row) => {
    try {
      return [{ at: row.started_at, sub: JSON.parse(row.note ?? "") as PushSubscription }];
    } catch {
      return [];
    }
  });

  let sent = 0;
  await Promise.all(subs.map(async ({ at, sub }) => {
    for (const a of alerts) {
      const payload = JSON.stringify({
        title: `${SITE_NAME}: unusual water use`,
        body: `${describeAlert(a)} Please check and acknowledge.`,
        tag: `alert-${a.id}`,
        url: `/alerts#alert-${a.id}`,
      });
      try {
        await webpush.sendNotification(sub, payload, { TTL: 15 * 60, urgency: "high" });
        sent++;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          // The browser dropped this subscription (notifications turned off or site data cleared).
          await db.from(ALERTS_TABLE).delete().eq("started_at", at).eq("cause", CAUSE);
          return;
        }
        console.error(`[AquaWatch] push failed (${status ?? "no status"}): ${(e as Error).message}`);
      }
    }
  }));
  return sent;
}
