import { startOf } from "./format";
import { windowOf } from "./stats";
import type { Reading } from "./types";

export type TotalsRangeKey = "24h" | "7d" | "30d";

// Ranges on the Total usage page. `stepSeconds` is the spacing of points on the running-total
// chart; `breakdown` is how use is split into bars (per hour for a day, per day otherwise).
export const TOTALS_RANGES: {
  key: TotalsRangeKey; label: string; hours: number; stepSeconds: number; breakdown: "hour" | "day";
}[] = [
  { key: "24h", label: "24 hours", hours: 24, stepSeconds: 5 * 60, breakdown: "hour" },
  { key: "7d", label: "7 days", hours: 24 * 7, stepSeconds: 30 * 60, breakdown: "day" },
  { key: "30d", label: "30 days", hours: 24 * 30, stepSeconds: 60 * 60, breakdown: "day" },
];

/** One bar: the water used in a local hour or day. */
export type UsageBucket = {
  /** Start of the hour or day, in ms */
  t: number;
  total: number;
  readings: number;
  unusual: number;
  /** True when the period only covers part of this hour or day */
  partial: boolean;
};

export type TotalsView = {
  /** Water used since the start of the period, at each point in time */
  running: { t: number; total: number }[];
  buckets: UsageBucket[];
  total: number;
  /** Average use per hour (24-hour view) or per day (longer views), over the time covered */
  averagePerBucket: number;
  /** The hour or day with the most use */
  highest: UsageBucket | null;
  unusual: number;
  from: number | null;
  to: number | null;
};

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

function buildView(
  readings: Reading[], hours: number, stepSeconds: number, breakdown: "hour" | "day", start: number | null,
): TotalsView {
  const visible = windowOf(readings, hours, start);
  if (visible.length === 0) {
    return { running: [], buckets: [], total: 0, averagePerBucket: 0, highest: null, unusual: 0, from: start, to: null };
  }

  const to = Date.parse(visible[visible.length - 1].timestamp);
  const from = start ?? to - hours * HOUR_MS;
  const bucketMs = breakdown === "hour" ? HOUR_MS : DAY_MS;
  const stepMs = stepSeconds * 1000;

  // Running total starts at 0 at the start of the period and keeps the last value in each step.
  const running: { t: number; total: number }[] = [{ t: Math.max(from, Date.parse(visible[0].timestamp) - 30_000), total: 0 }];
  const buckets: UsageBucket[] = [];
  let total = 0;
  let unusual = 0;

  for (const r of visible) {
    const t = Date.parse(r.timestamp);
    total += r.usage;
    if (r.isAnomaly) unusual++;

    const stepEnd = Math.ceil(t / stepMs) * stepMs;
    const last = running[running.length - 1];
    if (last.t === stepEnd) last.total = total;
    else running.push({ t: stepEnd, total });

    const start = startOf(t, bucketMs);
    let bucket = buckets[buckets.length - 1];
    if (!bucket || bucket.t !== start) {
      bucket = { t: start, total: 0, readings: 0, unusual: 0, partial: false };
      buckets.push(bucket);
    }
    bucket.total += r.usage;
    bucket.readings++;
    if (r.isAnomaly) bucket.unusual++;
  }
  // The last running point is the newest reading itself, not the end of its step.
  running[running.length - 1] = { t: to, total };

  // The first and last bars may only cover part of their hour or day.
  const first = buckets[0];
  const end = buckets[buckets.length - 1];
  if (first.t < Math.max(from, Date.parse(visible[0].timestamp)) - 60_000) first.partial = true;
  if (end.t + bucketMs > to + 60_000) end.partial = true;

  const coveredMs = to - Math.max(from, Date.parse(visible[0].timestamp));
  const highest = buckets.reduce<UsageBucket | null>((max, b) => (!max || b.total > max.total ? b : max), null);

  return {
    running,
    buckets,
    total,
    averagePerBucket: coveredMs > 0 ? total / (coveredMs / bucketMs) : total,
    highest,
    unusual,
    from,
    to,
  };
}

/** Running totals and per-hour or per-day use for every range on the Total usage page. */
export function buildTotalsViews(readings: Reading[], start: number | null = null): Record<TotalsRangeKey, TotalsView> {
  const views = {} as Record<TotalsRangeKey, TotalsView>;
  for (const { key, hours, stepSeconds, breakdown } of TOTALS_RANGES) {
    views[key] = buildView(readings, hours, stepSeconds, breakdown, start);
  }
  return views;
}
