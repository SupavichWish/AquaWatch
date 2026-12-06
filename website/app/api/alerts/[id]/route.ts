import { NextResponse } from "next/server";
import { announceAlertsChanged } from "@/lib/realtime";
import { ALERTS_TABLE, getWriteClient } from "@/lib/supabaseWrite";

export const dynamic = "force-dynamic";

type Body = { action?: string; operator?: string; cause?: string; note?: string };

const clean = (s: unknown, max: number) => (typeof s === "string" ? s.trim().slice(0, max) : "");

/**
 * Operator actions on an alert:
 *   acknowledge  "I'm checking it" (records who and when)
 *   resolve      closes it with what was found (cause, note)
 *   reopen       back to open
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as Body;
  const operator = clean(body.operator, 60);
  const now = new Date().toISOString();
  let changes: Record<string, unknown>;

  if (body.action === "acknowledge") {
    if (!operator) return NextResponse.json({ error: "Enter your name to acknowledge." }, { status: 400 });
    changes = { status: "acknowledged", acknowledged_by: operator, acknowledged_at: now };
  } else if (body.action === "resolve") {
    const cause = clean(body.cause, 120);
    if (!operator || !cause) return NextResponse.json({ error: "Enter your name and what you found." }, { status: 400 });
    changes = { status: "resolved", resolved_by: operator, resolved_at: now, cause, note: clean(body.note, 1000) || null };
  } else if (body.action === "reopen") {
    changes = { status: "open", resolved_by: null, resolved_at: null };
  } else {
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  }

  const { db } = getWriteClient();
  const res = await db.from(ALERTS_TABLE).update({ ...changes, updated_at: now }).eq("id", Number(id)).select().single();
  if (res.error) return NextResponse.json({ error: res.error.message }, { status: 500 });
  await announceAlertsChanged(); // other operators' pages update straight away
  return NextResponse.json({ alert: res.data });
}
