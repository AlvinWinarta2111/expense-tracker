import { requireUser } from "@/lib/auth";
import { formContext } from "@/lib/context";
import { getAccounts, getCategories, getEntries, todayISO } from "@/lib/data";
import { splitBills } from "@/lib/activity";
import { getBudgets } from "@/lib/plan";
import { parseQuick } from "@/lib/quickadd";
import { spendingByCategory } from "@/lib/stats";
import { DataError, PageHeader } from "@/components/ui";
import type { Draft } from "@/components/EntryForm";
import { AddEntryPanel } from "./AddEntryPanel";

// /add?q=maksi 35k gopay fills the form in from text (also handy for a phone shortcut); /add?again=123 repeats an entry.
type Query = { q?: string; again?: string; category?: string; account?: string };

export default async function AddPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await requireUser();
  const params = await searchParams;
  const header = <PageHeader eyebrow="New entry" title="What did you spend?" />;

  try {
    const today = todayISO();
    const accountsP = getAccounts(user);
    const [categories, accounts, entries, budgets] = await Promise.all([getCategories(), accountsP, getEntries(user, accountsP), getBudgets(user)]);
    const context = formContext(entries, accounts.accounts);
    // Balance per account, so the form can suggest a top-up when the paying account is short.
    const balances: Record<number, number> = {};
    for (const e of entries) if (e.account_id !== null) balances[e.account_id] = (balances[e.account_id] ?? 0) + e.amount;
    // This month's budget and spending per category, for the "over budget" warning on the form.
    const spent = new Map(spendingByCategory(entries, today.slice(0, 7)).map((c) => [c.category_id, c.total]));
    const budgetInfo = Object.fromEntries(budgets.budgets.map((b) => [b.category_id, { budget: b.amount, spent: spent.get(b.category_id) ?? 0 }]));

    let draft: Draft | undefined;
    const again = params.again ? entries.find((e) => e.id === Number(params.again)) : undefined;
    if (again && again.kind === "normal" && !again.counterparty) {
      const shares = splitBills(entries).shares.get(again.id) ?? [];
      draft = {
        item: again.item,
        amount: Math.abs(again.amount) + shares.reduce((s, x) => s + x.amount, 0),
        direction: again.amount > 0 ? "Income" : "Expense",
        category_id: again.category_id,
        account_id: accounts.accounts.some((a) => a.id === again.account_id) ? again.account_id : undefined, // not an archived one
        note: again.note ?? "",
        reimbursable: again.reimbursable,
        split: shares.length > 0,
        friends: shares.map((s) => s.name),
        payment: again.payment_method === "Card" ? "Card" : "Cash",
      };
    } else if (params.q) {
      const d = parseQuick(params.q, { today, accounts: accounts.accounts, categories, memory: context.memory, people: context.people, defaultAccountId: context.defaultAccountId, wholeNumbersAreAmounts: user === "jpy", payWords: user === "jpy" });
      const cat = categories.find((c) => c.id === Number(params.category ?? d?.category_id));
      const account = accounts.accounts.find((a) => a.id === Number(params.account) && a.kind !== "receivable");
      if (d) draft = { ...d, category_id: cat?.id ?? d.category_id, account_id: account?.id ?? d.account_id, direction: d.moneyIn || cat?.is_income ? "Income" : "Expense" };
    }

    return (
      <>
        {header}
        <AddEntryPanel user={user} categories={categories} accounts={accounts} today={today} budgetInfo={budgetInfo} balances={balances} context={context} draft={draft} />
      </>
    );
  } catch (e) {
    return <>{header}<DataError message={(e as Error).message} /></>;
  }
}
