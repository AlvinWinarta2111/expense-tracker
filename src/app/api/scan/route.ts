// Reads a photo of a bill: POST the JPEG itself, get the items back. Only while you're logged in. The photo isn't kept.
// It has its own route so that the text reader (about 75 MB) is loaded here and nowhere else.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { parseBill, type Bill } from "@/lib/bill";
import { todayISO } from "@/lib/data";
import { toRows, type Box } from "@/lib/textlines";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // normally 2 or 3 seconds, a bit more after a quiet period

/** areas: where each line of the bill is in the photo (BillItem.rows points to these). */
export type ScanResult = { bill: Bill; areas: Box[] };

const refuse = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(req: Request) {
  if (!(await getCurrentUser())) return refuse("Your login has ended. Log in again, then scan the bill.", 401);
  const photo = new Uint8Array(await req.arrayBuffer());
  if (photo[0] !== 0xff || photo[1] !== 0xd8) return refuse("That isn't a photo this can read.", 415);
  try {
    const { readText } = await import("@/lib/ocr");
    const { rows, areas } = toRows(await readText(photo));
    return NextResponse.json({ bill: parseBill(rows, todayISO()), areas } satisfies ScanResult, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("Reading a bill failed:", e);
    return refuse("The bill couldn't be read. Try again, or type it in.", 500);
  }
}
