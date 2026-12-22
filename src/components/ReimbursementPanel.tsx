"use client";

import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import { Briefcase, HandCoins } from "lucide-react";
import { recordReimbursementAction } from "@/app/actions";
import { AccountSelect } from "@/components/EntryForm";
import { ErrorLine, Shell, useDone } from "@/components/Modal";
import { currencyFor, formatCurrency, formatDate } from "@/lib/format";
import { ALLOWANCE, allowanceTotals, type AllowanceCounts } from "@/lib/reimburse";
import type { Account, Category, Entry } from "@/lib/types";

type Props = { user: string; items: Entry[]; total: number; accounts: Account[]; categories: Category[]; today: string };

/** Home-page card: dinas expenses the office still owes, and the form to record the payout. */
export function ReimbursementPanel({ user, items, total, accounts, categories, today }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  function done(msg?: string) {
    setOpen(false);
    router.refresh();
    if (msg) {
      setToast(msg);
      setTimeout(() => setToast(null), 3200);
    }
  }

  return (
    <>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <div className="section-kicker">Dinas</div>
            <h2>Awaiting reimbursement</h2>
          </div>
          <button className="secondary-button" onClick={() => setOpen(true)}><HandCoins size={15} /> Record payout</button>
        </div>
        {items.length ? (
          <>
            <ul className="reimb-list">
              {items.map((e) => (
                <li key={e.id}>
                  <span className="grow">
                    <b>{e.item}</b>
                    <small>{e.category_name} · {formatDate(e.entry_date)}{e.account_name ? ` · ${e.account_name}` : ""}</small>
                  </span>
                  <span className="amount">{formatCurrency(-e.amount, user)}</span>
                </li>
              ))}
            </ul>
            <p className="panel-body muted" style={{ fontSize: 11 }}>
              <b>{formatCurrency(total, user)}</b> owed by the office. It counts toward your budgets until it&apos;s paid back.
            </p>
          </>
        ) : (
          <p className="panel-body muted" style={{ fontSize: 12 }}>Nothing pending. Tick &quot;Office reimburses this&quot; when you log a dinas expense.</p>
        )}
      </section>
      {open && <PayoutModal user={user} items={items} accounts={accounts} categories={categories} today={today} onClose={() => setOpen(false)} onDone={done} />}
      {toast && <div className="toast">{toast}</div>}
    </>
  );
}

function PayoutModal({
  user,
  items,
  accounts,
  categories,
  today,
  onClose,
  onDone,
}: {
  user: string;
  items: Entry[];
  accounts: Account[];
  categories: Category[];
  today: string;
  onClose: () => void;
  onDone: (m?: string) => void;
}) {
  const [state, action, pending] = useActionState(recordReimbursementAction, null);
  useDone(state, onDone);
  const symbol = currencyFor(user).symbol;
  const [picked, setPicked] = useState<Set<number>>(new Set(items.map((e) => e.id)));
  const [counts, setCounts] = useState<AllowanceCounts>({ breakfast: 0, lunch: 0, dinner: 0, pocket: 0 });

  const normal = categories.filter((c) => (c.kind ?? "normal") === "normal");
  const spendCats = normal.filter((c) => !c.is_income);
  const mealDefault = (spendCats.find((c) => /food|meal|makan/i.test(c.name)) ?? spendCats[0])?.id;
  const pocketDefault = (normal.find((c) => c.is_income) ?? normal[0])?.id;
  const lastItemDate = items.filter((e) => picked.has(e.id)).map((e) => e.entry_date).sort().at(-1) ?? today;
  const payAccounts = accounts.filter((a) => a.kind !== "points");

  const itemsTotal = items.filter((e) => picked.has(e.id)).reduce((s, e) => s - e.amount, 0);
  const allowance = allowanceTotals(counts);
  const total = itemsTotal + allowance.meals + allowance.pocket;

  const toggle = (id: number) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const setCount = (k: keyof AllowanceCounts) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setCounts((c) => ({ ...c, [k]: Math.max(0, Math.floor(Number(e.target.value) || 0)) }));

  return (
    <Shell kicker="Dinas" title="Record office payout" onClose={onClose}>
      <form action={action}>
        {items.length > 0 && (
          <>
            <div className="section-kicker" style={{ marginBottom: 8 }}>Expenses paid back</div>
            <ul className="reimb-list" style={{ padding: 0 }}>
              {items.map((e) => (
                <li key={e.id}>
                  <input type="checkbox" name="item" value={e.id} checked={picked.has(e.id)} onChange={() => toggle(e.id)} style={{ accentColor: "var(--green)" }} />
                  <span className="grow">
                    <b>{e.item}</b>
                    <small>{e.category_name} · {formatDate(e.entry_date)}</small>
                  </span>
                  <span className="amount">{formatCurrency(-e.amount, user)}</span>
                </li>
              ))}
            </ul>
          </>
        )}

        <div className="section-kicker" style={{ margin: "16px 0 8px" }}>Daily allowance earned (count each part)</div>
        <div className="form-grid">
          {(["breakfast", "lunch", "dinner", "pocket"] as const).map((k) => (
            <label className="field" key={k}>
              {k === "pocket" ? "Pocket-money days" : `${k[0].toUpperCase()}${k.slice(1)}s`} · {formatCurrency(ALLOWANCE[k], user)}
              <input name={k} type="number" min={0} step={1} inputMode="numeric" value={counts[k] || ""} placeholder="0" onChange={setCount(k)} />
            </label>
          ))}
          <label className="field">
            Meal allowance counts against
            <select name="meal_category_id" defaultValue={mealDefault}>
              {spendCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="field">
            Pocket money counts as
            <select name="pocket_category_id" defaultValue={pocketDefault}>
              {normal.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="field">
            Trip&apos;s last day (allowance month)
            <input name="trip_date" type="date" key={lastItemDate} defaultValue={lastItemDate} />
          </label>
        </div>

        <div className="section-kicker" style={{ margin: "16px 0 8px" }}>Payout</div>
        <div className="form-grid">
          <label className="field">
            Received into
            <AccountSelect name="account_id" accounts={payAccounts} defaultValue={(payAccounts.find((a) => a.kind === "bank") ?? payAccounts[0])?.id ?? null} allowUnassigned={false} />
          </label>
          <label className="field">
            Date received
            <input name="entry_date" type="date" defaultValue={today} required />
          </label>
          <label className="field">
            Amount received (to check)
            <span className="amount-input">
              <em>{symbol}</em>
              <input name="received_amount" type="number" min={0} step="any" placeholder={String(total)} />
            </span>
          </label>
          <label className="field">
            Note (optional)
            <input name="note" maxLength={200} placeholder="e.g. Dinas Jakarta" />
          </label>
        </div>

        <div className="reimb-total">
          <span>
            Expenses {formatCurrency(itemsTotal, user)} · meals {formatCurrency(allowance.meals, user)} · pocket {formatCurrency(allowance.pocket, user)}
          </span>
          <b>{formatCurrency(total, user)}</b>
        </div>
        <p className="form-hint">
          The money is added to the account on the date received. Each expense goes back into its own category and month, so that month&apos;s budget
          recovers. The meal allowance offsets the category you pick (your net food cost); pocket money goes to the category you pick (Income by default).
        </p>
        <ErrorLine state={state} />
        <div className="form-actions">
          <button type="button" className="ghost-button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-button" disabled={pending || total <= 0}>
            <Briefcase size={15} /> {pending ? "Saving…" : `Record ${formatCurrency(total, user)}`}
          </button>
        </div>
      </form>
    </Shell>
  );
}
