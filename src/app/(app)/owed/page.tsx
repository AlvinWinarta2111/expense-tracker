import { requireUser } from "@/lib/auth";
import { formContext } from "@/lib/context";
import { getAccounts, getCategories, getEntries, todayISO } from "@/lib/data";
import { formatCurrency } from "@/lib/format";
import { awaitingOffice, paybackHistory } from "@/lib/reimburse";
import { owedByPerson } from "@/lib/split";
import { DataError, EmptyState, PageHeader } from "@/components/ui";
import { OwedPanel } from "./OwedPanel";

export default async function OwedPage() {
  const user = await requireUser();
  let data;
  try {
    const accountsP = getAccounts(user);
    const [accounts, entries, categories] = await Promise.all([accountsP, getEntries(user, accountsP), getCategories()]);
    data = { accounts, entries, categories };
  } catch (e) {
    return <><PageHeader eyebrow="Owed to me" title="Money on its way back." /><DataError message={(e as Error).message} /></>;
  }
  const { accounts, entries, categories } = data;
  if (!accounts.ready || !accounts.accounts.length) {
    return <><PageHeader eyebrow="Owed to me" title="Money on its way back." /><EmptyState title="Add an account first" body="Split bills and dinas payouts need to know which account the money moves through. Add one on the Accounts page." /></>;
  }

  const receivableIds = accounts.accounts.filter((a) => a.kind === "receivable").map((a) => a.id);
  const office = awaitingOffice(entries);
  const people = owedByPerson(entries, receivableIds).filter((p) => Math.abs(p.balance) >= 0.005);
  const total = office.total + people.reduce((s, p) => s + p.balance, 0);
  const real = accounts.accounts.filter((a) => a.kind !== "receivable");

  return (
    <>
      <PageHeader eyebrow="Owed to me" title={Math.abs(total) < 0.005 ? "Nothing owed to you." : total > 0 ? `${formatCurrency(total, user)} on its way back.` : `You owe ${formatCurrency(-total, user)}.`} intro="Dinas expenses the office pays back, and friends' parts of bills you paid." />
      <OwedPanel
        user={user}
        today={todayISO()}
        office={office.items}
        officeTotal={office.total}
        people={people}
        history={paybackHistory(entries, receivableIds).slice(0, 12)}
        accounts={real.filter((a) => a.kind !== "points")}
        categories={categories.filter((c) => (c.kind ?? "normal") === "normal")}
        defaultAccountId={formContext(entries, accounts.accounts).receiveAccountId}
      />
    </>
  );
}
