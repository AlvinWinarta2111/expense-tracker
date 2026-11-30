// Daily Vercel cron (see vercel.json). Touches Supabase so a free project doesn't pause from inactivity.
// Replaces the GitHub Actions job that kept the Streamlit app awake.
import { NextResponse } from "next/server";
import { supabase } from "@/lib/data";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const expected = process.env.CRON_SECRET;
  if (expected && req.headers.get("authorization") !== `Bearer ${expected}`) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const { error } = await supabase().from("categories").select("id").limit(1);
  return NextResponse.json({ ok: !error, at: new Date().toISOString() }, { status: error ? 500 : 200 });
}
