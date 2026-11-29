import { NextResponse } from "next/server";
import { syncAlerts } from "@/lib/alerts";

export const dynamic = "force-dynamic";

/** Detects new unusual events, saves them as alerts, and returns the recent alerts. */
export async function GET() {
  try {
    return NextResponse.json(await syncAlerts());
  } catch (e) {
    return NextResponse.json({ alerts: [], latestReading: null, error: (e as Error).message }, { status: 500 });
  }
}
