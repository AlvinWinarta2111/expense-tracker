import { requireUser } from "@/lib/auth";
import { getAccounts, getCategories, getEntries, todayISO } from "@/lib/data";
import { formatCurrency } from "@/lib/format";
import { getBudgets } from "@/lib/plan";
import { spendingByCategory } from "@/lib/stats";
import { DataError, PageHeader } from "@/components/ui";
import { AddEntryPanel } from "./AddEntryPanel";

export default async function AddPage() {
  const user = await requireUser();
  const header = <PageHeader eyebrow="Ledger · New entry" title="Log an expense or income." intro="Log bills at full price. Cashback and points go into their own wallet so nothing gets lost." />;

  try {
    const accountsP = getAccounts(user);
    const [categories, accounts, entries, budgets] = await Promise.all([getCategories(), accountsP, getEntries(user, accountsP), getBudgets(user)]);
    const balance = entries.reduce((s, e) => s + e.amount, 0);
    // Balance per account, so the form can suggest a top-up when the paying account is short.
    const balances: Record<number, number> = {};
    for (const e of entries) if (e.account_id !== null) balances[e.account_id] = (balances[e.account_id] ?? 0) + e.amount;
    // This month's budget and spending per category, for the "over budget" warning on the form.
    const spent = new Map(spendingByCategory(entries, todayISO().slice(0, 7)).map((c) => [c.category_id, c.total]));
    // Names you've paid for before (latest first), for the "Paid for others" autocomplete.
    const people: string[] = [];
    const seen = new Set<string>();
    for (let i = entries.length - 1; i >= 0; i--) {
      const name = entries[i].counterparty?.trim();
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        people.push(name);
      }
    }
    const budgetInfo = Object.fromEntries(budgets.budgets.map((b) => [b.category_id, { budget: b.amount, spent: spent.get(b.category_id) ?? 0 }]));
    return (
      <>
        {header}
        <AddEntryPanel user={user} categories={categories} accounts={accounts} today={todayISO()} balanceLabel={formatCurrency(balance, user)} budgetInfo={budgetInfo} balances={balances} people={people} />
      </>
    );
  } catch (e) {
    return <>{header}<DataError message={(e as Error).message} /></>;
  }
}
