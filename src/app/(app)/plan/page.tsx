import { Database } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getAccounts, getCategories, getEntries, todayISO } from "@/lib/data";
import { monthLabel, shiftMonth } from "@/lib/format";
import { catchUpRecurring, dueDay, getBudgets, getRecurring } from "@/lib/plan";
import { spendingByCategory } from "@/lib/stats";
import { DataError, PageHeader } from "@/components/ui";
import { PlanPanel, type BudgetRow, type RecurringRow } from "./PlanPanel";

export default async function PlanPage() {
  const user = await requireUser();
  const header = (
    <PageHeader
      eyebrow="Ledger · Budgets & recurring"
      title="Plan the month ahead."
      intro="Set a monthly budget per category, and let regular bills and salary log themselves."
    />
  );

  let data;
  try {
    await catchUpRecurring(user);
    const accountsP = getAccounts(user);
    const [categories, accounts, entries, budgets, recurring] = await Promise.all([getCategories(), accountsP, getEntries(user, accountsP), getBudgets(user), getRecurring(user)]);
    data = { categories, accounts, budgets, recurring, entries };
  } catch (e) {
    return <>{header}<DataError message={(e as Error).message} /></>;
  }

  if (!data.budgets.ready || !data.recurring.ready) {
    return (
      <>
        {header}
        <section className="panel">
          <div className="empty-state">
            <div className="empty-icon"><Database size={21} /></div>
            <h3>One more database update needed</h3>
            <p>
              In Supabase → SQL Editor, run <code>supabase/migrations/002_budgets_recurring_login.sql</code> from your repo,
              and make sure Vercel&apos;s <code>SUPABASE_KEY</code> is the secret key.
            </p>
          </div>
        </section>
      </>
    );
  }

  const today = todayISO();
  const month = today.slice(0, 7);
  const spent = new Map(spendingByCategory(data.entries, month).map((c) => [c.category_id, c.total]));
  const budgetOf = new Map(data.budgets.budgets.map((b) => [b.category_id, b.amount]));
  const budgetRows: BudgetRow[] = data.categories
    .filter((c) => !c.is_income && (c.kind ?? "normal") === "normal")
    .map((c) => ({ id: c.id, name: c.name, color: c.color, budget: budgetOf.get(c.id) ?? 0, spent: spent.get(c.id) ?? 0 }));

  const catName = new Map(data.categories.map((c) => [c.id, c.name]));
  const accName = new Map(data.accounts.accounts.map((a) => [a.id, a.name]));
  const recurringRows: RecurringRow[] = data.recurring.items.map((r) => {
    const thisMonthDone = (r.last_run_month ?? "") >= month;
    const nextMonth = thisMonthDone ? shiftMonth(month, 1) : month;
    return {
      id: r.id,
      item: r.item,
      amount: r.amount,
      category: catName.get(r.category_id) ?? "—",
      account: r.account_id ? accName.get(r.account_id) ?? "Archived account" : null,
      day: r.day_of_month,
      active: r.active,
      next: `${nextMonth}-${String(dueDay(r, nextMonth)).padStart(2, "0")}`,
      note: r.note,
    };
  });

  return (
    <>
      {header}
      <PlanPanel
        user={user}
        monthName={monthLabel(month)}
        today={today}
        budgets={budgetRows}
        recurring={recurringRows}
        categories={data.categories}
        accounts={data.accounts}
      />
    </>
  );
}
