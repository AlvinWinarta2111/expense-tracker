"use client";

import { useActionState, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, CalendarClock, Pause, Play, Plus, Save, Target, Trash2 } from "lucide-react";
import { createRecurringAction, deleteRecurringAction, saveBudgetsAction, toggleRecurringAction } from "@/app/actions";
import { AccountSelect } from "@/components/EntryForm";
import { ErrorLine, Shell, useDone } from "@/components/Modal";
import { attempt, refreshIfOnline, safely, submitWith } from "@/components/submit";
import { categoryColor, currencyFor, formatCurrency, formatDate } from "@/lib/format";
import { budgetTone } from "@/lib/stats";
import type { AccountsState, Category } from "@/lib/types";

export type BudgetRow = { id: number; name: string; color: string; budget: number; spent: number };
export type RecurringRow = {
  id: number;
  item: string;
  amount: number;
  category: string;
  account: string | null;
  toAccount: string | null;
  isTransfer: boolean;
  day: number;
  hour: number;
  active: boolean;
  next: string;
  note: string;
};
export type PlanSummary = { income: number; transfers: number; budgets: number };

const timeLabel = (h: number) => (h ? ` from ${String(h).padStart(2, "0")}:00` : "");

type Props = {
  user: string;
  monthName: string;
  today: string;
  budgets: BudgetRow[];
  recurring: RecurringRow[];
  plan: PlanSummary;
  categories: Category[];
  accounts: AccountsState;
};

