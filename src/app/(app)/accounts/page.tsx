import { Database } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getAccounts, getCategories, getEntries, todayISO } from "@/lib/data";
import { catchUpRecurring } from "@/lib/plan";
import { formatCurrency, monthLabel } from "@/lib/format";
import { accountBalances, monthStats } from "@/lib/stats";
import { owedByPerson } from "@/lib/split";
import { DataError, PageHeader } from "@/components/ui";
import { AccountsPanel } from "./AccountsPanel";

export default async function AccountsPage() {
  const user = await requireUser();
  const header = (
    <PageHeader
      eyebrow="Ledger · Accounts"
      title="Where the money sits."
      intro="Bank accounts, e-wallets, cash and points wallets. Transfers between them don't count as spending."
    />
  );

  let data;
  try {
    await catchUpRecurring(user);
    const accountsP = getAccounts(user);
    const [accounts, entries, categories] = await Promise.all([accountsP, getEntries(user, accountsP), getCategories()]);
    data = { accounts, entries, feeCategories: categories.filter((c) => !c.is_income), spendCategories: categories.filter((c) => !c.is_income && (c.kind ?? "normal") === "normal") };
  } catch (e) {
    return <>{header}<DataError message={(e as Error).message} /></>;
  }

  if (!data.accounts.ready) {
    return (
      <>
        {header}
        <section className="panel">
          <div className="empty-state">
            <div className="empty-icon"><Database size={21} /></div>
            <h3>One-time database update needed</h3>
            <p>
              Open Supabase → SQL Editor, paste <code>supabase/migrations/001_accounts_cashback.sql</code> from this project and press Run.
              It only adds things, so the old Streamlit app keeps working.
            </p>
          </div>
        </section>
      </>
    );
  }

  const today = todayISO();
  const month = today.slice(0, 7);
  const { rows: allRows, unassigned } = accountBalances(data.entries, data.accounts.accounts, month);
  // "Owed to me" gets its own panel (per person, with Settle up) instead of an account card.
  const rows = allRows.filter((r) => r.account?.kind !== "receivable");
  const receivableIds = data.accounts.accounts.filter((a) => a.kind === "receivable").map((a) => a.id);
  const owedTotal = allRows.filter((r) => r.account?.kind === "receivable").reduce((s, r) => s + r.balance, 0);
  const people = owedByPerson(data.entries, receivableIds).filter((p) => Math.abs(p.balance) >= 0.005);
  const total = data.entries.reduce((s, e) => s + e.amount, 0);
  const pointsTotal = rows.filter((r) => r.account?.kind === "points").reduce((s, r) => s + r.balance, 0);
  const { cashback } = monthStats(data.entries, month);

  const transfers = data.entries
    .filter((e) => e.kind === "transfer" && e.amount > 0 && !e.counterparty)
    .slice(-8)
    .reverse()
    .map((e) => ({ id: e.id, item: e.item, date: e.entry_date, amount: e.amount, note: e.note }));

  return (
    <>
      {header}
      <section className="balance-hero">
        <div>
          <div className="section-kicker">Total across all accounts</div>
          <div className="balance-value">{formatCurrency(total, user)}</div>
          <p>
            {rows.length} account{rows.length === 1 ? "" : "s"}
            {Math.abs(unassigned.balance) > 0.004 ? ` · ${formatCurrency(unassigned.balance, user)} not yet assigned to an account` : ""}
            {Math.abs(owedTotal) > 0.004 ? ` · includes ${formatCurrency(owedTotal, user)} owed to you` : ""}
          </p>
        </div>
        <div className="hero-stat">
          <span>Points &amp; coins</span>
          <strong>{formatCurrency(pointsTotal, user)}</strong>
          <small>+{formatCurrency(cashback, user)} cashback in {monthLabel(month)}</small>
        </div>
      </section>

      <AccountsPanel
        user={user}
        rows={rows}
        unassigned={unassigned}
        today={today}
        monthName={monthLabel(month)}
        transfers={transfers}
        feeCategories={data.feeCategories}
        people={people}
        owedTotal={owedTotal}
        spendCategories={data.spendCategories}
      />
    </>
  );
}
