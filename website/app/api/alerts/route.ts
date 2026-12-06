import { NextResponse } from "next/server";
import { listAlerts } from "@/lib/alerts";

export const dynamic = "force-dynamic";

/** The recent alerts. Detection itself runs when new readings arrive (POST /api/alerts/check). */
export async function GET() {
  try {
    return NextResponse.json(await listAlerts());
  } catch (e) {
    return NextResponse.json({ alerts: [], latestReading: null, error: (e as Error).message }, { status: 500 });
  }
}