export function PlanPanel({ user, monthName, today, budgets, recurring, plan, categories, accounts }: Props) {
  const router = useRouter();
  const [toast, setToast] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, start] = useTransition();

  function flash(msg?: string) {
    refreshIfOnline(router);
    if (!msg) return;
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  }

  const unallocated = plan.income - plan.transfers - plan.budgets;
  return (
    <>
      {plan.income > 0 && (
        <section className="metric-strip">
          <div className="metric-card green"><div className="metric-body"><span className="metric-label">Monthly income (recurring)</span><strong>{formatCurrency(plan.income, user)}</strong></div></div>
          <div className="metric-card sage"><div className="metric-body"><span className="metric-label">Auto savings / transfers</span><strong>{formatCurrency(plan.transfers, user)}</strong><small>{plan.income ? `${Math.round((plan.transfers / plan.income) * 100)}% of income` : ""}</small></div></div>
          <div className="metric-card maroon"><div className="metric-body"><span className="metric-label">Budgets total</span><strong>{formatCurrency(plan.budgets, user)}</strong></div></div>
          <div className={`metric-card ${unallocated < 0 ? "maroon" : "amber"}`}>
            <div className="metric-body">
              <span className="metric-label">{unallocated < 0 ? "Over-planned by" : "Unallocated buffer"}</span>
              <strong>{formatCurrency(Math.abs(unallocated), user)}</strong>
              <small>{unallocated < 0 ? "budgets + savings exceed income" : "for surprises; move what's left to savings at month end"}</small>
            </div>
          </div>
        </section>
      )}
      <BudgetsPanel user={user} monthName={monthName} rows={budgets} onSaved={flash} />

      <section className="panel">
        <div className="panel-heading">
          <div>
            <div className="section-kicker">Logged automatically each month</div>
            <h2>Recurring entries</h2>
          </div>
          <button className="primary-button" onClick={() => setAdding(true)}><Plus size={16} /> Add recurring</button>
        </div>
        {recurring.length ? (
          <div className="recent-list">
            {recurring.map((r) => (
              <div key={r.id} className={`recent-row rec-row ${r.active ? "" : "paused"}`}>
                <span className="recent-icon" style={{ background: r.isTransfer ? "#8A8A84" : r.amount > 0 ? "var(--green)" : "var(--maroon)" }}>
                  {r.isTransfer ? <ArrowLeftRight size={14} /> : <CalendarClock size={14} />}
                </span>
                <span className="recent-copy">
                  <b>{r.item}</b>
                  <small>
                    {r.isTransfer ? `Transfer · ${r.account} → ${r.toAccount}` : `${r.category}${r.account ? ` · ${r.account}` : ""}`}
                    {` · day ${r.day}${r.day >= 29 ? " (or last day)" : ""}${timeLabel(r.hour)}`}
                    {r.active ? ` · next ${formatDate(r.next)}` : " · paused"}
                  </small>
                </span>
                <span className={`amount ${r.isTransfer ? "" : r.amount > 0 ? "pos" : "neg"}`}>
                  {r.isTransfer ? "" : r.amount > 0 ? "+" : "−"}
                  {formatCurrency(Math.abs(r.amount), user)}
                </span>
                <button
                  className="icon-button"
                  title={r.active ? "Pause" : "Resume"}
                  disabled={busy}
                  onClick={() => start(async () => { const res = await attempt(() => toggleRecurringAction(r.id, !r.active)); flash(res.message ?? res.error); })}
                >
                  {r.active ? <Pause size={15} /> : <Play size={15} />}
                </button>
                <button
                  className="icon-button"
                  title="Delete (entries already added stay)"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(`Stop and delete "${r.item}"? Entries it already added are kept.`)) start(async () => { const res = await attempt(() => deleteRecurringAction(r.id)); flash(res.message ?? res.error); });
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="panel-body muted" style={{ fontSize: 12, margin: 0 }}>
            Nothing yet. Add things that repeat every month (kos rent, internet, subscriptions, salary) and they&apos;ll be logged on their day automatically.
          </p>
        )}
      </section>

      {adding && <RecurringModal user={user} today={today} categories={categories} accounts={accounts} onClose={() => setAdding(false)} onDone={(m) => { setAdding(false); flash(m); }} />}
      {toast && <div className="toast">{toast}</div>}
    </>
  );
}

function BudgetsPanel({ user, monthName, rows, onSaved }: { user: string; monthName: string; rows: BudgetRow[]; onSaved: (m?: string) => void }) {
  const [state, action, pending] = useActionState(safely(saveBudgetsAction), null);
  useDone(state, onSaved);
  const symbol = currencyFor(user).symbol;
  const [values, setValues] = useState<Record<number, string>>(() => Object.fromEntries(rows.map((r) => [r.id, r.budget ? String(r.budget) : ""])));
  const totals = useMemo(() => {
    const budget = rows.reduce((s, r) => s + (Number(values[r.id]) || 0), 0);
    const spent = rows.filter((r) => Number(values[r.id]) > 0).reduce((s, r) => s + r.spent, 0);
    return { budget, spent };
  }, [rows, values]);

  return (
    <section className="panel" style={{ marginBottom: 19 }}>
      <div className="panel-heading">
        <div>
          <div className="section-kicker">{monthName} · same amount every month</div>
          <h2>Monthly budgets</h2>
        </div>
        {totals.budget > 0 && (
          <span className="count-label">
            {formatCurrency(totals.spent, user)} of {formatCurrency(totals.budget, user)} used in budgeted categories
          </span>
        )}
      </div>
      <form onSubmit={submitWith(action)}>
        <div className="budget-list">
          {rows.map((r) => {
            const b = Number(values[r.id]) || 0;
            const tone = budgetTone(r.spent, b);
            const pct = b ? Math.min(100, (r.spent / b) * 100) : 0;
            return (
              <div key={r.id} className="budget-row">
                <span className="cat-dot" style={{ background: categoryColor(r.name, r.color) }} />
                <span className="budget-name">
                  <b>{r.name}</b>
                  <small>
                    Spent {formatCurrency(r.spent, user)}
                    {b ? (r.spent <= b ? ` · ${formatCurrency(b - r.spent, user)} left` : ` · ${formatCurrency(r.spent - b, user)} over`) : " · no budget"}
                  </small>
                </span>
                <span className="amount-input budget-input">
                  <em>{symbol}</em>
                  <input
                    name={`budget_${r.id}`}
                    type="number"
                    min={0}
                    step="any"
                    placeholder="No budget"
                    value={values[r.id] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [r.id]: e.target.value }))}
                  />
                </span>
                <span className={`budget-bar ${tone}`}><span style={{ width: `${pct}%` }} /></span>
              </div>
            );
          })}
        </div>
        <ErrorLine state={state} />
        <div className="table-actions">
          <span className="count-label"><Target size={12} style={{ verticalAlign: -2 }} /> Leave empty for no budget. Overview turns amber at 80% and red when over.</span>
          <span className="spacer" />
          <button className="primary-button" disabled={pending} type="submit"><Save size={15} /> {pending ? "Saving…" : "Save budgets"}</button>
        </div>
      </form>
    </section>
  );
}

