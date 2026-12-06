import { ALERT_GAP_MINUTES, ALERT_LOOKBACK_HOURS } from "./config";
import { getWaterData } from "./data";
import { alertKind } from "./alertGuide";
import { REAL_ALERTS_AFTER } from "./demoSwitch";
import { usualByHour, usualFor } from "./stats";
import { ALERTS_TABLE, getWriteClient, isMissingTable } from "./supabaseWrite";
import type { CipStage, Reading } from "./types";

// Operator alerts: unusual readings close together become one alert, stored in water_alerts so
// every operator sees the same list and who has acknowledged what.

export type AlertStatus = "open" | "acknowledged" | "resolved";

export type Alert = {
  id: number;
  started_at: string;
  ended_at: string;
  kind: "spike" | "sustained";
  peak_litres: number;
  total_litres: number;
  usual_litres: number | null;
  readings: number;
  cip_stage: CipStage | null;
  status: AlertStatus;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  cause: string | null;
  note: string | null;
};

export type AlertsResponse = {
  alerts: Alert[];
  /** Newest reading in the readings table, so pages know the data is live */
  latestReading: string | null;
  /** Set when the water_alerts table hasn't been created yet */
  setupNeeded?: string;
  error?: string;
};

type Event = Omit<Alert, "id" | "status" | "acknowledged_by" | "acknowledged_at" | "resolved_by" | "resolved_at" | "cause" | "note">;

const GAP_MS = ALERT_GAP_MINUTES * 60_000;

/**
 * Groups recent unusual readings (oldest first) into events, one per future alert; too little
 * water during cleaning (Reading.low) is grouped apart from too much. Readings inside
 * `closed` spans (alerts already resolved) are skipped, so new trouble right after a resolved
 * alert opens a new alert instead of being folded into the closed one.
 */
export function detectEvents(readings: Reading[], closed: { start: number; end: number }[] = []): Event[] {
  if (readings.length === 0) return [];
  const usual = usualByHour(readings);
  const since = Date.parse(readings[readings.length - 1].timestamp) - ALERT_LOOKBACK_HOURS * 3_600_000;
  const events: Event[] = [];
  let group: Reading[] = [];
  const close = () => {
    if (group.length === 0) return;
    const first = group[0];
    const last = group[group.length - 1];
    const base = group.map((r) => usualFor(usual, r)).filter((v): v is number => v !== null);
    const minutes = (Date.parse(last.timestamp) - Date.parse(first.timestamp)) / 60_000;
    events.push({
      started_at: first.timestamp,
      ended_at: last.timestamp,
      // Too little water is saved as "sustained" (see alertKind in alertGuide.ts).
      kind: first.low || minutes >= 1.5 ? "sustained" : "spike",
      peak_litres: Math.max(...group.map((r) => r.usage)),
      total_litres: group.reduce((s, r) => s + r.usage, 0),
      usual_litres: base.length ? Math.round((base.reduce((s, v) => s + v, 0) / base.length) * 10) / 10 : null,
      readings: group.length,
      cip_stage: first.cip ?? null,
    });
    group = [];
  };
  for (const r of readings) {
    const t = Date.parse(r.timestamp);
    if (!r.isAnomaly || t < since) continue;
    if (closed.some((c) => t >= c.start && t <= c.end)) {
      close(); // the resolved alert covers this reading: end any group so later readings start afresh
      continue;
    }
    // Too much and too little water are separate alerts, even back to back.
    if (group.length && (t - Date.parse(group[group.length - 1].timestamp) > GAP_MS || Boolean(group[0].low) !== Boolean(r.low))) close();
    group.push(r);
  }
  close();
  return events;
}

/**
 * Detects unusual events in the latest readings, saves new ones as alerts (and extends alerts
 * that are still growing), and returns the recent alerts, newest first.
 */
export async function syncAlerts(): Promise<AlertsResponse> {
  const { readings } = await getWaterData();
  const latestReading = readings.length ? readings[readings.length - 1].timestamp : null;
  const { db } = getWriteClient();

  const since = new Date(
    (latestReading ? Date.parse(latestReading) : Date.now()) - (ALERT_LOOKBACK_HOURS * 3_600_000 + GAP_MS),
  ).toISOString();
  const existing = await db.from(ALERTS_TABLE).select("*").gte("ended_at", since);
  if (existing.error) {
    if (isMissingTable(existing.error)) {
      return { alerts: [], latestReading, setupNeeded: "Create the water_alerts table: run website/supabase/water_alerts.sql in Supabase." };
    }
    return { alerts: [], latestReading, error: existing.error.message };
  }
  const known = existing.data as Alert[];
  const resolved = known.filter((a) => a.status === "resolved")
    .map((a) => ({ start: Date.parse(a.started_at), end: Date.parse(a.ended_at) }));
  const active = known.filter((a) => a.status !== "resolved");
  const events = detectEvents(readings, resolved);

  for (const e of events) {
    const start = Date.parse(e.started_at);
    const end = Date.parse(e.ended_at);
    // An alert still open or being checked absorbs readings that continue the same event.
    const low = alertKind(e) === "low";
    const match = active.find((a) => (alertKind(a) === "low") === low
      && Date.parse(a.started_at) <= end + GAP_MS && Date.parse(a.ended_at) >= start - GAP_MS);
    if (!match) {
      const ins = await db.from(ALERTS_TABLE).upsert(e, { onConflict: "started_at", ignoreDuplicates: true });
      if (ins.error) return { alerts: [], latestReading, error: ins.error.message };
    } else if (Date.parse(match.ended_at) < end || match.readings < e.readings) {
      const upd = await db.from(ALERTS_TABLE).update({
        ended_at: new Date(Math.max(end, Date.parse(match.ended_at))).toISOString(),
        peak_litres: Math.max(e.peak_litres, match.peak_litres),
        total_litres: Math.max(e.total_litres, match.total_litres),
        readings: Math.max(e.readings, match.readings),
        kind: e.kind === "sustained" ? "sustained" : match.kind,
        updated_at: new Date().toISOString(),
      }).eq("id", match.id);
      if (upd.error) return { alerts: [], latestReading, error: upd.error.message };
    }
  }

  const recent = await db.from(ALERTS_TABLE).select("*").gt("started_at", REAL_ALERTS_AFTER) // skip the demo switch row
    .order("started_at", { ascending: false }).limit(50);
  if (recent.error) return { alerts: [], latestReading, error: recent.error.message };
  return { alerts: recent.data as Alert[], latestReading };
}

