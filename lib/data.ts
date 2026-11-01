import { readFile } from "node:fs/promises";
import path from "node:path";
import { cache } from "react";
import { normalizeRows, type NormalizeResult } from "./normalize";
import { fetchSupabaseRows, getSupabaseSettings } from "./supabase";
import type { DataSource, Reading } from "./types";

const SAMPLE_FILE = path.join(process.cwd(), "data", "sample-water-usage.json");

export type WaterData = { readings: Reading[]; source: DataSource };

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
    return { readings: result.readings, source: { kind: "supabase", table: supabase.table } };
  }

  const rows = JSON.parse(await readFile(SAMPLE_FILE, "utf8"));
  const result = normalizeRows(Array.isArray(rows) ? rows : [], "the sample data");
  logInDev("Sample data (Supabase not configured)", result);
  return { readings: result.readings, source: { kind: "sample" } };
});
