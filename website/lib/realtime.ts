import { getWriteClient } from "./supabaseWrite";

// Open pages listen on this Supabase Realtime channel and re-read the alert list when the server says
// it changed, instead of asking the server every few seconds. Broadcast needs no database setup.
export const ALERTS_CHANNEL = "aquawatch-alerts";
export const ALERTS_CHANGED = "changed";

/** Tells every open page that the alerts changed (new, extended, acknowledged, resolved). */
export async function announceAlertsChanged() {
  try {
    const { db } = getWriteClient();
    const channel = db.channel(ALERTS_CHANNEL);
    const res = await channel.httpSend(ALERTS_CHANGED, { at: Date.now() });
    if (!res.success) console.error(`[AquaWatch] Realtime broadcast failed: ${res.error}`);
    await db.removeChannel(channel);
  } catch (e) {
    console.error(`[AquaWatch] Realtime broadcast failed: ${(e as Error).message}`); // pages still re-check on their own
  }
}
