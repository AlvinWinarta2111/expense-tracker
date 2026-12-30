import Link from "next/link";
import { Download, Plus } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { balanceAfter, filterEntries, toActivity, type EntryFilter } from "@/lib/activity";
import { formContext } from "@/lib/context";
import { getAccounts, getCategories, getEntries, todayISO } from "@/lib/data";
import { formatCurrency } from "@/lib/format";
import { defaultMonth } from "@/lib/stats";
import { catchUpRecurring } from "@/lib/plan";
import { DataError, EmptyState, PageHeader } from "@/components/ui";
import { EntryList } from "@/components/EntryList";
import { Filters } from "./Filters";

type Query = { q?: string; month?: string; category?: string; account?: string; type?: string };
const TYPES = ["expense", "income", "transfer", "cashback"] as const;
const MAX_DAYS = 120; // keeps the page light; search or pick a month to go further back

export default async function EntriesPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await requireUser();
  const params = await searchParams;
  const header = (
    <PageHeader
      eyebrow="Entries"
      title="Everything you logged."
      intro="Tap an entry to edit, repeat or delete it. Search looks through every month."
      actions={
        <>
          <a className="secondary-button" href="/api/export?format=csv" download><Download size={15} /> Spreadsheet</a>
          <a className="ghost-button" href="/api/export?format=json" download>Full backup</a>
          <Link className="primary-button desktop-only" href="/add"><Plus size={17} /> New entry</Link>
        </>
      }
    />
  );

  let data;
  try {
    await catchUpRecurring(user);
    const accountsP = getAccounts(user);
    const [accounts, entries, categories, allCategories] = await Promise.all([accountsP, getEntries(user, accountsP), getCategories(), getCategories(true)]);
    data = { accounts, entries, categories, allCategories };
  } catch (e) {
    return <>{header}<DataError message={(e as Error).message} /></>;
  }
  const { accounts, entries, categories } = data;
  if (!entries.length) return <>{header}<EmptyState title="No entries yet" body="Log your first expense or income and it shows up here." /></>;

  const today = todayISO();
  const months = [...new Set(entries.map((e) => e.entry_date.slice(0, 7)))].sort().reverse();
  const q = params.q?.trim() ?? "";
  const filtering = Boolean(q || params.category || params.account || params.type);
  // Without a search you see one month; a search goes through all of them unless you pick one.
  const month = params.month && (params.month === "all" || months.includes(params.month)) ? params.month : filtering ? "all" : defaultMonth(months, todayISO()) ?? months[0];
  const filter: EntryFilter = {
    q,
    month: month === "all" ? undefined : month,
    category: Number(params.category) || undefined,
    account: Number(params.account) || undefined,
    type: TYPES.find((t) => t === params.type),
  };
  const matches = filterEntries(entries, filter);
  const receivableIds = accounts.accounts.filter((a) => a.kind === "receivable").map((a) => a.id);
  const days = toActivity(matches, receivableIds, entries);
  const count = days.reduce((s, d) => s + d.rows.length, 0);
  const spent = days.reduce((s, d) => s + d.spent, 0);
  const cameIn = matches.filter((e) => e.kind === "normal" && e.amount > 0).reduce((s, e) => s + e.amount, 0);
  const shown = days.slice(0, MAX_DAYS);
  // Everything on one account: show the balance after each line, to go through next to your bank app.
  const after = filter.account && !q && !filter.category && !filter.type ? balanceAfter(entries, filter.account) : undefined;

  return (
    <>
      {header}
      <section className="panel entries-panel">
        <Filters
          months={months}
          value={{ q, month, category: params.category ?? "", account: params.account ?? "", type: filter.type ?? "" }}
          categories={categories.map((c) => ({ id: c.id, name: c.name }))}
          accounts={accounts.accounts.filter((a) => a.kind !== "receivable").map((a) => ({ id: a.id, name: a.name }))}
        />
        <div className="entries-summary">
          <span>{count} entr{count === 1 ? "y" : "ies"}</span>
          <span>{formatCurrency(spent, user)} out{cameIn > 0 ? ` · ${formatCurrency(cameIn, user)} in` : ""}</span>
        </div>
        {shown.length ? (
          <EntryList user={user} days={shown} today={today} categories={categories} accounts={accounts} people={formContext(entries, accounts.accounts).people} after={after} />
        ) : (
          <p className="panel-body muted" style={{ fontSize: 13 }}>Nothing matches.</p>
        )}
        {days.length > shown.length && <p className="panel-body muted" style={{ fontSize: 12 }}>Showing the latest {MAX_DAYS} days with entries. Pick a month to see older ones.</p>}
      </section>
    </>
  );
}
