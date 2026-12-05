import { NextResponse } from "next/server";
import { randomAnomaliesOn, setRandomAnomalies } from "@/lib/demoSwitch";
import { getWriteClient } from "@/lib/supabaseWrite";

export const dynamic = "force-dynamic";

/** Whether the mock data service is adding random unusual events: { on: boolean }. */
export async function GET() {
  try {
    return NextResponse.json({ on: await randomAnomaliesOn(getWriteClient().db) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

/** Body { on: boolean }: resume (true) or stop (false) the mock service's random events. */
export async function PUT(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { on?: unknown };
  if (typeof body.on !== "boolean") return NextResponse.json({ error: "Send on: true or false." }, { status: 400 });
  try {
    const { db } = getWriteClient();
    await setRandomAnomalies(db, body.on);
    return NextResponse.json({ on: await randomAnomaliesOn(db) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
