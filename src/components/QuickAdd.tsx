"use client";

import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, SlidersHorizontal, Zap } from "lucide-react";
import { addEntryAction, addManyAction, deleteEntriesAction, type SavedSummary } from "@/app/actions";
import type { Draft } from "@/components/EntryForm";
import { SavedCard } from "@/components/SavedCard";
import type { ScanJob } from "@/components/scan";
import { ScanButton } from "@/components/ScanButton";
import { attempt, refreshIfOnline } from "@/components/submit";
import type { FormContext } from "@/lib/context";
import { formatCurrency, formatDate } from "@/lib/format";
import { parseQuick, quickParts, type QuickContext } from "@/lib/quickadd";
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
  /** Used inside something else: another example in the box, no scanning, and a word when something was saved. */
  hint?: string;
  onSaved?: () => void;
};

type Fix = { category_id?: number; account_id?: number | null }; // corrected by hand

/** Type "maksi 35k gopay" (or a few, with commas), check what it understood, save. */
export function QuickAdd({ user, categories, accounts, today, context, initial = "", onMore, onScan, hint, onSaved }: Props) {
  const router = useRouter();
  const inputId = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const newLine = useRef(false); // Shift + Enter
  const [text, setText] = useState(initial);
  const [fix, setFix] = useState<Record<string, Fix>>({}); // per entry when there are several, otherwise under ""
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedSummary | null>(null);
  const [notice, setNotice] = useState<string | null>(null); // when undoing failed
  const [undo, setUndo] = useState<{ ids: number[]; label: string; text: string } | null>(null);
  const [busy, start] = useTransition();

  const list = accounts.accounts.filter((a) => a.kind !== "receivable");
  const hasAccounts = accounts.ready && list.length > 0; // splitting and paybacks move money through an account

  /** What a piece of text means, with your corrections, and what's still missing. */
  function read(part: string, ctx: QuickContext, fixed: Fix = {}) {
    const d = { ...parseQuick(part, ctx)!, ...fixed, ...(hasAccounts ? {} : { friends: [], reimbursable: false, paidBy: null }) };
    const cat = categories.find((c) => c.id === d.category_id);
    const moneyIn = Boolean(d.moneyIn || cat?.is_income); // "+ refund 40k" in Shopping is money back into Shopping
    const split = d.friends.length && d.amount && !moneyIn ? resolveSplit({ mode: "even", included: true, mine: "", friends: d.friends.map((name) => ({ name, value: "" })) }, d.amount, d.amount) : null;
    const missing = !d.item ? "Add what it was, e.g. lunch 35k." : !d.amount ? "Add the amount, e.g. 35k." : d.paidBy && (d.split || d.reimbursable) ? `${d.paidBy} paid: leave out split and dinas, or use More options.` : d.split && !hasAccounts ? "To split a bill, add an account first (Accounts)." : d.split && !d.friends.length ? "Who are you splitting with? Add names, or use More options." : split?.problem ?? null;
    return { part, d, cat, moneyIn, split, missing, sure: d.categorySure || Boolean(fixed.category_id) };
  }
  type Read = ReturnType<typeof read>;

  const entries = useMemo(() => {
    const ctx: QuickContext = { today, accounts: list, categories, memory: context.memory, people: context.people, defaultAccountId: context.defaultAccountId, wholeNumbersAreAmounts: user === "jpy", payWords: user === "jpy" };
    const parts = quickParts(text, ctx);
    return parts.map((p) => read(p, ctx, fix[parts.length > 1 ? p : ""]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, fix, today, accounts, categories, context, user]);
  const many = entries.length > 1;
  const missing = entries.some((x) => x.missing);
  const total = entries.reduce((s, x) => s + (x.d.amount ?? 0) * (x.moneyIn ? -1 : 1), 0);

  // The box grows with what you type.
  useEffect(() => {
    if (!box.current) return;
    box.current.style.height = "auto";
    box.current.style.height = `${box.current.scrollHeight}px`;
  }, [text]);

  function reset() {
    setText("");
    setFix({});
    setError(null);
  }

  const fieldsOf = ({ d, cat, moneyIn, split }: Read): [string, string][] => [
    ["item", d.item],
    ["entry_date", d.date === today ? "today" : d.date], // the server knows today, also when this page was left open overnight
    ["category_id", String(d.category_id)],
    ["category_name", cat?.name ?? ""],
    ["direction", moneyIn ? "Income" : "Expense"],
    ["amount", String(d.amount)],
    ["account_id", d.account_id == null ? "" : String(d.account_id)],
    ...(d.paidBy && !moneyIn ? [["paid_by", d.paidBy] as [string, string]] : []),
    ...(user === "jpy" ? [["payment_method", d.payment ?? "Cash"] as [string, string]] : []),
    ...(d.reimbursable && !moneyIn ? [["reimbursable", "on"] as [string, string]] : []),
    ...(split?.shares ?? []).flatMap((s): [string, string][] => [["share_name", s.name], ["share_amount", String(s.amount)]]),
  ];

  function save() {
    if (!entries.length || missing || busy) return;
    const before = text;
    const fields = entries.map(fieldsOf);
    setError(null);
    setNotice(null);
    start(async () => {
      const res = await attempt(() => {
        if (many) return addManyAction(fields);
        const form = new FormData();
        for (const [k, v] of fields[0]) form.append(k, v);
        return addEntryAction(null, form);
      });
      const ids = res.saved?.ids ?? res.ids;
      if (!res.ok || !ids) {
        setError(res.error ?? "Couldn't save. Try again.");
        return;
      }
      reset();
      router.refresh();
      onSaved?.();
      if (res.saved?.others.length) setSaved(res.saved);
      else {
        const label = res.saved ? `${res.saved.item} · ${formatCurrency(Math.abs(res.saved.amount), user)}` : `${entries.length} entries · ${formatCurrency(Math.abs(total), user)}`;
        const done = { ids, label, text: before };
        setUndo(done);
        setTimeout(() => setUndo((u) => (u === done ? null : u)), 8000);
      }
    });
  }

  function more() {
    const x = entries[0];
    if (!x) return;
    if (onMore) {
      onMore({ ...x.d, direction: x.moneyIn ? "Income" : "Expense" });
      reset();
      return;
    }
    const q = new URLSearchParams({ q: text });
    if (fix[""]?.category_id) q.set("category", String(fix[""].category_id));
    if (fix[""]?.account_id) q.set("account", String(fix[""].account_id));
    router.push(`/add?${q}`);
  }

  const shown = (x: Read) => {
    const { d, cat, moneyIn, split } = x;
    const correct = (patch: Fix) => setFix((f) => ({ ...f, [many ? x.part : ""]: { ...f[many ? x.part : ""], ...patch } }));
    return (
      <>
        <div className="quick-main">
          <b>{d.item || "…"}</b>
          <span className={`amount ${moneyIn ? "pos" : ""}`}>{d.amount ? `${moneyIn ? "+" : ""}${formatCurrency(d.amount, user)}` : "…"}</span>
        </div>
        <div className="quick-fields">
          <select className={x.sure ? "" : "check"} value={d.category_id} aria-label={many ? `Category of ${d.item}` : "Category"} onChange={(e) => correct({ category_id: Number(e.target.value) })}>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {d.paidBy && !moneyIn && <span className="chip">Paid by {d.paidBy}</span>}
          {accounts.ready && !(d.paidBy && !moneyIn) && (
            <select value={d.account_id ?? ""} aria-label={many ? `Account of ${d.item}` : "Account"} onChange={(e) => correct({ account_id: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Unassigned</option>
              {list.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          )}
          {(!many || d.date !== today) && <span className="chip">{d.date === today ? "Today" : formatDate(d.date)}</span>}
          {d.reimbursable && !moneyIn && <span className="chip">Dinas</span>}
        </div>
        {!x.sure && !many && <p className="form-hint">Not sure about the category, so check it.</p>}
        {moneyIn && cat && !cat.is_income && <p className="form-hint">Money back into {cat.name}: it lowers what you spent there.</p>}
        {d.paidBy && !moneyIn && <p className="form-hint">No money leaves your accounts: it comes off what {d.paidBy} owes you (or you&apos;ll owe them).</p>}
        {split && !split.problem && (
          <p className="form-hint">Split evenly: you {formatCurrency(split.mine, user)}, {split.shares.map((s) => `${s.name} ${formatCurrency(s.amount, user)}`).join(", ")}.</p>
        )}
        {x.missing && <p className="form-hint bad">{x.missing}</p>}
      </>
    );
  };

  return (
    <section className="quick-add">
      <div className="quick-line">
        <label htmlFor={inputId} aria-label="Quick add"><Zap size={17} /></label>
        <textarea
          id={inputId}
          ref={box}
          rows={1}
          value={text}
          onChange={(e) => {
            // Enter saves. Some phone keyboards only report it as a new line.
            if ((e.nativeEvent as InputEvent).inputType === "insertLineBreak" && !newLine.current) return save();
            setText(e.target.value);
            if (!e.target.value.trim()) setFix({});
          }}
          onKeyDown={(e) => {
            newLine.current = e.key === "Enter" && e.shiftKey;
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              save();
            }
          }}
          placeholder={hint ?? (user === "jpy" ? "Quick add: ramen 980 card" : "Quick add: maksi 35k, kopi 18k")}
          autoComplete="off"
          enterKeyHint="done"
        />
        {user !== "jpy" && !text && !hint && <><ScanButton onScan={onScan} /><ScanButton camera onScan={onScan} /></>}
      </div>

      {entries.length > 0 && (
        <div className="quick-preview">
          {many ? <ul className="quick-many">{entries.map((x, i) => <li key={i}>{shown(x)}</li>)}</ul> : shown(entries[0])}
          {many && !missing && entries.some((x) => !x.sure) && <p className="form-hint">Check the category of the orange ones.</p>}
          {error && <div className="form-error" role="alert"><AlertCircle size={15} /> {error}</div>}
          <div className="quick-actions">
            {many ? <span className="quick-total">{entries.length} entries · {total < 0 ? "+" : ""}{formatCurrency(Math.abs(total), user)}</span> : <button type="button" className="ghost-button" onClick={more}><SlidersHorizontal size={14} /> More options</button>}
            <button type="button" className="primary-button" disabled={missing || busy} onClick={save}>{busy ? "Saving…" : many ? `Save ${entries.length}` : "Save"}</button>
          </div>
        </div>
      )}

      {notice && <div className="form-error" role="alert" style={{ margin: "0 16px 14px" }}><AlertCircle size={15} /> {notice}</div>}
      {saved && <SavedCard user={user} saved={saved} onClose={() => setSaved(null)} />}
      {undo && (
        <div className="toast" role="status">
          Saved {undo.label}
          <button
            type="button"
            className="toast-action"
            disabled={busy}
            onClick={() =>
              start(async () => {
                const res = await attempt(() => deleteEntriesAction(undo.ids));
                setUndo(null);
                if (res.ok) setText(undo.text); // back in the box, ready to correct
                else setNotice(res.error ?? "Couldn't undo.");
                refreshIfOnline(router);
                onSaved?.();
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
