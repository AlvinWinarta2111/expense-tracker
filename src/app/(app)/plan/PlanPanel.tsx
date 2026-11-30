"use client";

import { useActionState, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, Pause, Play, Plus, Save, Target, Trash2 } from "lucide-react";
import { createRecurringAction, deleteRecurringAction, saveBudgetsAction, toggleRecurringAction } from "@/app/actions";
import { AccountSelect } from "@/components/EntryForm";
import { ErrorLine, Shell, useDone } from "@/components/Modal";
import { categoryColor, currencyFor, formatCurrency, formatDate } from "@/lib/format";
import { budgetTone } from "@/lib/stats";
import type { AccountsState, Category } from "@/lib/types";

export type BudgetRow = { id: number; name: string; color: string; budget: number; spent: number };
export type RecurringRow = { id: number; item: string; amount: number; category: string; account: string | null; day: number; active: boolean; next: string; note: string };

type Props = {
  user: string;
  monthName: string;
  today: string;
  budgets: BudgetRow[];
  recurring: RecurringRow[];
  categories: Category[];
  accounts: AccountsState;
};

export function PlanPanel({ user, monthName, today, budgets, recurring, categories, accounts }: Props) {
  const router = useRouter();
  const [toast, setToast] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, start] = useTransition();

  function flash(msg?: string) {
    router.refresh();
    if (!msg) return;
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  }

  return (
    <>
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
              <div key={r.id} className={`recent-row ${r.active ? "" : "paused"}`}>
                <span className="recent-icon" style={{ background: r.amount > 0 ? "var(--green)" : "var(--maroon)" }}><CalendarClock size={14} /></span>
                <span className="recent-copy">
                  <b>{r.item}</b>
                  <small>
                    {r.category} · every month on day {r.day}
                    {r.account ? ` · ${r.account}` : ""}
                    {r.active ? ` · next ${formatDate(r.next)}` : " · paused"}
                  </small>
                </span>
                <span className={`amount ${r.amount > 0 ? "pos" : "neg"}`}>
                  {r.amount > 0 ? "+" : "−"}
                  {formatCurrency(Math.abs(r.amount), user)}
                </span>
                <button
                  className="icon-button"
                  title={r.active ? "Pause" : "Resume"}
                  disabled={busy}
                  onClick={() => start(async () => flash((await toggleRecurringAction(r.id, !r.active)).message))}
                >
                  {r.active ? <Pause size={15} /> : <Play size={15} />}
                </button>
                <button
                  className="icon-button"
                  title="Delete (entries already added stay)"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(`Stop and delete "${r.item}"? Entries it already added are kept.`)) start(async () => flash((await deleteRecurringAction(r.id)).message));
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
  const [state, action, pending] = useActionState(saveBudgetsAction, null);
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
      <form action={action}>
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
  const [state, action, pending] = useActionState(createRecurringAction, null);
  useDone(state, onDone);
  const symbol = currencyFor(user).symbol;
  const isJpy = user === "jpy";
  const [categoryId, setCategoryId] = useState(categories.find((c) => !c.is_income)?.id ?? categories[0]?.id ?? 0);
  const [direction, setDirection] = useState<"Expense" | "Income">("Expense");
  const [day, setDay] = useState(Number(today.slice(8, 10)));
  const cat = categories.find((c) => c.id === categoryId);
  const passed = Number(today.slice(8, 10)) > day;

  return (
    <Shell kicker="New recurring entry" title="Repeats every month" onClose={onClose}>
      <form action={action}>
        <div className="form-grid">
          <label className="field span-2">
            Item
            <input name="item" placeholder="e.g. Kos rent, Netflix, Salary" required maxLength={200} autoFocus />
          </label>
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
          <div className="field">
            Type
            <div className="segmented">
              {(["Expense", "Income"] as const).map((d) => (
                <label key={d}>
                  <input type="radio" name="direction" value={d} checked={direction === d} onChange={() => setDirection(d)} />
                  <span className={d === "Income" ? "income" : ""}>{d}</span>
                </label>
              ))}
            </div>
          </div>
          <label className="field">
            Amount
            <span className="amount-input">
              <em>{symbol}</em>
              <input name="amount" type="number" min={0} step="any" placeholder="0" required />
            </span>
          </label>
          <label className="field">
            Day of the month
            <select name="day_of_month" value={day} onChange={(e) => setDay(Number(e.target.value))}>
              {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>{d}{d >= 29 ? " (or last day)" : ""}</option>
              ))}
            </select>
          </label>
          {accounts.ready && (
            <label className="field">
              {direction === "Expense" ? "Paid from" : "Received into"}
              <AccountSelect name="account_id" accounts={accounts.accounts} defaultValue={(accounts.accounts.find((a) => a.kind !== "points") ?? accounts.accounts[0])?.id ?? null} />
            </label>
          )}
          {isJpy && (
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
        <p className="form-hint">It&apos;s added automatically on that day (checked daily and whenever you open the app). Pause or delete it any time.</p>
        <ErrorLine state={state} />
        <div className="form-actions">
          <button type="button" className="ghost-button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-button" disabled={pending}><Plus size={15} /> {pending ? "Saving…" : "Save recurring"}</button>
        </div>
      </form>
    </Shell>
  );
}
