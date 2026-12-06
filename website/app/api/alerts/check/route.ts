import { NextResponse } from "next/server";
import { checkForAlerts } from "@/lib/alerts";

export const dynamic = "force-dynamic";

/**
 * Checks the latest readings for unusual use, saves new alerts and pushes a notification for each.
 * Call it after writing new readings: the mock service does after each batch (ALERTS_CHECK_URL), and
 * for real meters a Supabase Database Webhook on the readings table can call it.
 * When ALERTS_CHECK_SECRET is set, callers must send it in the x-check-secret header.
 */
export async function POST(request: Request) {
  const secret = process.env.ALERTS_CHECK_SECRET?.trim();
  if (secret && request.headers.get("x-check-secret") !== secret) {
    return NextResponse.json({ error: "Wrong or missing x-check-secret header." }, { status: 401 });
  }
  try {
    const { created, pushed, latestReading, setupNeeded, error } = await checkForAlerts();
    return NextResponse.json({ created: created.length, pushed, latestReading, setupNeeded, error }, { status: error ? 500 : 200 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
