import { NextResponse } from "next/server";
import { DEMO_DURATIONS, DEMO_LEVELS, READING_INTERVAL_SECONDS } from "@/lib/config";
import { getWriteClient, readingColumns } from "@/lib/supabaseWrite";

export const dynamic = "force-dynamic";

const STEP_MS = READING_INTERVAL_SECONDS * 1000;

/**
 * Demo: writes a run of unusual readings into the readings table, ending at the current 30 s slot.
 * For `seconds` of time, each 30 s reading uses about `litres` (±10%). Slots that already have a
 * reading are overwritten; empty ones are filled (the mock service then skips them).
 * The readings table must hold litres per reading (SUPABASE_WATER_IS_METER_TOTAL = false).
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { seconds?: number; level?: string };
  const seconds = DEMO_DURATIONS.find((d) => d === Number(body.seconds));
  const level = DEMO_LEVELS.find((l) => l.key === body.level);
  if (!seconds || !level) return NextResponse.json({ error: "Pick a duration and a level." }, { status: 400 });

  const { db, readingsTable } = getWriteClient();
  const cols = await readingColumns(db, readingsTable);
  const end = Math.floor(Date.now() / STEP_MS) * STEP_MS;
  const count = Math.max(1, Math.round((seconds * 1000) / STEP_MS));
  const slots = Array.from({ length: count }, (_, i) => end - (count - 1 - i) * STEP_MS);
  const iso = (t: number) => new Date(t).toISOString();

  const existing = await db.from(readingsTable).select(cols.time)
    .gte(cols.time, iso(slots[0])).lte(cols.time, iso(end));
  if (existing.error) return NextResponse.json({ error: existing.error.message }, { status: 500 });
  const have = new Set((existing.data as unknown as Record<string, string>[]).map((r) => Date.parse(r[cols.time])));

  const value = () => Math.round(level.litres * (0.9 + Math.random() * 0.2));
  const inserts: Record<string, unknown>[] = [];
  let litres = 0;
  for (const t of slots) {
    const water = value();
    litres += water;
    if (have.has(t)) {
      const upd = await db.from(readingsTable).update({ [cols.water]: water }).eq(cols.time, iso(t));
      if (upd.error) return NextResponse.json({ error: upd.error.message }, { status: 500 });
    } else {
      inserts.push({ [cols.time]: iso(t), [cols.water]: water });
    }
  }
  if (inserts.length) {
    const ins = await db.from(readingsTable).insert(inserts);
    if (ins.error) return NextResponse.json({ error: ins.error.message }, { status: 500 });
  }
  return NextResponse.json({ from: iso(slots[0]), to: iso(end), readings: count, litres, level: level.label });
}
