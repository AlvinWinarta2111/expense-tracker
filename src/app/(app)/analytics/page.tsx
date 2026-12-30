import Link from "next/link";
import { ArrowRight, Coins, PiggyBank, TrendingDown, Wallet } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getAccounts, getCategories, getEntries, todayISO } from "@/lib/data";
import { payoutLinks } from "@/lib/activity";
import { formContext } from "@/lib/context";
import { catchUpRecurring } from "@/lib/plan";
import { formatCurrency, monthLabel } from "@/lib/format";
import { allMonths, defaultMonth, monthStats, monthlyTrend, spendingByCategory } from "@/lib/stats";
import { DataError, EmptyState, MetricCard, PageHeader } from "@/components/ui";
import { CategoryChart, TrendChart } from "@/components/charts";
import { MonthPicker } from "./MonthPicker";
import { EntriesTable } from "./EntriesTable";

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const user = await requireUser();
  const { month: requested } = await searchParams;

  let data;
  try {
    await catchUpRecurring(user);
    const accountsP = getAccounts(user);
    const [accounts, entries, categories] = await Promise.all([accountsP, getEntries(user, accountsP), getCategories()]);
    data = { entries, categories, accounts };
  } catch (e) {
    return <><PageHeader eyebrow="Ledger · Analytics" title="Spending, month by month." /><DataError message={(e as Error).message} /></>;
  }
  const { entries, categories, accounts } = data;

  if (!entries.length) {
    return <><PageHeader eyebrow="Ledger · Analytics" title="Spending, month by month." /><EmptyState title="Nothing to analyse yet" body="Add a few entries and the charts appear here." /></>;
  }

  const months = allMonths(entries);
  const month = requested && months.includes(requested) ? requested : defaultMonth(months, todayISO()) ?? months[0];
  const stats = monthStats(entries, month);
  const cats = spendingByCategory(entries, month).filter((c) => c.total > 0); // a category that got more back than it spent has no bar
  const trend = monthlyTrend(entries);
  const monthEntries = entries.filter((e) => e.month === month);
  // Rows saved together with this month's, but counting in another one (an office payout covering two months).
  const links = new Set(monthEntries.map((e) => e.link_id).filter(Boolean));
  const elsewhere = entries.filter((e) => e.month !== month && links.has(e.link_id));

  return (
    <>
      <PageHeader
        eyebrow={`Ledger · Analytics · ${monthLabel(month)}`}
        title="Spending, month by month."
        intro="Pick a month to see where it went, then search, edit or tidy the entries."
        actions={<MonthPicker months={months} value={month} />}
      />

      <section className="metric-strip">
        <MetricCard tone="green" icon={<Wallet size={16} />} label="Income" value={formatCurrency(stats.income, user)} />
        <MetricCard tone="maroon" icon={<TrendingDown size={16} />} label="Spent" value={formatCurrency(stats.spent, user)} />
        {accounts.ready && <MetricCard tone="amber" icon={<Coins size={16} />} label="Cashback & points" value={formatCurrency(stats.cashback, user)} />}
        <MetricCard tone="sage" icon={<PiggyBank size={16} />} label="Saved" value={formatCurrency(stats.saved, user)} />
      </section>

      <div className="workspace-grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="section-kicker">{monthLabel(month)}</div>
              <h2>Spending by category</h2>
            </div>
            <span className="count-label">{cats.length} categories</span>
          </div>
          {cats.length ? <CategoryChart data={cats} user={user} /> : <p className="panel-body muted" style={{ fontSize: 12 }}>No spending in this month.</p>}
        </section>
        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="section-kicker">All months</div>
              <h2>Trend across months</h2>
            </div>
          </div>
          <TrendChart data={trend} user={user} variant="line" height={Math.max(220, cats.length * 44 - 20)} />
        </section>
      </div>

      <Link className="secondary-button phone-only" href={`/entries?month=${month}`}>See the entries of {monthLabel(month)} <ArrowRight size={14} /></Link>
      <EntriesTable key={month} user={user} month={month} entries={monthEntries} categories={categories} accounts={accounts} today={todayISO()} people={formContext(entries, accounts.accounts).people} payouts={[...payoutLinks(entries)]} elsewhere={elsewhere} />
    </>
  );
}
