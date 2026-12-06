import { NextResponse } from "next/server";
import type { Alert } from "@/lib/alerts";
import { alertKind } from "@/lib/alertGuide";
import { LOW_FACTOR, READING_INTERVAL_SECONDS, SUSTAINED_WINDOW } from "@/lib/config";
import { announceAlertsChanged } from "@/lib/realtime";
import { forgetCachedReadings } from "@/lib/supabase";
import { ALERTS_TABLE, getWriteClient, readingColumns } from "@/lib/supabaseWrite";

export const dynamic = "force-dynamic";

const STEP_MS = READING_INTERVAL_SECONDS * 1000;
const BATCH = 8; // alerts cleared at the same time

/**
 * Demo reset: turns off the anomalies behind every alert that is still open or being checked.
 * In each alert's span (plus the few readings before it that a "sustained" alert averages over),
 * readings well above the usual (or, for too little water during cleaning, well below it) are set
 * back to about the usual, and the alert is closed as
 * resolved, so the banner, the notifications and the red marks on the chart all go away.
 * Readings that were already normal are left alone.
 */
export async function POST() {
  const { db, readingsTable } = getWriteClient();
  const found = await db.from(ALERTS_TABLE).select("*").neq("status", "resolved");
  if (found.error) return NextResponse.json({ error: found.error.message }, { status: 500 });
  const alerts = found.data as Alert[];
  if (alerts.length === 0) return NextResponse.json({ alerts: 0, readings: 0 });

  const cols = await readingColumns(db, readingsTable);

  // Sets one alert's unusual readings back to normal; returns how many it changed.
  const calm = async (a: Alert): Promise<number> => {
    const usual = Math.max(0, a.usual_litres ?? 2);
    const from = new Date(Date.parse(a.started_at) - (SUSTAINED_WINDOW - 1) * STEP_MS).toISOString();
    const rows = await db.from(readingsTable).select(`${cols.time}, ${cols.water}`)
      .gte(cols.time, from).lte(cols.time, a.ended_at);
    if (rows.error) throw new Error(rows.error.message);
    // Too much water is brought down to about the usual; too little (during cleaning) brought up.
    const low = alertKind(a) === "low";
    const high = (rows.data as unknown as Record<string, string | number>[])
      .filter((r) => (low ? Number(r[cols.water]) < usual * LOW_FACTOR : Number(r[cols.water]) > usual * 1.5 + 1));
    const updates = await Promise.all(high.map((r) =>
      db.from(readingsTable)
        .update({ [cols.water]: Math.round(usual * (0.8 + Math.random() * 0.4)) })
        .eq(cols.time, r[cols.time] as string)));
    const failed = updates.find((u) => u.error);
    if (failed?.error) throw new Error(failed.error.message);
    return high.length;
  };

  let fixed = 0;
  try {
    // A few alerts at a time, so a big backlog is quick without flooding Supabase.
    for (let i = 0; i < alerts.length; i += BATCH) {
      const counts = await Promise.all(alerts.slice(i, i + BATCH).map(calm));
      fixed += counts.reduce((s, n) => s + n, 0);
    }
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }

  const now = new Date().toISOString();
  const closed = await db.from(ALERTS_TABLE).update({
    status: "resolved", resolved_by: "Demo reset", resolved_at: now,
    cause: "Demo cleared", note: "Unusual readings set back to normal from the demo page.", updated_at: now,
  }).in("id", alerts.map((a) => a.id));
  if (closed.error) return NextResponse.json({ error: closed.error.message }, { status: 500 });

  forgetCachedReadings(); // older readings changed: reload them all on the next read
  await announceAlertsChanged();
  return NextResponse.json({ alerts: alerts.length, readings: fixed });
}
