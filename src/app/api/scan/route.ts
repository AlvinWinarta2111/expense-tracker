// Reads a photo of a bill, or a screenshot of the list of transactions in a bank or e-wallet app: POST the JPEG itself, get
// what's on it back. Only while you're logged in. The photo isn't kept.
// It has its own route so that the text reader (about 75 MB) is loaded here and nowhere else.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { parseBankList, type BankList } from "@/lib/banklist";
import { addsUp, parseBill, type Bill } from "@/lib/bill";
import { todayISO } from "@/lib/data";
import { toRows, type Box } from "@/lib/textlines";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // normally 2 or 3 seconds, a bit more after a quiet period

/** areas: where each line is in the photo (BillItem.rows and BankRow.lines point to these). list: the transactions, if there are any. */
export type ScanResult = { bill: Bill; areas: Box[]; list: BankList | null; isList: boolean };

const refuse = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(req: Request) {
  if (!(await getCurrentUser())) return refuse("Your login has ended. Log in again, then scan the bill.", 401);
  const photo = new Uint8Array(await req.arrayBuffer());
  if (photo[0] !== 0xff || photo[1] !== 0xd8) return refuse("That isn't a photo this can read.", 415);
  try {
    const { readText } = await import("@/lib/ocr");
    const { rows, areas } = toRows(await readText(photo));
    const today = todayISO();
    const [bill, list] = [parseBill(rows, today), parseBankList(rows, areas, today)];
    // A bill that adds up is a bill, even with a day on every line or a discount in green (green is money in, in a bank app).
    return NextResponse.json({ bill, areas, list: list.rows.length ? list : null, isList: list.likely && !addsUp(bill) } satisfies ScanResult, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("Reading a bill failed:", e);
    return refuse("The bill couldn't be read. Try again, or type it in.", 500);
  }
}
