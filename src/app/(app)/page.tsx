import Link from "next/link";
import { ArrowRight, Coins, Inbox, PiggyBank, Plus, TrendingDown, Wallet } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { toActivity } from "@/lib/activity";
import { checkedOn, getChecks } from "@/lib/checks";
import { formContext } from "@/lib/context";
import { getAccounts, getCategories, getEntries, todayISO } from "@/lib/data";
import { ACCOUNT_KIND_COLORS, categoryColor, formatCurrency, formatDate, monthLabel, shiftMonth } from "@/lib/format";
import { unchecked } from "@/lib/gap";
import { comparable, daysInMonth, leftToSpend, paceSeries, stillToCome, untilPayday } from "@/lib/month";
import { countInbox } from "@/lib/inbox";
import { catchUpRecurring, getBudgets, getRecurring } from "@/lib/plan";
import { awaitingOffice } from "@/lib/reimburse";
import { owedByPerson } from "@/lib/split";
import { accountBalances, budgetTone, monthStats, pctDelta, spendingByCategory } from "@/lib/stats";
import { DataError, EmptyState, MetricCard, PageHeader } from "@/components/ui";
import { PaceChart } from "@/components/charts";
import { EntryList } from "@/components/EntryList";
import { QuickAdd } from "@/components/QuickAdd";

