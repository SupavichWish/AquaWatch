import {
  ANOMALY_FACTOR, ANOMALY_MIN_USAGE, LOW_FACTOR, LOW_MIN_USUAL, LOW_WINDOW, SUSTAINED_FACTOR, SUSTAINED_MIN_USAGE,
  SUSTAINED_WINDOW,
} from "./config";
import { LOCAL_OFFSET_MS, formatTime } from "./format";
import type { ChartPoint, CipSegment, RangeKey, RangeView, Reading } from "./types";

// Time ranges on the Monitoring page. Readings arrive every 30 seconds, so the 1-hour view shows
// every reading; longer views average them into buckets so the chart stays readable and fast.
export const RANGES: { key: RangeKey; label: string; hours: number; bucketSeconds: number }[] = [
  { key: "1h", label: "1 hour", hours: 1, bucketSeconds: 30 },
  { key: "24h", label: "24 hours", hours: 24, bucketSeconds: 60 },
  { key: "7d", label: "7 days", hours: 24 * 7, bucketSeconds: 10 * 60 },
  { key: "30d", label: "30 days", hours: 24 * 30, bucketSeconds: 30 * 60 },
];

// The table lists at most this many unusual readings per range.
const MAX_LISTED_ANOMALIES = 200;

/** Readings from the last `hours`, measured back from the latest reading (not from "now"). */
export function lastHours(readings: Reading[], hours: number): Reading[] {
  if (readings.length === 0) return readings;
  const start = Date.parse(readings[readings.length - 1].timestamp) - hours * 3_600_000;
  return readings.filter((r) => Date.parse(r.timestamp) > start);
}

/**
 * Readings in a window of `hours`. With a `start` time (ms) the window runs forward from it;
 * without one it ends at the latest reading. A reading holds the use since the one before, so a
 * reading exactly at the start belongs to the previous window.
 */
export function windowOf(readings: Reading[], hours: number, start: number | null): Reading[] {
  if (start === null) return lastHours(readings, hours);
  const end = start + hours * 3_600_000;
  return readings.filter((r) => {
    const t = Date.parse(r.timestamp);
    return t > start && t <= end;
  });
}

export function summarize(readings: Reading[]) {
  const total = readings.reduce((sum, r) => sum + r.usage, 0);
  const peak = readings.reduce<Reading | null>((max, r) => (!max || r.usage > max.usage ? r : max), null);
  return {
    total,
    average: readings.length ? total / readings.length : 0,
    peak,
    anomalies: readings.filter((r) => r.isAnomaly),
    latest: readings.length ? readings[readings.length - 1] : null,
  };
}

const toPoint = (r: Reading, usual: Record<string, number>): ChartPoint => ({
  t: Date.parse(r.timestamp),
  usage: r.usage,
  isAnomaly: r.isAnomaly,
  score: r.score,
  count: 1,
  baseline: usualFor(usual, r),
});

// The most unusual reading in a bucket: lowest score, or highest usage when there are no scores.
const mostUnusual = (a: Reading, b: Reading) =>
  a.score !== null && b.score !== null ? (b.score < a.score ? b : a) : b.usage > a.usage ? b : a;

/**
 * Averages readings (oldest first) into buckets of `bucketSeconds`. A bucket with an unusual
 * reading shows that reading itself instead, so anomalies are never averaged away.
 */
export function downsample(readings: Reading[], bucketSeconds: number, usual: Record<string, number> = {}): ChartPoint[] {
  const size = bucketSeconds * 1000;
  const points: ChartPoint[] = [];
  let i = 0;
  while (i < readings.length) {
    const bucket = Math.floor(Date.parse(readings[i].timestamp) / size);
    let sum = 0;
    let count = 0;
    let baseSum = 0;
    let baseCount = 0;
    let unusual: Reading | null = null;
    for (; i < readings.length && Math.floor(Date.parse(readings[i].timestamp) / size) === bucket; i++) {
      const r = readings[i];
      sum += r.usage;
      count++;
      const b = usualFor(usual, r);
      if (b !== null) { baseSum += b; baseCount++; }
      if (r.isAnomaly) unusual = unusual ? mostUnusual(unusual, r) : r;
    }
    const baseline = baseCount ? baseSum / baseCount : null;
    if (unusual) points.push({ ...toPoint(unusual, usual), baseline });
    else if (count === 1) points.push(toPoint(readings[i - 1], usual));
    else points.push({ t: bucket * size, usage: sum / count, isAnomaly: false, score: null, count, baseline });
  }
  return points;
}

/** Chart points and figures for every range, so the browser only gets what it draws. */
export function buildViews(
  readings: Reading[], start: number | null = null, cip: CipSegment[] = [], usual: Record<string, number> = {},
): Record<RangeKey, RangeView> {
  const views = {} as Record<RangeKey, RangeView>;
  const latest = readings.length ? Date.parse(readings[readings.length - 1].timestamp) : null;
  for (const { key, hours, bucketSeconds } of RANGES) {
    const visible = windowOf(readings, hours, start);
    const { total, average, peak, anomalies } = summarize(visible);
    // The chart spans the first to the last reading shown; clip the cleaning bands to that.
    const first = visible.length ? Date.parse(visible[0].timestamp) : 0;
    const last = visible.length ? Date.parse(visible[visible.length - 1].timestamp) : 0;
    views[key] = {
      cip: cip
        .filter((s) => s.end > first && s.start < last)
        .map((s) => ({ ...s, start: Math.max(s.start, first), end: Math.min(s.end, last) })),
      points: downsample(visible, bucketSeconds, usual),
      total,
      average,
      peak,
      anomalies: anomalies.slice(-MAX_LISTED_ANOMALIES),
      anomalyCount: anomalies.length,
      from: start ?? (latest === null ? null : latest - hours * 3_600_000),
      to: visible.length ? Date.parse(visible[visible.length - 1].timestamp) : start !== null ? start + hours * 3_600_000 : null,
    };
  }
  return views;
}

