import Link from "next/link";
import { ArrowRight, Coins, PiggyBank, Plus, TrendingDown, Wallet } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getAccounts, getCategories, getEntries, todayISO } from "@/lib/data";
import { catchUpRecurring, getBudgets } from "@/lib/plan";
import { ACCOUNT_KIND_COLORS, categoryColor, formatCurrency, formatDate, monthLabel, shiftMonth } from "@/lib/format";
import { accountBalances, budgetTone, monthStats, monthlyTrend, pctDelta, pendingReimbursements, spendingByCategory } from "@/lib/stats";
import type { AccountsState, Category, Entry } from "@/lib/types";
import { DataError, EmptyState, MetricCard, PageHeader } from "@/components/ui";
import { TrendChart } from "@/components/charts";
import { ReimbursementPanel } from "@/components/ReimbursementPanel";

export default async function OverviewPage() {
  const user = await requireUser();
  const today = todayISO();
  const thisMonth = today.slice(0, 7);
  const prevMonth = shiftMonth(thisMonth, -1);

  const header = (
    <PageHeader
      eyebrow={`${formatDate(today)} · Overview`}
      title="Where the money stands."
      intro="Balance, this month's flow and where it went."
      actions={<Link className="primary-button" href="/add"><Plus size={17} /> New entry</Link>}
    />
  );

  let entries: Entry[];
  let accounts: AccountsState;
  let budgetOf = new Map<number, number>();
  let categoryInfo = new Map<number, { name: string; color: string }>();
  let categoryList: Category[] = [];
  try {
    await catchUpRecurring(user);
    const accountsP = getAccounts(user);
    const [acc, ent, budgets, categories] = await Promise.all([accountsP, getEntries(user, accountsP), getBudgets(user), getCategories()]);
    accounts = acc;
    entries = ent;
    budgetOf = new Map(budgets.budgets.map((b) => [b.category_id, b.amount]));
    categoryInfo = new Map(categories.map((c) => [c.id, { name: c.name, color: c.color }]));
    categoryList = categories;
  } catch (e) {
    return <>{header}<DataError message={(e as Error).message} /></>;
  }
  if (!entries.length) {
    return <>{header}<EmptyState title="No entries yet" body="Log your first expense or income and this page fills itself in." /></>;
  }

  const balance = entries.reduce((s, e) => s + e.amount, 0);
  const cur = monthStats(entries, thisMonth);
  const prev = monthStats(entries, prevMonth);
  const cats = spendingByCategory(entries, thisMonth);
  // Budgeted categories with nothing spent yet still show, so you can see what's left.
  const catRows = [
    ...cats,
    ...[...budgetOf.keys()]
      .filter((id) => !cats.some((c) => c.category_id === id) && categoryInfo.has(id))
      .map((id) => ({ name: categoryInfo.get(id)!.name, category_id: id, total: 0, pct: 0, color: categoryInfo.get(id)!.color })),
  ];
  const top = cats[0];
  const trend = monthlyTrend(entries).slice(-6);
  // Transfers have their own list on the Accounts page.
  const recent = entries.filter((e) => e.kind !== "transfer").reverse().slice(0, 6);
  const savingRate = cur.income ? (cur.saved / cur.income) * 100 : null;
  const balances = accounts.accounts.length ? accountBalances(entries, accounts.accounts, thisMonth) : null;
  // Shown once you've flagged any expense as reimbursable (dinas).
  const reimb = entries.some((e) => e.reimbursable) ? pendingReimbursements(entries) : null;

  return (
    <>
      {header}

      <section className="balance-hero">
        <div>
          <div className="section-kicker">Current balance</div>
          <div className="balance-value">{formatCurrency(balance, user)}</div>
          <p>Across {entries.length.toLocaleString("en")} entries since {formatDate(entries[0].entry_date)}.</p>
        </div>
        <div className="hero-stat">
          <span>Biggest category · {monthLabel(thisMonth)}</span>
          <strong>{top ? top.name : "—"}</strong>
          <small>{top ? `${formatCurrency(top.total, user)} · ${top.pct}% of spending` : "No spending yet this month"}</small>
        </div>
      </section>

      <section className="metric-strip">
        <MetricCard tone="green" icon={<Wallet size={16} />} label="Income this month" value={formatCurrency(cur.income, user)} delta={pctDelta(cur.income, prev.income)} detail="vs last month" />
        <MetricCard tone="maroon" icon={<TrendingDown size={16} />} label="Spent this month" value={formatCurrency(cur.spent, user)} delta={pctDelta(cur.spent, prev.spent)} inverse detail="vs last month" />
        {accounts.ready && (
          <MetricCard tone="amber" icon={<Coins size={16} />} label="Cashback & points earned" value={formatCurrency(cur.cashback, user)} delta={pctDelta(cur.cashback, prev.cashback)} detail="vs last month" />
        )}
        <MetricCard
          tone="sage"
          icon={<PiggyBank size={16} />}
          label="Saved this month"
          value={formatCurrency(cur.saved, user)}
          delta={pctDelta(cur.saved, prev.saved)}
          detail={savingRate !== null ? `vs last month · ${savingRate.toFixed(0)}% of income kept` : "vs last month"}
        />
      </section>

      <div className="workspace-grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="section-kicker">{trend.length === 1 ? "This month" : `Last ${trend.length} months`}</div>
              <h2>Income vs spent</h2>
            </div>
            <Link className="secondary-button" href="/analytics">Full analytics <ArrowRight size={14} /></Link>
          </div>
          <TrendChart data={trend} user={user} variant="bar" height={260} />
        </section>

        <div className="stack">
          {balances && (
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <div className="section-kicker">Balances</div>
                  <h2>Accounts</h2>
                </div>
                <Link className="secondary-button" href="/accounts">Manage <ArrowRight size={14} /></Link>
              </div>
              <ul className="mini-accounts">
                {balances.rows.map((r) => (
                  <li key={r.account!.id}>
                    <span className="account-icon" style={{ background: ACCOUNT_KIND_COLORS[r.account!.kind] }} />
                    <b>{r.account!.name}</b>
                    <span className="amount" style={r.balance < 0 ? { color: "var(--maroon)" } : undefined}>{formatCurrency(r.balance, user)}</span>
                  </li>
                ))}
                {Math.abs(balances.unassigned.balance) > 0.004 && (
                  <li>
                    <span className="account-icon" style={{ background: "#d9d5cc" }} />
                    <b className="muted">Unassigned</b>
                    <span className="amount muted">{formatCurrency(balances.unassigned.balance, user)}</span>
                  </li>
                )}
              </ul>
            </section>
          )}
          {reimb && accounts.ready && (
            <ReimbursementPanel user={user} items={reimb.items} total={reimb.total} accounts={accounts.accounts} categories={categoryList} today={today} />
          )}
          <section className="panel">
            <div className="panel-heading">
              <div>
                <div className="section-kicker">{monthLabel(thisMonth)}</div>
                <h2>Spending by category</h2>
              </div>
            </div>
            {catRows.length ? (
              <ul className="cat-list">
                {catRows.map((c) => {
                  const budget = budgetOf.get(c.category_id) ?? 0;
                  const tone = budgetTone(c.total, budget);
                  const used = budget ? (c.total / budget) * 100 : 0;
                  return (
                    <li key={c.name} className="cat-row">
                      <span className="cat-dot" style={{ background: categoryColor(c.name, c.color) }} />
                      <span className="cat-name">{c.name}</span>
                      <span className="cat-amount">
                        {formatCurrency(c.total, user)}
                        {budget ? (
                          <small className={`budget-note ${tone}`}>
                            {c.total > budget ? `${formatCurrency(c.total - budget, user)} over` : `${Math.round(used)}% of ${formatCurrency(budget, user)}`}
                          </small>
                        ) : (
                          <small>{c.pct}%</small>
                        )}
                      </span>
                      {budget ? (
                        <span className={`cat-bar budget-bar ${tone}`}><span style={{ width: `${Math.min(100, used)}%` }} /></span>
                      ) : (
                        <span className="cat-bar"><span style={{ width: `${c.pct}%`, background: categoryColor(c.name, c.color) }} /></span>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="panel-body muted" style={{ fontSize: 12 }}>No spending logged this month yet.</p>
            )}
          </section>
        </div>
      </div>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <div className="section-kicker">Latest activity</div>
            <h2>Recent entries</h2>
          </div>
          <Link className="secondary-button" href="/analytics">All entries <ArrowRight size={14} /></Link>
        </div>
        <div className="recent-list">
          {recent.map((e) => (
            <div key={e.id} className="recent-row">
              <span className="recent-icon" style={{ background: categoryColor(e.category_name, e.category_color) }}>
                {(e.category_name ?? "?").slice(0, 1)}
              </span>
              <span className="recent-copy">
                <b>{e.item}</b>
                <small>
                  {e.category_name} · {formatDate(e.entry_date)}
                  {e.account_name ? ` · ${e.account_name}` : ""}
                  {e.payment_method ? ` · ${e.payment_method}` : ""}
                </small>
              </span>
              <span className={`amount ${e.amount > 0 ? "pos" : "neg"}`}>
                {e.amount > 0 ? "+" : "−"}
                {formatCurrency(Math.abs(e.amount), user)}
              </span>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
