"use client";

import { useId, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, SlidersHorizontal, Zap } from "lucide-react";
import { addEntryAction, deleteEntriesAction, type SavedSummary } from "@/app/actions";
import type { Draft } from "@/components/EntryForm";
import { SavedCard } from "@/components/SavedCard";
import type { ScanJob } from "@/components/scan";
import { ScanButton } from "@/components/ScanButton";
import { attempt, refreshIfOnline } from "@/components/submit";
import type { FormContext } from "@/lib/context";
import { formatCurrency, formatDate } from "@/lib/format";
import { parseQuick } from "@/lib/quickadd";
import { resolveSplit } from "@/lib/split";
import type { AccountsState, Category } from "@/lib/types";

type Props = {
  user: string;
  categories: Category[];
  accounts: AccountsState;
  today: string;
  context: FormContext;
  initial?: string;
  /** "More options": opens the full form with what was understood. Without it, goes to the New entry page. */
  onMore?: (d: Draft) => void;
  /** A photo of a bill was picked. Without it, that opens on the New entry page too. */
  onScan?: (job: ScanJob) => void;
};

/** Type "maksi 35k gopay", check what it understood, save. */
export function QuickAdd({ user, categories, accounts, today, context, initial = "", onMore, onScan }: Props) {
  const router = useRouter();
  const inputId = useId();
  const [text, setText] = useState(initial);
  const [fix, setFix] = useState<{ category_id?: number; account_id?: number | null }>({}); // corrected by hand
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedSummary | null>(null);
  const [notice, setNotice] = useState<string | null>(null); // when undoing failed
  const [undo, setUndo] = useState<{ saved: SavedSummary; text: string } | null>(null);
  const [busy, start] = useTransition();

  const list = accounts.accounts.filter((a) => a.kind !== "receivable");
  const parsed = useMemo(
    () => parseQuick(text, { today, accounts: list, categories, memory: context.memory, people: context.people, defaultAccountId: context.defaultAccountId, wholeNumbersAreAmounts: user === "jpy", payWords: user === "jpy" }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [text, today, accounts, categories, context, user],
  );
  const hasAccounts = accounts.ready && list.length > 0; // splitting and paybacks move money through an account
  const d = parsed && { ...parsed, ...fix, ...(hasAccounts ? {} : { friends: [], reimbursable: false }) };
  const cat = d && categories.find((c) => c.id === d.category_id);
  const moneyIn = Boolean(d?.moneyIn || cat?.is_income); // "+ refund 40k" in Shopping is money back into Shopping
  const split = d && d.friends.length && d.amount && !moneyIn ? resolveSplit({ mode: "even", included: true, mine: "", friends: d.friends.map((name) => ({ name, value: "" })) }, d.amount, d.amount) : null;
  const missing = !d ? null : !d.item ? "Add what it was, e.g. lunch 35k." : !d.amount ? "Add the amount, e.g. 35k." : d.split && !hasAccounts ? "To split a bill, add an account first (Accounts)." : d.split && !d.friends.length ? "Who are you splitting with? Add names, or use More options." : split?.problem ?? null;

  function reset() {
    setText("");
    setFix({});
    setError(null);
  }

  function save() {
    if (!d || missing || busy) return;
    const form = new FormData();
    form.set("item", d.item);
    form.set("entry_date", d.date === today ? "today" : d.date); // the server knows today, also when this page was left open overnight
    form.set("category_id", String(d.category_id));
    form.set("category_name", cat?.name ?? "");
    form.set("direction", moneyIn ? "Income" : "Expense");
    form.set("amount", String(d.amount));
    form.set("account_id", d.account_id == null ? "" : String(d.account_id));
    if (user === "jpy") form.set("payment_method", d.payment ?? "Cash");
    if (d.reimbursable && !moneyIn) form.set("reimbursable", "on");
    for (const s of split?.shares ?? []) {
      form.append("share_name", s.name);
      form.append("share_amount", String(s.amount));
    }
    const before = text;
    setError(null);
    setNotice(null);
    start(async () => {
      const res = await attempt(() => addEntryAction(null, form));
      if (!res.ok || !res.saved) {
        setError(res.error ?? "Couldn't save. Try again.");
        return;
      }
      reset();
      router.refresh();
      if (res.saved.others.length) setSaved(res.saved);
      else {
        const done = { saved: res.saved, text: before };
        setUndo(done);
        setTimeout(() => setUndo((u) => (u === done ? null : u)), 8000);
      }
    });
  }

  function more() {
    if (!d) return;
    if (onMore) {
      onMore({ ...d, direction: moneyIn ? "Income" : "Expense" });
      reset();
      return;
    }
    const q = new URLSearchParams({ q: text });
    if (fix.category_id) q.set("category", String(fix.category_id));
    if (fix.account_id) q.set("account", String(fix.account_id));
    router.push(`/add?${q}`);
  }

  return (
    <section className="quick-add">
      <div className="quick-line">
        <label htmlFor={inputId} aria-label="Quick add"><Zap size={17} /></label>
        <input
          id={inputId}
          value={text}
          onChange={(e) => { setText(e.target.value); if (!e.target.value.trim()) setFix({}); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }}
          placeholder={user === "jpy" ? "Quick add: ramen 980 card" : "Quick add: maksi 35k gopay"}
          autoComplete="off"
          enterKeyHint="done"
        />
        {user !== "jpy" && !text && <><ScanButton onScan={onScan} /><ScanButton camera onScan={onScan} /></>}
      </div>

      {d && (
        <div className="quick-preview">
          <div className="quick-main">
            <b>{d.item || "…"}</b>
            <span className={`amount ${moneyIn ? "pos" : ""}`}>{d.amount ? `${moneyIn ? "+" : ""}${formatCurrency(d.amount, user)}` : "…"}</span>
          </div>
          <div className="quick-fields">
            <select className={d.categorySure || fix.category_id ? "" : "check"} value={d.category_id} aria-label="Category" onChange={(e) => setFix((f) => ({ ...f, category_id: Number(e.target.value) }))}>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {accounts.ready && (
              <select value={d.account_id ?? ""} aria-label="Account" onChange={(e) => setFix((f) => ({ ...f, account_id: e.target.value ? Number(e.target.value) : null }))}>
                <option value="">Unassigned</option>
                {list.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            )}
            <span className="chip">{d.date === today ? "Today" : formatDate(d.date)}</span>
            {d.reimbursable && !moneyIn && <span className="chip">Dinas</span>}
          </div>
          {!d.categorySure && !fix.category_id && <p className="form-hint">Not sure about the category, so check it.</p>}
          {moneyIn && cat && !cat.is_income && <p className="form-hint">Money back into {cat.name}: it lowers what you spent there.</p>}
          {split && !split.problem && (
            <p className="form-hint">Split evenly: you {formatCurrency(split.mine, user)}, {split.shares.map((s) => `${s.name} ${formatCurrency(s.amount, user)}`).join(", ")}.</p>
          )}
          {missing && <p className="form-hint bad">{missing}</p>}
          {error && <div className="form-error" role="alert"><AlertCircle size={15} /> {error}</div>}
          <div className="quick-actions">
            <button type="button" className="ghost-button" onClick={more}><SlidersHorizontal size={14} /> More options</button>
            <button type="button" className="primary-button" disabled={Boolean(missing) || busy} onClick={save}>{busy ? "Saving…" : "Save"}</button>
          </div>
        </div>
      )}

      {notice && <div className="form-error" role="alert" style={{ margin: "0 16px 14px" }}><AlertCircle size={15} /> {notice}</div>}
      {saved && <SavedCard user={user} saved={saved} onClose={() => setSaved(null)} />}
      {undo && (
        <div className="toast" role="status">
          Saved {undo.saved.item} · {formatCurrency(Math.abs(undo.saved.amount), user)}
          <button
            type="button"
            className="toast-action"
            disabled={busy}
            onClick={() =>
              start(async () => {
                const res = await attempt(() => deleteEntriesAction(undo.saved.ids));
                setUndo(null);
                if (res.ok) setText(undo.text); // back in the box, ready to correct
                else setNotice(res.error ?? "Couldn't undo.");
                refreshIfOnline(router);
              })
            }
          >
            Undo
          </button>
        </div>
      )}
    </section>
  );
}
