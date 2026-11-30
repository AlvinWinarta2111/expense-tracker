// Daily Vercel cron (see vercel.json, 03:00 UTC = 10:00 WIB):
//  - adds any recurring entries that are due (also happens whenever someone opens the app)
//  - touches Supabase so a free project doesn't pause from inactivity
import { NextResponse } from "next/server";
import { supabase } from "@/lib/data";
import { runRecurring } from "@/lib/plan";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const expected = process.env.CRON_SECRET;
  if (expected && req.headers.get("authorization") !== `Bearer ${expected}`) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  let recurringAdded = 0;
  let recurringError: string | null = null;
  try {
    recurringAdded = await runRecurring();
  } catch (e) {
    recurringError = (e as Error).message;
  }
  const { error } = await supabase().from("categories").select("id").limit(1);
  const ok = !error && !recurringError;
  return NextResponse.json({ ok, recurringAdded, recurringError, at: new Date().toISOString() }, { status: ok ? 200 : 500 });
}
