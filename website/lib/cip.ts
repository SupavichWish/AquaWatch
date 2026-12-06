import { readFile } from "node:fs/promises";
import path from "node:path";
import { cache } from "react";
import { createClient } from "@supabase/supabase-js";
import { DATA_END } from "./config";
import { parseTime } from "./normalize";
import { getSupabaseSettings } from "./supabase";
import type { CipSegment, CipStage, Reading } from "./types";

// CIP (clean-in-place) cleaning log: one row per state change, in the format
//   id, state, timestamp      e.g.  2, PreRinse, 2026-11-30 09:00
// A state lasts until the next row; times without a zone are Bangkok time. Read from the Supabase
// table named in SUPABASE_CIP_TABLE when that is set, otherwise from data/cip-states.csv.
const CIP_FILE = path.join(process.cwd(), "data", "cip-states.csv");

// State names as written in the data (matched ignoring case, spaces, "-" and "_").
const STAGES: Record<string, CipStage> = {
  prerinse: "PreRinse",
  intermediaterinse: "IntermediateRinse",
  acidwash: "AcidWash",
  disinfection: "Disinfection",
  finalrinse: "FinalRinse",
};
const IDLE = "idle";

type Row = Record<string, unknown>;
type Change = { t: number; stage: CipStage | null }; // null = Idle

const key = (s: string) => s.toLowerCase().replace(/[\s_-]/g, "");

function parseCsv(text: string): Row[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length === 0) return [];
  const header = lines[0].split(",").map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const cells = line.split(",");
    return Object.fromEntries(header.map((h, i) => [h, cells[i]?.trim() ?? ""]));
  });
}

// The CIP log changes rarely, so each server instance keeps it in memory for 10 minutes.
const CIP_KEEP_MS = 10 * 60_000;
let held: { rows: Row[]; at: number } | null = null;

async function readRows(): Promise<Row[]> {
  if (held && Date.now() - held.at < CIP_KEEP_MS) return held.rows;
  const rows = await readRowsNow();
  held = { rows, at: Date.now() };
  return rows;
}

async function readRowsNow(): Promise<Row[]> {
  const table = process.env.SUPABASE_CIP_TABLE?.trim();
  const settings = table ? getSupabaseSettings() : null;
  if (table && settings) {
    const supabase = createClient(settings.url, settings.key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) },
    });
    const { data, error } = await supabase.from(table).select("*").limit(10_000);
    if (error) throw new Error(`Supabase error reading CIP table "${table}": ${error.message}`);
    return data;
  }
  try {
    return parseCsv(await readFile(CIP_FILE, "utf8"));
  } catch {
    return []; // no CIP data: the chart simply shows none
  }
}

function toChanges(rows: Row[]): Change[] {
  const endMs = DATA_END ? Date.parse(DATA_END) : Infinity;
  const changes: Change[] = [];
  for (const row of rows) {
    const lower = Object.fromEntries(Object.entries(row).map(([k, v]) => [k.toLowerCase(), v]));
    const t = parseTime(lower.timestamp ?? lower.time_stamp);
    const state = typeof lower.state === "string" ? key(lower.state) : "";
    if (t === null || t > endMs) continue;
    if (state === IDLE) changes.push({ t, stage: null });
    else if (STAGES[state]) changes.push({ t, stage: STAGES[state] });
  }
  return changes.sort((a, b) => a.t - b.t);
}

/**
 * Tags each reading (oldest first) with the CIP stage running at its time, or null. Segments must
 * be oldest first, as getCipSegments returns them.
 */
export function withCipStages(readings: Reading[], segments: CipSegment[]): Reading[] {
  let j = 0;
  return readings.map((r) => {
    const t = Date.parse(r.timestamp);
    while (j < segments.length && segments[j].end <= t) j++;
    const s = segments[j];
    return { ...r, cip: s && s.start <= t ? s.stage : null };
  });
}

/** Every CIP stage as a time span (start/end in ms), oldest first. Idle time is left out. */
export const getCipSegments = cache(async (): Promise<CipSegment[]> => {
  const changes = toChanges(await readRows());
  const endMs = DATA_END ? Date.parse(DATA_END) : Infinity;
  const segments: CipSegment[] = [];
  changes.forEach((c, i) => {
    if (!c.stage) return;
    const end = Math.min(changes[i + 1]?.t ?? endMs, endMs);
    if (Number.isFinite(end) && end > c.t) segments.push({ stage: c.stage, start: c.t, end });
  });
  return segments;
});
