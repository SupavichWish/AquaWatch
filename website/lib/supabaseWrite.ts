import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { detectColumns } from "./normalize";
import { getSupabaseSettings } from "./supabase";

// Server-side writes (alerts, demo readings). Uses SUPABASE_SERVICE_ROLE_KEY when it is set: keep
// that key server-only (never NEXT_PUBLIC_). Without it, the publishable key is used, which can only
// write while Row Level Security is off for the tables, as it is for this demo.

export const ALERTS_TABLE = process.env.SUPABASE_ALERTS_TABLE?.trim() || "water_alerts";

export function getWriteClient(): { db: SupabaseClient; readingsTable: string } {
  const settings = getSupabaseSettings();
  if (!settings) throw new Error("Supabase isn't configured: add its URL and key to .env.");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || settings.key;
  const db = createClient(settings.url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) },
  });
  return { db, readingsTable: settings.table };
}

/** Names of the time and water columns in the readings table (time_stamp / water by default). */
export async function readingColumns(db: SupabaseClient, table: string): Promise<{ time: string; water: string }> {
  const probe = await db.from(table).select("*").limit(1);
  if (probe.error) throw new Error(`Couldn't read "${table}": ${probe.error.message}`);
  if (probe.data.length === 0) return { time: "time_stamp", water: "water" };
  const cols = detectColumns(Object.keys(probe.data[0]), `table "${table}"`);
  return { time: cols.timestamp, water: cols.usage };
}

/** True when a Supabase error means the table doesn't exist yet. */
export const isMissingTable = (error: { code?: string; message: string }) =>
  error.code === "PGRST205" || error.code === "42P01" || /could not find the table|does not exist/i.test(error.message);