export default async function OverviewPage() {
  const user = await requireUser();
  const today = todayISO();
  const month = today.slice(0, 7);
  const day = Number(today.slice(8, 10));
  const prevMonth = shiftMonth(month, -1);
  const money = (n: number) => formatCurrency(n, user);

  const header = (
    <PageHeader
      eyebrow={`${formatDate(today)} · Overview`}
      title="Where the money stands."
      actions={<Link className="primary-button desktop-only" href="/add"><Plus size={17} /> New entry</Link>}
    />
  );

  let data;
  try {
    await catchUpRecurring(user);
    const accountsP = getAccounts(user);
    const [accounts, entries, budgets, categories, recurring, checks, waiting] = await Promise.all([accountsP, getEntries(user, accountsP), getBudgets(user), getCategories(), getRecurring(user), getChecks(user), countInbox(user).catch(() => 0)]); // the inbox banner never stops the overview from loading
    data = { accounts, entries, budgets: budgets.budgets, categories, recurring: recurring.items, checks, waiting };
  } catch (e) {
    return <>{header}<DataError message={(e as Error).message} /></>;
  }
  const { accounts, entries, budgets, categories } = data;
  if (!entries.length) {
    return <>{header}<EmptyState title="No entries yet" body="Log your first expense or income and this page fills itself in." /></>;
  }

  const context = formContext(entries, accounts.accounts);
  const cur = monthStats(entries, month);
  const compare = comparable(entries, prevMonth);
  const prev = monthStats(entries, prevMonth, day); // same point last month, not the whole month
  const change = (now: number, before: number) => {
    const delta = compare ? pctDelta(now, before) : null;
    return delta === null ? {} : { delta, detail: `vs ${monthLabel(prevMonth).slice(0, 3)} by day ${day}` };
  };
  const come = stillToCome(data.recurring, today);
  // Only bills that come out of a budget: the rest was never part of what's left.
  const billsDue = stillToCome(data.recurring.filter((r) => budgets.some((b) => b.category_id === r.category_id)), today).bills;
  const left = leftToSpend(entries, budgets, today, billsDue);
  const dayMonth = (iso: string) => formatDate(iso).replace(/ \d{4}$/, "");
  const lastDay = dayMonth(`${month}-${String(daysInMonth(month)).padStart(2, "0")}`);
  const pay = untilPayday(entries, accounts.accounts, data.recurring, today);
  const about = (n: number) => money(n >= 10_000 ? Math.floor(n / 1000) * 1000 : n);

  // Money by where it sits
  const balances = accounts.accounts.length ? accountBalances(entries, accounts.accounts, month) : null;
  const sorted = [...(balances?.rows ?? [])].sort((a, b) => b.balance - a.balance);
  const ofKind = (kinds: string[]) => sorted.filter((r) => kinds.includes(r.account!.kind));
  const total = (rows: { balance: number }[]) => rows.reduce((s, r) => s + r.balance, 0);
  const groups = [
    { name: ofKind(["savings"]).length ? "Ready to spend" : "Banks, e-wallets and cash", rows: ofKind(["bank", "ewallet", "cash", "credit"]) },
    { name: "Savings", rows: ofKind(["savings"]) },
    { name: "Points", rows: ofKind(["points"]) },
  ].filter((g) => g.rows.length);
  const unassigned = balances?.unassigned.balance ?? 0;
  const empty = sorted.filter((r) => r.account!.kind !== "receivable" && Math.abs(r.balance) < 0.005).length;
  const own = sorted.filter((r) => r.account!.kind !== "receivable").map((r) => r.account!.id);
  const old = unchecked(own, checkedOn(entries, data.checks), today).length;

  // Money on its way back
  const office = awaitingOffice(entries);
  const receivableIds = accounts.accounts.filter((a) => a.kind === "receivable").map((a) => a.id);
  const friends = owedByPerson(entries, receivableIds).filter((p) => p.balance >= 0.005);

  // Budgeted categories with nothing spent yet still show, so you can see what's left.
  const budgetOf = new Map(budgets.map((b) => [b.category_id, b.amount]));
  const cats = spendingByCategory(entries, month);
  const catRows = [
    ...cats,
    ...categories.filter((c) => budgetOf.has(c.id) && !cats.some((x) => x.category_id === c.id)).map((c) => ({ name: c.name, category_id: c.id, total: 0, pct: 0, color: c.color })),
  ];
  const officeIn = new Map<number, number>();
  for (const e of office.items) if (e.month === month) officeIn.set(e.category_id, (officeIn.get(e.category_id) ?? 0) - e.amount);

  // The last few days, whole days only
  const activity = toActivity(entries, receivableIds);
  const recent: typeof activity = [];
  for (const d of activity) if (recent.reduce((s, x) => s + x.rows.length, 0) < 4) recent.push(d);

  // Budgets say what you planned. This says what's really there, in the account you pay most things from.
  const payday = pay && (
    <p>
      {pay.account} has {money(pay.balance)} until payday ({dayMonth(pay.date)}): <b>{about(pay.perDay)} a day</b>.
      {pay.usual !== null && (pay.dry ? <> At your usual {about(pay.usual)} it&apos;s empty around <b>{dayMonth(pay.dry)}</b>.</> : <> Your usual is {about(pay.usual)}.</>)}
    </p>
  );

  const nextIncome = come.items.filter((i) => i.amount > 0);
  const incomeNote = nextIncome.length === 1 ? `${nextIncome[0].item}, ${dayMonth(nextIncome[0].date)}` : "recurring income";
  // Payday can be the last day of the month, so "saved" would look alarming for weeks. Count what's due, and say so.
  const savedWithDue = cur.saved + come.income - come.bills;

  return (
    <>
      {header}

      <section className="balance-hero">
        {left ? (
          <div className="hero-main">
            <div className="section-kicker">{left.left >= 0 ? "Left to spend" : "Over budget"} · {monthLabel(month)}</div>
            <div className="balance-value">{money(Math.abs(left.left))}</div>
            <div className={`hero-bar ${left.left < 0 ? "over" : ""}`} role="img" aria-label={`${Math.round((left.spent / left.budget) * 100)}% of the budget used, ${Math.round(left.elapsed * 100)}% of the month gone`}>
              <span style={{ width: `${Math.min(100, Math.max(0, (left.spent / left.budget) * 100))}%` }} />
              <i style={{ left: `${left.elapsed * 100}%` }} title="Today" />
            </div>
            <p>
              {money(left.spent)} of {money(left.budget)} used, {left.daysLeft === 1 ? "last day" : `${left.daysLeft} days to go`}.
              {left.perDay !== null && <> That leaves <b>{money(left.perDay)} a day</b> until {lastDay}{billsDue > 0 ? `, after ${money(billsDue)} of bills still to come` : ""}.</>}
            </p>
            {left.awaiting > 0 && (
              <p>
                The office still owes you {money(left.awaiting)}. Once it pays, you&apos;re {left.leftAfter >= 0 ? <><b>{money(left.leftAfter)} under</b> budget</> : <><b>{money(-left.leftAfter)} over</b></>}
                {left.perDay === null && left.perDayAfter !== null ? `, or ${money(left.perDayAfter)} a day` : ""}.
              </p>
            )}
            {payday}
          </div>
        ) : (
          <div className="hero-main">
            <div className="section-kicker">Current balance</div>
            <div className="balance-value">{money(entries.reduce((s, e) => s + e.amount, 0))}</div>
            <p>Across {entries.length.toLocaleString("en")} entries since {formatDate(entries[0].entry_date)}. <Link href="/plan">Set budgets</Link> to see what&apos;s left to spend each month.</p>
            {payday}
          </div>
        )}
        {groups.length > 0 && (
          <dl className="hero-side">
            {groups.map((g) => (
              <div key={g.name}><dt>{g.name}</dt><dd>{money(total(g.rows) + (g === groups[0] ? unassigned : 0))}</dd></div>
            ))}
          </dl>
        )}
      </section>

      {data.waiting > 0 && (
        <Link href="/inbox" className="inbox-nudge">
          <Inbox size={17} /> <span><b>{data.waiting} from your bank and phone</b> to add or cross out</span> <ArrowRight size={15} />
        </Link>
      )}

      <QuickAdd user={user} categories={categories} accounts={accounts} today={today} context={context} />

      <div className="workspace-grid home-grid">
        <div className="stack">
          <section className="panel o-pace">
            <div className="panel-heading">
              <div>
                <div className="section-kicker">{monthLabel(month)}</div>
                <h2>Spending pace</h2>
              </div>
              <Link className="secondary-button" href="/analytics">Analytics <ArrowRight size={14} /></Link>
            </div>
            <PaceChart data={paceSeries(entries, left?.budget ?? 0, month, today)} user={user} month={month} compare={compare} />
          </section>

          <section className="metric-strip o-metrics">
            <MetricCard
              tone="green"
              icon={<Wallet size={16} />}
              label="Income"
              value={money(cur.income)}
              {...(come.income ? { detail: `+ ${money(come.income)} to come (${incomeNote})` } : change(cur.income, prev.income))}
            />
            <MetricCard tone="maroon" icon={<TrendingDown size={16} />} label="Spent" value={money(cur.spent)} inverse {...change(cur.spent, prev.spent)} />
            {accounts.ready && <MetricCard tone="amber" icon={<Coins size={16} />} label="Cashback & points" value={money(cur.cashback)} {...change(cur.cashback, prev.cashback)} />}
            <MetricCard
              tone="sage"
              icon={<PiggyBank size={16} />}
              label={come.income ? "Saved, with income due" : come.bills ? "Saved, after bills due" : "Saved"}
              value={money(savedWithDue)}
              detail={come.income || come.bills ? `${money(cur.saved)} without it` : cur.income ? `${Math.round((cur.saved / cur.income) * 100)}% of income kept` : undefined}
            />
          </section>

          <section className="panel o-recent">
            <div className="panel-heading">
              <div>
                <div className="section-kicker">Latest</div>
                <h2>Recent entries</h2>
              </div>
              <Link className="secondary-button" href="/entries">All entries <ArrowRight size={14} /></Link>
            </div>
            <EntryList user={user} days={recent} today={today} categories={categories} accounts={accounts} people={context.people} />
          </section>
        </div>

        <div className="stack">
          {(office.total > 0 || friends.length > 0) && (
            <Link href="/owed" className="panel owed-card o-owed">
              <span className="section-kicker">On its way back to you</span>
              {office.total > 0 && <span><b>Office</b><span className="amount">{money(office.total)}</span></span>}
              {friends.slice(0, 4).map((p) => <span key={p.key}><b>{p.name}</b><span className="amount">{money(p.balance)}</span></span>)}
              {friends.length > 4 && <span className="muted">and {friends.length - 4} more</span>}
            </Link>
          )}

          <section className="panel o-cats">
            <div className="panel-heading">
              <div>
                <div className="section-kicker">{monthLabel(month)}</div>
                <h2>Spending by category</h2>
              </div>
              <Link className="secondary-button" href="/plan">Budgets</Link>
            </div>
            {catRows.length ? (
              <ul className="cat-list">
                {catRows.map((c) => {
                  const budget = budgetOf.get(c.category_id) ?? 0;
                  const tone = budgetTone(c.total, budget);
                  const used = budget ? Math.max(0, (c.total / budget) * 100) : 0;
                  const back = officeIn.get(c.category_id) ?? 0;
                  return (
                    <li key={c.name} className="cat-row">
                      <span className="cat-dot" style={{ background: categoryColor(c.name, c.color) }} />
                      <Link className="cat-name" href={`/entries?month=${month}&category=${c.category_id}`}>{c.name}</Link>
                      <span className="cat-amount">
                        {money(c.total)}
                        {budget ? (
                          <small className={`budget-note ${tone}`}>{c.total > budget ? `${money(c.total - budget)} over` : `${Math.round(used)}% of ${money(budget)}`}</small>
                        ) : (
                          <small>{c.pct}%</small>
                        )}
                      </span>
                      {budget ? (
                        <span className={`cat-bar budget-bar ${tone}`}><span style={{ width: `${Math.min(100, used)}%` }} /></span>
                      ) : (
                        <span className="cat-bar"><span style={{ width: `${c.pct}%`, background: categoryColor(c.name, c.color) }} /></span>
                      )}
                      {back > 0 && <small className="cat-foot">{money(back)} of this comes back from the office</small>}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="panel-body muted" style={{ fontSize: 13 }}>No spending logged this month yet.</p>
            )}
          </section>

          {balances && (
            <section className="panel o-accounts">
              <div className="panel-heading">
                <div>
                  <div className="section-kicker">Balances</div>
                  <h2>Accounts</h2>
                </div>
                <Link className="secondary-button" href="/accounts">Manage <ArrowRight size={14} /></Link>
              </div>
              <ul className="mini-accounts">
                {groups.flatMap((g) =>
                  g.rows
                    .filter((r) => Math.abs(r.balance) >= 0.005)
                    .map((r) => (
                      <li key={r.account!.id}>
                        <span className="account-icon" style={{ background: ACCOUNT_KIND_COLORS[r.account!.kind] }} />
                        <b>{r.account!.name}</b>
                        <span className="amount" style={r.balance < 0 ? { color: "var(--maroon)" } : undefined}>{money(r.balance)}</span>
                      </li>
                    )),
                )}
                {Math.abs(unassigned) > 0.004 && (
                  <li>
                    <span className="account-icon" style={{ background: "#d9d5cc" }} />
                    <b className="muted">Unassigned</b>
                    <span className="amount muted">{money(unassigned)}</span>
                  </li>
                )}
                {empty > 0 && <li className="muted">{empty} empty account{empty === 1 ? "" : "s"}</li>}
                {own.length > 0 && (
                  <li className="muted check-line">
                    {old ? <>{old === own.length ? "Not" : `${old} of ${own.length} not`} compared with your bank this week <Link href="/accounts?check=1">Check</Link></> : "All compared with your bank this week"}
                  </li>
                )}
              </ul>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