const hourOf = (r: Reading) => formatTime(r.timestamp).slice(0, 2);
const isWeekend = (r: Reading) => {
  const day = new Date(Date.parse(r.timestamp) + LOCAL_OFFSET_MS).getUTCDay(); // local day of week
  return day === 0 || day === 6;
};

/**
 * Which baseline a reading is compared with. During CIP cleaning that is the cleaning stage
 * (cleaning uses far more water, whatever the hour); otherwise the hour of day, separately for
 * weekdays and weekends ("wd:09", "we:09"), from readings outside cleaning only, so cleaning
 * doesn't raise the normal baseline for those hours.
 */
const baselineKey = (r: Reading) => (r.cip ? `cip:${r.cip}` : `${isWeekend(r) ? "we" : "wd"}:${hourOf(r)}`);

/**
 * Median usage of normal (non-anomalous) readings for each baseline: each hour of the day on
 * weekdays and weekends, and each CIP cleaning stage ("cip:PreRinse" and so on).
 */
export function usualByHour(readings: Reading[]): Record<string, number> {
  const groups = new Map<string, number[]>();
  for (const r of readings) {
    if (r.isAnomaly) continue;
    const key = baselineKey(r);
    const group = groups.get(key);
    if (group) group.push(r.usage);
    else groups.set(key, [r.usage]);
  }
  const usual: Record<string, number> = {};
  groups.forEach((values, key) => {
    values.sort((a, b) => a - b);
    const mid = Math.floor(values.length / 2);
    usual[key] = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
  });
  return usual;
}

export const usualFor = (usual: Record<string, number>, r: Reading) => usual[baselineKey(r)] ?? null;

/**
 * Marks unusual readings, for tables with no anomaly column. Readings are compared with others
 * that share their baseline (same hour of day on a weekday or weekend, or during CIP cleaning the
 * same cleaning stage), so busy hours and cleaning are allowed more water. Two rules:
 *  - spike: one reading above ANOMALY_FACTOR × the 99th percentile for its baseline (at least
 *    ANOMALY_MIN_USAGE);
 *  - sustained: the average of the last SUSTAINED_WINDOW readings is at least SUSTAINED_FACTOR ×
 *    the usual (median) for its baseline, and at least SUSTAINED_MIN_USAGE, with the reading itself
 *    above usual. This catches something left running, where no single reading is extreme.
 */
export function flagUnusual(readings: Reading[]): Reading[] {
  const groups = new Map<string, number[]>();
  const keys = readings.map(baselineKey);
  readings.forEach((r, i) => {
    const group = groups.get(keys[i]);
    if (group) group.push(r.usage);
    else groups.set(keys[i], [r.usage]);
  });
  const limits = new Map<string, number>();
  const medians = new Map<string, number>();
  groups.forEach((values, key) => {
    values.sort((a, b) => a - b);
    const p99 = values[Math.floor(0.99 * (values.length - 1))];
    limits.set(key, Math.max(ANOMALY_FACTOR * p99, ANOMALY_MIN_USAGE));
    medians.set(key, values[Math.floor(values.length / 2)]);
  });
  let windowSum = 0;
  return readings.map((r, i) => {
    windowSum += r.usage - (i >= SUSTAINED_WINDOW ? readings[i - SUSTAINED_WINDOW].usage : 0);
    const usual = medians.get(keys[i])!;
    const avg = windowSum / Math.min(i + 1, SUSTAINED_WINDOW);
    const spike = r.usage > limits.get(keys[i])!;
    const sustained = i + 1 >= SUSTAINED_WINDOW && avg >= Math.max(SUSTAINED_FACTOR * usual, SUSTAINED_MIN_USAGE)
      && r.usage > usual * 1.5;
    return { ...r, isAnomaly: spike || sustained };
  });
}

/**
 * Marks too little water during CIP cleaning. A cleaning stage needs its water, so LOW_WINDOW
 * readings in a row in the same stage, each below LOW_FACTOR × that stage's usual (median) use,
 * mean the cleaning may not be working: supply valve shut, pump off, tank empty or spray heads
 * blocked. Outside cleaning, low use is normal and never flagged. Flagged readings get isAnomaly
 * and low. Runs on every table, whether or not it has its own anomaly column.
 */
export function flagLowDuringCip(readings: Reading[]): Reading[] {
  const usual = usualByHour(readings);
  const out = [...readings];
  let run: number[] = [];
  const flush = () => {
    if (run.length >= LOW_WINDOW) for (const j of run) out[j] = { ...out[j], isAnomaly: true, low: true };
    run = [];
  };
  readings.forEach((r, i) => {
    const typical = r.cip ? usual[`cip:${r.cip}`] : undefined;
    const low = typical !== undefined && typical >= LOW_MIN_USUAL && !r.isAnomaly && r.usage < typical * LOW_FACTOR;
    if (!low || (run.length && readings[run[run.length - 1]].cip !== r.cip)) flush();
    if (low) run.push(i);
  });
  flush();
  return out;
}
