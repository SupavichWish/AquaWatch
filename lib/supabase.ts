import { createClient, type PostgrestError } from "@supabase/supabase-js";
import { DATA_END, MAX_RANGE_DAYS, READING_INTERVAL_SECONDS, REVALIDATE_SECONDS } from "./config";
import { detectColumns } from "./normalize";

// Connection settings are read from .env (or .env.local). The first variable that is set wins,
// so the names Supabase's own templates use all work.
const URL_VARS = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_URL"];
const KEY_VARS = [
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_ANON_KEY",
  "SUPABASE_KEY",
];
const DEFAULT_TABLE = "water_usage";

const PAGE_SIZE = 1000; // Supabase returns at most 1,000 rows per request by default
// The newest readings kept for the site: enough for the longest range, plus a day's margin.
const MAX_ROWS = Math.ceil(((MAX_RANGE_DAYS + 1) * 86_400) / READING_INTERVAL_SECONDS);
const PARALLEL_PAGES = 10; // pages requested at once

export type SupabaseSettings = { url: string; key: string; table: string };

const firstSet = (names: string[]) => {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return undefined;
};

/** Supabase settings from the environment, or null when Supabase isn't configured at all. */
export function getSupabaseSettings(): SupabaseSettings | null {
  const url = firstSet(URL_VARS);
  const key = firstSet(KEY_VARS);
  if (!url && !key) return null;
  if (!url) throw new Error(`Supabase key found, but no project URL. Add ${URL_VARS[0]} to .env.`);
  if (!key) throw new Error(`Supabase URL found, but no API key. Add ${KEY_VARS[2]} to .env.`);
  return { url, key, table: process.env.SUPABASE_TABLE?.trim() || DEFAULT_TABLE };
}

function explain(error: PostgrestError, { url, table }: SupabaseSettings): Error {
  const hint = error.hint ? ` Supabase suggests: ${error.hint}` : "";
  if (error.code === "PGRST205" || error.code === "42P01") {
    return new Error(`Table "${table}" wasn't found. Set SUPABASE_TABLE in .env to your table's name.${hint}`);
  }
  if (/api key|jwt/i.test(error.message)) {
    return new Error(`Supabase rejected the API key: ${error.message}. Check the key in .env.`);
  }
  if (/fetch failed|network/i.test(error.message)) {
    return new Error(`Couldn't reach Supabase at ${url}. Check the project URL in .env.`);
  }
  return new Error(`Supabase error reading "${table}": ${error.message}.${hint}`);
}

/** The newest rows of the readings table (up to MAX_ROWS), as returned by Supabase. */
export async function fetchSupabaseRows(settings: SupabaseSettings): Promise<Record<string, unknown>[]> {
  const supabase = createClient(settings.url, settings.key, {
    auth: { persistSession: false, autoRefreshToken: false },
    // Let Next.js cache responses for the same period the pages revalidate.
    global: { fetch: (input, init) => fetch(input, { ...init, next: { revalidate: REVALIDATE_SECONDS } }) },
  });
  const table = () => supabase.from(settings.table).select("*");
  // Only rows up to DATA_END, so the newest MAX_ROWS still cover the longest range before it.
  const upToEnd = <Q extends { lte: (column: string, value: string) => Q }>(query: Q, column: string) =>
    DATA_END ? query.lte(column, DATA_END) : query;

  // Read one row first to find the time column, so the rest can be fetched newest first.
  const probe = await table().limit(1);
  if (probe.error) throw explain(probe.error, settings);
  if (probe.data.length === 0) return [];
  const { timestamp } = detectColumns(Object.keys(probe.data[0]), `table "${settings.table}"`);

  const fetchPage = async (from: number) => {
    const page = await upToEnd(table(), timestamp)
      .order(timestamp, { ascending: false })
      .range(from, Math.min(from + PAGE_SIZE, MAX_ROWS) - 1);
    if (page.error) throw explain(page.error, settings);
    return page.data;
  };

  // A month of 30-second readings is ~90 pages, so request them in parallel batches.
  const rows: Record<string, unknown>[] = [];
  for (let start = 0; start < MAX_ROWS; start += PAGE_SIZE * PARALLEL_PAGES) {
    const starts: number[] = [];
    for (let from = start; from < Math.min(start + PAGE_SIZE * PARALLEL_PAGES, MAX_ROWS); from += PAGE_SIZE) {
      starts.push(from);
    }
    const pages = await Promise.all(starts.map(fetchPage));
    for (const page of pages) rows.push(...page);
    if (pages.some((page) => page.length < PAGE_SIZE)) break;
  }
  return rows;
}
