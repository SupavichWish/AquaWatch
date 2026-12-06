import { ALERT_GAP_MINUTES, ALERT_LOOKBACK_HOURS } from "./config";
import { getWaterData } from "./data";
import { alertKind } from "./alertGuide";
import { REAL_ALERTS_AFTER } from "./demoSwitch";
import { usualByHour, usualFor } from "./stats";
import { pushAlerts } from "./push";
import { announceAlertsChanged } from "./realtime";
import { ALERTS_TABLE, getWriteClient, isMissingTable, readingColumns } from "./supabaseWrite";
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

// Alerts are checked when new readings arrive (POST /api/alerts/check, called by whatever writes the
// readings, and by the demo page), not on every page view. As a safety net, listing the alerts also
// runs a check when none has run on this server instance for CHECK_FALLBACK_MS.
const CHECK_FALLBACK_MS = 2 * 60_000;
let lastCheckAt = 0;
let checking: Promise<CheckResult> | null = null;

export type CheckResult = {
  created: Alert[]; pushed: number; latestReading: string | null; setupNeeded?: string; error?: string;
};

const SETUP_NEEDED = "Create the water_alerts table: run website/supabase/water_alerts.sql in Supabase.";

/**
 * Detects unusual events in the latest readings, saves new ones as alerts (and extends alerts
 * that are still growing), and sends a push notification for each new alert.
 */
export function checkForAlerts(): Promise<CheckResult> {
  checking ??= runCheck().finally(() => { checking = null; });
  return checking;
}

async function runCheck(): Promise<CheckResult> {
  lastCheckAt = Date.now();
  const { readings } = await getWaterData();
  const latestReading = readings.length ? readings[readings.length - 1].timestamp : null;
  const { db } = getWriteClient();
  const fail = (error: string): CheckResult => ({ created: [], pushed: 0, latestReading, error });

  const since = new Date(
    (latestReading ? Date.parse(latestReading) : Date.now()) - (ALERT_LOOKBACK_HOURS * 3_600_000 + GAP_MS),
  ).toISOString();
  const existing = await db.from(ALERTS_TABLE).select("*").gte("ended_at", since);
  if (existing.error) {
    if (isMissingTable(existing.error)) return { created: [], pushed: 0, latestReading, setupNeeded: SETUP_NEEDED };
    return fail(existing.error.message);
  }
  const known = existing.data as Alert[];
  const resolved = known.filter((a) => a.status === "resolved")
    .map((a) => ({ start: Date.parse(a.started_at), end: Date.parse(a.ended_at) }));
  const active = known.filter((a) => a.status !== "resolved");
  const events = detectEvents(readings, resolved);
  const created: Alert[] = [];
  let changed = false;

  for (const e of events) {
    const start = Date.parse(e.started_at);
    const end = Date.parse(e.ended_at);
    // An alert still open or being checked absorbs readings that continue the same event.
    const low = alertKind(e) === "low";
    const match = active.find((a) => (alertKind(a) === "low") === low
      && Date.parse(a.started_at) <= end + GAP_MS && Date.parse(a.ended_at) >= start - GAP_MS);
    if (!match) {
      // Only rows really inserted come back, so two checks at once can't notify twice.
      const ins = await db.from(ALERTS_TABLE).upsert(e, { onConflict: "started_at", ignoreDuplicates: true }).select();
      if (ins.error) return fail(ins.error.message);
      created.push(...(ins.data as Alert[]));
    } else if (Date.parse(match.ended_at) < end || match.readings < e.readings) {
      const upd = await db.from(ALERTS_TABLE).update({
        ended_at: new Date(Math.max(end, Date.parse(match.ended_at))).toISOString(),
        peak_litres: Math.max(e.peak_litres, match.peak_litres),
        total_litres: Math.max(e.total_litres, match.total_litres),
        readings: Math.max(e.readings, match.readings),
        kind: e.kind === "sustained" ? "sustained" : match.kind,
        updated_at: new Date().toISOString(),
      }).eq("id", match.id);
      if (upd.error) return fail(upd.error.message);
      changed = true;
    }
  }

  const [pushed] = await Promise.all([
    created.length ? pushAlerts(created) : 0,
    created.length || changed ? announceAlertsChanged() : undefined,
  ]);
  return { created, pushed, latestReading };
}

// Name of the readings table's time column, found once per server instance.
let timeColumn: string | null = null;

/** Time of the newest reading, read with one small query. */
async function newestReading(): Promise<string | null> {
  const { db, readingsTable } = getWriteClient();
  timeColumn ??= (await readingColumns(db, readingsTable)).time;
  const res = await db.from(readingsTable).select(timeColumn).order(timeColumn, { ascending: false }).limit(1);
  if (res.error || !res.data.length) return null;
  const value = (res.data[0] as unknown as Record<string, string>)[timeColumn];
  return Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
}

/** The recent alerts, newest first, and the time of the newest reading. Cheap: no readings loaded. */
export async function listAlerts(): Promise<AlertsResponse> {
  if (Date.now() - lastCheckAt > CHECK_FALLBACK_MS) {
    const check = await checkForAlerts(); // nothing has checked lately (e.g. no trigger set up)
    if (check.setupNeeded) return { alerts: [], latestReading: check.latestReading, setupNeeded: check.setupNeeded };
  }
  const { db } = getWriteClient();
  const [recent, latestReading] = await Promise.all([
    db.from(ALERTS_TABLE).select("*").gt("started_at", REAL_ALERTS_AFTER) // skip the demo's setting rows
      .order("started_at", { ascending: false }).limit(50),
    newestReading(),
  ]);
  if (recent.error) {
    if (isMissingTable(recent.error)) return { alerts: [], latestReading, setupNeeded: SETUP_NEEDED };
    return { alerts: [], latestReading, error: recent.error.message };
  }
  return { alerts: recent.data as Alert[], latestReading };
}
