import { readFile } from "node:fs/promises";
import path from "node:path";
import { cache } from "react";
import { getCipSegments, withCipStages } from "./cip";
import { DATA_END, SUPABASE_WATER_IS_METER_TOTAL } from "./config";
import { normalizeRows, totalsToUsage, type NormalizeResult } from "./normalize";
import { flagLowDuringCip, flagUnusual } from "./stats";
import { fetchSupabaseRows, getSupabaseSettings } from "./supabase";
import type { DataSource, Reading } from "./types";

const SAMPLE_FILE = path.join(process.cwd(), "data", "sample-water-usage.json");

export type WaterData = { readings: Reading[]; source: DataSource };

const END_MS = DATA_END ? Date.parse(DATA_END) : Infinity;

/**
 * Drops readings after DATA_END, tags each with the CIP cleaning stage running then, and flags
 * unusual readings when the data has no flag column (allowing for cleaning, which uses more).
 * Too little water during cleaning is flagged either way.
 */
async function finish(readings: Reading[], hasFlagColumn: boolean) {
  const kept = withCipStages(readings.filter((r) => Date.parse(r.timestamp) <= END_MS), await getCipSegments());
  return {
    readings: flagLowDuringCip(hasFlagColumn ? kept : flagUnusual(kept)),
    flaggedBy: (hasFlagColumn ? "model" : "site") as DataSource["flaggedBy"],
  };
}

// In development, print once which columns were used, so a wrong guess is easy to spot.
const logged = new Set<string>();
function logInDev(label: string, { readings, columns, skipped }: NormalizeResult) {
  if (process.env.NODE_ENV !== "development") return;
  const mapping = columns
    ? Object.entries(columns).map(([field, column]) => `${field} ← ${column ?? "(none)"}`).join(", ")
    : "no rows";
  const message = `[AquaWatch] ${label}: ${readings.length} readings (${mapping})${skipped ? `, ${skipped} rows skipped` : ""}`;
  if (logged.has(message)) return;
  logged.add(message);
  console.info(message);
}

/**
 * Readings for the site, oldest first. Uses Supabase when its URL and key are in .env,
 * otherwise the sample data in data/sample-water-usage.json.
 */
export const getWaterData = cache(async (): Promise<WaterData> => {
  const supabase = getSupabaseSettings();

  if (supabase) {
    const rows = await fetchSupabaseRows(supabase);
    const result = normalizeRows(rows, `table "${supabase.table}"`);
    logInDev(`Supabase table "${supabase.table}"`, result);
    const usage = SUPABASE_WATER_IS_METER_TOTAL ? totalsToUsage(result.readings) : result.readings;
    const { readings, flaggedBy } = await finish(usage, Boolean(result.columns?.isAnomaly));
    return { readings, source: { kind: "supabase", table: supabase.table, flaggedBy } };
  }

  const rows = JSON.parse(await readFile(SAMPLE_FILE, "utf8"));
  const result = normalizeRows(Array.isArray(rows) ? rows : [], "the sample data");
  logInDev("Sample data (Supabase not configured)", result);
  const { readings, flaggedBy } = await finish(result.readings, Boolean(result.columns?.isAnomaly));
  return { readings, source: { kind: "sample", flaggedBy } };
});
