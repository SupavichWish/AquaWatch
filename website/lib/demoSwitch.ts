import type { SupabaseClient } from "@supabase/supabase-js";
import { ALERTS_TABLE } from "./supabaseWrite";

// The demo page's switch for the mock data service's random unusual events. It is kept as one
// fixed row in water_alerts (no extra table to create): started_at 1970-01-01, status "resolved",
// and cause "random-anomalies:on" or "random-anomalies:off". Alert queries only look at recent
// times, so this row never shows up as an alert. mock-service/supa.py reads the same row.

export const SWITCH_TIME = "1970-01-01T00:00:00+00:00";
/** Anything at or before this is the switch row, not a real alert. */
export const REAL_ALERTS_AFTER = "1970-01-02T00:00:00+00:00";

/** True unless the demo page has paused random events. */
export async function randomAnomaliesOn(db: SupabaseClient): Promise<boolean> {
  const res = await db.from(ALERTS_TABLE).select("cause").eq("started_at", SWITCH_TIME).maybeSingle();
  if (res.error) throw new Error(res.error.message);
  return (res.data as { cause: string | null } | null)?.cause !== "random-anomalies:off";
}

export async function setRandomAnomalies(db: SupabaseClient, on: boolean) {
  const now = new Date().toISOString();
  const res = await db.from(ALERTS_TABLE).upsert({
    started_at: SWITCH_TIME, ended_at: SWITCH_TIME, kind: "spike", peak_litres: 0, total_litres: 0,
    readings: 0, status: "resolved", cause: `random-anomalies:${on ? "on" : "off"}`,
    note: "Demo setting, not an alert: whether the mock data service adds random unusual events.",
    updated_at: now,
  }, { onConflict: "started_at" });
  if (res.error) throw new Error(res.error.message);
}
