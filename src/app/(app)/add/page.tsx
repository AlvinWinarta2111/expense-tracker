import { requireUser } from "@/lib/auth";
import { getAccounts, getCategories, getEntries, todayISO } from "@/lib/data";
import { formatCurrency } from "@/lib/format";
import { DataError, PageHeader } from "@/components/ui";
import { AddEntryPanel } from "./AddEntryPanel";

export default async function AddPage() {
  const user = await requireUser();
  const header = <PageHeader eyebrow="Ledger · New entry" title="Log an expense or income." intro="Log bills at full price. Cashback and points go into their own wallet so nothing gets lost." />;

  try {
    const accountsP = getAccounts(user);
    const [categories, accounts, entries] = await Promise.all([getCategories(), accountsP, getEntries(user, accountsP)]);
    const balance = entries.reduce((s, e) => s + e.amount, 0);
    return (
      <>
        {header}
        <AddEntryPanel user={user} categories={categories} accounts={accounts} today={todayISO()} balanceLabel={formatCurrency(balance, user)} />
      </>
    );
  } catch (e) {
    return <>{header}<DataError message={(e as Error).message} /></>;
  }
}
