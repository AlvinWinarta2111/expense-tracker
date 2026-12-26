// Download everything you logged: /api/export?format=csv (Excel, Google Sheets) or format=json (complete backup).
// Only your own ledger, and only while you're logged in.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getAccounts, getCategories, getEntries, supabase, todayISO } from "@/lib/data";
import { toCsv } from "@/lib/export";
import { getBudgets, getRecurring } from "@/lib/plan";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", req.url));
  const json = new URL(req.url).searchParams.get("format") === "json";
  try {
    const accountsP = getAccounts(user);
    const [accounts, entries] = await Promise.all([accountsP, getEntries(user, accountsP)]);
    let body: string;
    if (json) {
      // Archived accounts too: older entries still point to them.
      const own = (table: string) => supabase().from(table).select("*").eq("user_id", user);
      const [categories, budgets, recurring, all, checks, names] = await Promise.all([getCategories(true), getBudgets(user), getRecurring(user), own("accounts").order("id"), own("balance_checks").order("id"), own("bank_names").order("name")]);
      body = JSON.stringify({ app: "EMS", user, exported_at: new Date().toISOString(), categories, accounts: all.data ?? accounts.accounts, budgets: budgets.budgets, recurring: recurring.items, balance_checks: checks.data ?? [], bank_names: names.data ?? [], entries }, null, 1);
    } else {
      body = toCsv(entries);
    }
    return new NextResponse(body, {
      headers: {
        "content-type": json ? "application/json; charset=utf-8" : "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="ems-${user}-${todayISO()}.${json ? "json" : "csv"}"`,
        "cache-control": "no-store",
      },
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
