// Your Gmail script and your phone send what they see here. Nothing becomes an entry: it waits on the
// "From bank & phone" page until you tap Add or cross it out.
import { NextResponse } from "next/server";
import { userForKey } from "@/lib/auth";
import { storeInbox } from "@/lib/inbox";
import { parseIncoming, readBody, skipped } from "@/lib/ingest";

export const dynamic = "force-dynamic";

const MAX = 32_000; // characters; a CIMB email's text is about 3.000, a notification a few hundred

const who = (req: Request) => userForKey(req.headers.get("x-ems-key")?.trim() ?? "");
const no = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

/** To test the key from the Gmail script or the phone. */
export async function GET(req: Request) {
  return who(req) ? NextResponse.json({ ok: true }) : no("wrong or missing key", 401);
}

export async function POST(req: Request) {
  const user = who(req);
  if (!user) return no("wrong or missing key", 401);
  if (Number(req.headers.get("content-length") ?? 0) > MAX * 4) return no("too long", 413);
  const raw = await req.text();
  if (raw.length > MAX) return no("too long", 413);
  const m = readBody(raw, req.headers.get("content-type") ?? "");
  if (!m) return no("couldn't read it: send app:, title: and text: lines, or JSON", 400);
  const p = parseIncoming(m);
  // Not money moving (a promo, a shipping update): fine, nothing to keep. 200 so the phone doesn't retry.
  if (skipped(p)) return NextResponse.json({ ok: true, stored: false, skip: p.skip });
  try {
    const stored = await storeInbox(user, p);
    return NextResponse.json({ ok: true, stored, ...(stored ? {} : { skip: "already here" }) });
  } catch (e) {
    return no((e as Error).message, 500);
  }
}
