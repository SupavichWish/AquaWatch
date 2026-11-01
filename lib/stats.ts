import { formatTime } from "./format";
import type { ChartPoint, RangeKey, RangeView, Reading } from "./types";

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

const toPoint = (r: Reading, count = 1): ChartPoint => ({
  t: Date.parse(r.timestamp),
  usage: r.usage,
  isAnomaly: r.isAnomaly,
  score: r.score,
  count,
});

// The most unusual reading in a bucket: lowest score, or highest usage when there are no scores.
const mostUnusual = (a: Reading, b: Reading) =>
  a.score !== null && b.score !== null ? (b.score < a.score ? b : a) : b.usage > a.usage ? b : a;

/**
 * Averages readings (oldest first) into buckets of `bucketSeconds`. A bucket with an unusual
 * reading shows that reading itself instead, so anomalies are never averaged away.
 */
export function downsample(readings: Reading[], bucketSeconds: number): ChartPoint[] {
  const size = bucketSeconds * 1000;
  const points: ChartPoint[] = [];
  let i = 0;
  while (i < readings.length) {
    const bucket = Math.floor(Date.parse(readings[i].timestamp) / size);
    let sum = 0;
    let count = 0;
    let unusual: Reading | null = null;
    for (; i < readings.length && Math.floor(Date.parse(readings[i].timestamp) / size) === bucket; i++) {
      const r = readings[i];
      sum += r.usage;
      count++;
      if (r.isAnomaly) unusual = unusual ? mostUnusual(unusual, r) : r;
    }
    if (unusual) points.push(toPoint(unusual));
    else if (count === 1) points.push(toPoint(readings[i - 1]));
    else points.push({ t: bucket * size, usage: sum / count, isAnomaly: false, score: null, count });
  }
  return points;
}

/** Chart points and figures for every range, so the browser only gets what it draws. */
export function buildViews(readings: Reading[]): Record<RangeKey, RangeView> {
  const views = {} as Record<RangeKey, RangeView>;
  for (const { key, hours, bucketSeconds } of RANGES) {
    const visible = lastHours(readings, hours);
    const { total, average, peak, anomalies } = summarize(visible);
    views[key] = {
      points: downsample(visible, bucketSeconds),
      total,
      average,
      peak,
      anomalies: anomalies.slice(-MAX_LISTED_ANOMALIES),
      anomalyCount: anomalies.length,
    };
  }
  return views;
}

const hourOf = (r: Reading) => formatTime(r.timestamp).slice(0, 2);

/** Median usage of normal (non-anomalous) readings for each hour of the day, keyed "00"–"23". */
export function usualByHour(readings: Reading[]): Record<string, number> {
  const groups = new Map<string, number[]>();
  for (const r of readings) {
    if (r.isAnomaly) continue;
    const key = hourOf(r);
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

export const usualFor = (usual: Record<string, number>, r: Reading) => usual[hourOf(r)] ?? null;
