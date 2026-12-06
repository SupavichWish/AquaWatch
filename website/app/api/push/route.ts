import { NextResponse } from "next/server";
import { removeSubscription, saveSubscription } from "@/lib/push";

export const dynamic = "force-dynamic";

type Body = { subscription?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }; endpoint?: unknown };

/** Body { subscription }: push alert notifications from the server to this device. */
export async function POST(request: Request) {
  const { subscription: s } = (await request.json().catch(() => ({}))) as Body;
  if (typeof s?.endpoint !== "string" || typeof s.keys?.p256dh !== "string" || typeof s.keys?.auth !== "string") {
    return NextResponse.json({ error: "Send the browser's push subscription." }, { status: 400 });
  }
  try {
    await saveSubscription({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

/** Body { endpoint }: stop pushing to this device. */
export async function DELETE(request: Request) {
  const { endpoint } = (await request.json().catch(() => ({}))) as Body;
  if (typeof endpoint !== "string") return NextResponse.json({ error: "Send the subscription endpoint." }, { status: 400 });
  try {
    await removeSubscription(endpoint);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
