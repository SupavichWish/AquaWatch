import { NAIVE_TIME_OFFSET } from "./config";
import type { Reading } from "./types";

type Row = Record<string, unknown>;

// Column names AquaWatch looks for, in order of preference (matched case-insensitively).
// If your table uses a name that isn't listed, add it to the front of the matching list.
export const COLUMN_NAMES = {
  timestamp: [
    "time_stamp", "timestamp", "recorded_at", "reading_time", "read_at", "measured_at", "datetime", "date_time",
    "time", "ts", "created_at", "date",
  ],
  usage: [
    "water", "usage", "water_usage", "usage_l", "usage_liters", "usage_litres", "liters", "litres",
    "volume", "consumption", "reading", "value", "amount", "flow",
  ],
  isAnomaly: [
    "is_anomaly", "anomaly", "is_anomalous", "anomalous", "anomaly_flag", "prediction", "predicted", "label", "flag",
  ],
  score: ["anomaly_score", "score", "decision_score", "decision_function"],
};

export type ColumnMap = {
  timestamp: string;
  usage: string;
  isAnomaly: string | null;
  score: string | null;
};

function findColumn(columns: string[], candidates: string[]): string | null {
  const byLower = new Map(columns.map((c) => [c.toLowerCase(), c]));
  for (const name of candidates) {
    const match = byLower.get(name);
    if (match) return match;
  }
  return null;
}

/** Works out which column holds which field. `source` is only used in error messages. */
export function detectColumns(columns: string[], source: string): ColumnMap {
  const timestamp = findColumn(columns, COLUMN_NAMES.timestamp);
  const usage = findColumn(columns, COLUMN_NAMES.usage);
  const missing = [!timestamp && "timestamp", !usage && "usage"].filter(Boolean);

  if (missing.length) {
    throw new Error(
      `Couldn't find a ${missing.join(" or ")} column in ${source}. ` +
        `Columns found: ${columns.join(", ") || "(none)"}. ` +
        `Add the right name to COLUMN_NAMES in lib/normalize.ts.`,
    );
  }

  return {
    timestamp: timestamp!,
    usage: usage!,
    isAnomaly: findColumn(columns, COLUMN_NAMES.isAnomaly),
    score: findColumn(columns, COLUMN_NAMES.score),
  };
}

const HAS_ZONE = /(?:Z|[+-]\d{2}:?\d{2}|[+-]\d{2})$/i;

/** Milliseconds since epoch, or null. Times without a zone are read at NAIVE_TIME_OFFSET. */
export function parseTime(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 1e12 ? value * 1000 : value; // Unix seconds or milliseconds
  }
  if (typeof value !== "string" || !value.trim()) return null;

  let text = value.trim().replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) text += "T00:00:00"; // date only
  if (!HAS_ZONE.test(text)) text += NAIVE_TIME_OFFSET;
  text = text.replace(/([+-]\d{2})$/, "$1:00"); // "+07" -> "+07:00"

  const ms = Date.parse(text);
  return Number.isNaN(ms) ? null : ms;
}

function parseNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Reads the anomaly flag. Accepts booleans, "true"/"false", scikit-learn's predict() output
 * (-1 = anomaly, 1 = normal), or a 0/1 label (1 = anomaly). The numeric convention is chosen
 * from the whole column: any -1 means scikit-learn style; otherwise a 0 means 0/1 labels.
 */
function anomalyReader(values: unknown[]) {
  const numeric = values.map(parseNumber);
  const oneMeansAnomaly = !numeric.includes(-1) && numeric.includes(0);
  const truthy = new Set(["true", "t", "yes", "y", "anomaly", "anomalous"]);

  return (value: unknown): boolean => {
    if (typeof value === "boolean") return value;
    if (typeof value === "string" && truthy.has(value.trim().toLowerCase())) return true;
    const n = parseNumber(value);
    return n === -1 || (oneMeansAnomaly && n === 1);
  };
}

export type NormalizeResult = { readings: Reading[]; columns: ColumnMap | null; skipped: number };

/** Turns raw rows (from Supabase or JSON) into readings, sorted oldest first. */
export function normalizeRows(rows: Row[], source: string): NormalizeResult {
  if (rows.length === 0) return { readings: [], columns: null, skipped: 0 };

  const keys = [...new Set(rows.slice(0, 50).flatMap((r) => Object.keys(r ?? {})))];
  const columns = detectColumns(keys, source);
  const readFlag = anomalyReader(columns.isAnomaly ? rows.map((r) => r[columns.isAnomaly!]) : []);

  const readings: Reading[] = [];
  for (const row of rows) {
    const ms = parseTime(row[columns.timestamp]);
    const usage = parseNumber(row[columns.usage]);
    if (ms === null || usage === null) continue;
    readings.push({
      timestamp: new Date(ms).toISOString(),
      usage,
      isAnomaly: columns.isAnomaly ? readFlag(row[columns.isAnomaly]) : false,
      score: columns.score ? parseNumber(row[columns.score]) : null,
    });
  }

  readings.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  return { readings, columns, skipped: rows.length - readings.length };
}

/**
 * Turns running meter totals (readings sorted oldest first) into the water used since the
 * previous reading. The oldest reading has nothing before it, so it is dropped. If the total
 * goes down (meter reset or replaced), the new total is taken as the use since the reset.
 */
export function totalsToUsage(readings: Reading[]): Reading[] {
  const result: Reading[] = [];
  for (let i = 1; i < readings.length; i++) {
    const diff = readings[i].usage - readings[i - 1].usage;
    result.push({ ...readings[i], usage: diff >= 0 ? diff : Math.max(readings[i].usage, 0) });
  }
  return result;
}