function RecurringModal({
  user,
  today,
  categories,
  accounts,
  onClose,
  onDone,
}: {
  user: string;
  today: string;
  categories: Category[];
  accounts: AccountsState;
  onClose: () => void;
  onDone: (m?: string) => void;
}) {
  const [state, action, pending] = useActionState(safely(createRecurringAction), null);
  useDone(state, onDone);
  const symbol = currencyFor(user).symbol;
  const isJpy = user === "jpy";
  const [categoryId, setCategoryId] = useState(categories.find((c) => !c.is_income)?.id ?? categories[0]?.id ?? 0);
  const [direction, setDirection] = useState<"Expense" | "Income" | "Transfer">("Expense");
  const isTransfer = direction === "Transfer";
  const list = accounts.accounts.filter((a) => a.kind !== "receivable"); // "Owed to me" is only for Paid for others / Settle up
  const [day, setDay] = useState(Number(today.slice(8, 10)));
  const cat = categories.find((c) => c.id === categoryId);
  const passed = Number(today.slice(8, 10)) > day;

  return (
    <Shell kicker="New recurring entry" title="Repeats every month" onClose={onClose}>
      <form onSubmit={submitWith(action)}>
        <div className="form-grid">
          <div className="field span-2">
            Type
            <div className="segmented">
              {(["Expense", "Income", "Transfer"] as const).map((d) => (
                <label key={d}>
                  <input
                    type="radio"
                    name="direction"
                    value={d}
                    checked={direction === d}
                    onChange={() => {
                      setDirection(d);
                      const c = categories.find((x) => (d === "Income" ? x.is_income : !x.is_income));
                      if (d !== "Transfer" && c && Boolean(cat?.is_income) !== (d === "Income")) setCategoryId(c.id);
                    }}
                  />
                  <span className={d === "Income" ? "income" : ""}>{d === "Transfer" ? "Transfer / savings" : d}</span>
                </label>
              ))}
            </div>
          </div>
          <label className="field span-2">
            {isTransfer ? "Name" : "Item"}
            <input name="item" placeholder={isTransfer ? "e.g. Monthly savings" : "e.g. Spotify, Claude Pro, Salary"} required maxLength={200} autoFocus />
          </label>
          {!isTransfer && (
            <label className="field">
              Category
              <select
                name="category_id"
                value={categoryId}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  setCategoryId(id);
                  const c = categories.find((x) => x.id === id);
                  if (c) setDirection(c.is_income ? "Income" : "Expense");
                }}
              >
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          )}
          <label className="field">
            Amount
            <span className="amount-input">
              <em>{symbol}</em>
              <input name="amount" type="number" min={0} step="any" placeholder="0" required />
            </span>
          </label>
          {accounts.ready && (
            <label className="field">
              {isTransfer ? "From" : direction === "Expense" ? "Paid from" : "Received into"}
              <AccountSelect name="account_id" accounts={list} defaultValue={(list.find((a) => a.kind !== "points") ?? list[0])?.id ?? null} allowUnassigned={!isTransfer} />
            </label>
          )}
          {isTransfer && accounts.ready && (
            <label className="field">
              To
              <AccountSelect name="to_account_id" accounts={list} defaultValue={(list.find((a) => /sav|tabung/i.test(a.name)) ?? list[1] ?? list[0])?.id ?? null} allowUnassigned={false} />
            </label>
          )}
          <label className="field">
            Day of the month
            <select name="day_of_month" value={day} onChange={(e) => setDay(Number(e.target.value))}>
              {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>{d}{d >= 29 ? " (or last day)" : ""}</option>
              ))}
            </select>
          </label>
          <label className="field">
            Earliest time
            <select name="hour" defaultValue={0}>
              <option value={0}>Any time that day</option>
              {Array.from({ length: 23 }, (_, i) => i + 1).map((h) => (
                <option key={h} value={h}>From {String(h).padStart(2, "0")}:00 WIB</option>
              ))}
            </select>
          </label>
          {isJpy && !isTransfer && (
            <div className="field">
              Payment method
              <div className="segmented">
                {["Card", "Cash"].map((m) => (
                  <label key={m}>
                    <input type="radio" name="payment_method" value={m} defaultChecked={m === "Card"} />
                    <span>{m}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
          <label className="field span-2">
            Note (optional)
            <input name="note" maxLength={300} />
          </label>
        </div>
        <input type="hidden" name="category_name" value={cat?.name ?? ""} />
        {passed && (
          <label className="check-line">
            <input type="checkbox" name="add_now" value="1" /> Day {day} has already passed this month: add this month&apos;s entry now too
          </label>
        )}
        <p className="form-hint">
          {isTransfer ? "Moves the money between your accounts on that day; it isn't counted as spending. " : "It's added automatically on that day. "}
          Checked daily at about 15:05 WIB and whenever you open the app. Pause or delete it any time.
        </p>
        <ErrorLine state={state} />
        <div className="form-actions">
          <button type="button" className="ghost-button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-button" disabled={pending}><Plus size={15} /> {pending ? "Saving…" : "Save recurring"}</button>
        </div>
      </form>
    </Shell>
  );
}
