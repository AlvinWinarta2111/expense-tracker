"use client";

import { useState, useTransition } from "react";
import { AlertCircle, ArrowLeftRight, Check, Copy, Eye, EyeOff, Mail, Smartphone, X } from "lucide-react";
import { addFromInboxAction, dismissInboxAction, restoreInboxAction, type ActionResult } from "@/app/actions";
import { attempt } from "@/components/submit";
import { formatCurrency } from "@/lib/format";
import type { Draft, InboxItem, InboxStatus, Owing } from "@/lib/inboxmatch";
import type { Account, Category } from "@/lib/types";

export type Card = InboxItem & { when: string; draft: Draft; logged: string[]; twins: string[] };
export type Done = { id: number; status: InboxStatus; source: "email" | "phone"; label: string; when: string; undoable: boolean };
type Props = { user: string; cards: Card[]; done: Done[]; accounts: Account[]; categories: Category[]; owing: Owing[]; today: string };
type Edit = Partial<Draft> & { feeCategory?: string };

/** Every message that looked like money moving: check it, change what's wrong, then Add it or cross it out. */
export function InboxList({ user, cards, done, accounts, categories, owing, today }: Props) {
  const [edits, setEdits] = useState<Record<number, Edit>>({});
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [toast, setToast] = useState<{ id: number; text: string; undo: string } | null>(null);
  const [working, setWorking] = useState<number | null>(null);
  const [busy, start] = useTransition();
  const money = (n: number) => formatCurrency(Math.abs(n), user);
  const nameOf = (id: number | null) => accounts.find((a) => a.id === id)?.name ?? "";
  const edit = (id: number, patch: Edit) => setEdits((all) => ({ ...all, [id]: { ...all[id], ...patch } }));

  const run = (id: number, action: () => Promise<ActionResult>, after: (res: ActionResult) => void) => {
    setWorking(id);
    setErrors((all) => ({ ...all, [id]: "" }));
    start(async () => {
      const res = await attempt(action);
      setWorking(null);
      if (res.ok) after(res);
      else setErrors((all) => ({ ...all, [id]: res.error ?? "That didn't work. Try again." }));
    });
  };

  if (!cards.length && !done.length) {
    return (
      <section className="panel inbox-empty">
        <div className="empty-state">
          <div className="empty-icon"><Mail size={21} /></div>
          <h3>Nothing yet</h3>
          <p>Connect your Gmail and your phone below. What they see shows up here for you to add with one tap.</p>
        </div>
      </section>
    );
  }

  return (
    <>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <div className="section-kicker">{cards.length ? `${cards.length} to check` : "All checked"}</div>
            <h2>{cards.length ? "Add or cross out" : "Nothing waiting"}</h2>
          </div>
        </div>
        <div className="panel-body" aria-busy={busy}>
          {!cards.length && <p className="check-ok"><Check size={15} /> You&apos;ve handled everything that came in.</p>}
          <ul className="inbox-list">
            {cards.map((c) => {
              const d: Draft & { feeCategory: string } = { ...c.draft, feeCategory: "", ...edits[c.id] };
              const move = d.to.startsWith("a");
              // A transfer whose other account isn't known yet still looks like one, so it isn't mistaken for spending.
              const looksMove = move || (c.kind === "transfer" && !d.to);
              const person = d.to.startsWith("p:") ? owing.find((p) => p.name === d.to.slice(2)) ?? null : null;
              const other = move ? Number(d.to.slice(1)) : null;
              const fee = move && d.out ? c.fee : 0;
              const missing =
                !d.amount || d.amount <= 0 ? "Type the amount"
                : d.account === null ? "Pick the account"
                : !d.to ? (looksMove ? "Pick the other account" : "Pick a category")
                : move && other === d.account ? "Pick two accounts"
                : d.to.startsWith("p:") && !person ? "Pick who paid you back"
                : !move && !person && !d.item.trim() ? "Name it"
                : fee > 0 && !d.feeCategory ? "Pick the fee's category"
                : !/^\d{4}-\d{2}-\d{2}$/.test(d.date) ? "Pick the date"
                : null;
              const title = looksMove ? (d.out ? `${nameOf(d.account) || "?"} → ${nameOf(other) || "?"}` : `${nameOf(other) || "?"} → ${nameOf(d.account) || "?"}`) : null;
              const mine = (
                <optgroup key="mine" label={d.out ? "Moved to my account" : "Moved from my account"}>
                  {accounts.filter((a) => a.id !== d.account).map((a) => <option key={a.id} value={`a${a.id}`}>{d.out ? `To ${a.name}` : `From ${a.name}`}</option>)}
                </optgroup>
              );
              const spent = (
                <optgroup key="cats" label="Category">
                  {[...categories].sort((x, y) => Number(y.is_income === !d.out) - Number(x.is_income === !d.out)).map((x) => <option key={x.id} value={`c${x.id}`}>{x.name}</option>)}
                </optgroup>
              );

              const fields = (): [string, string][] => {
                const base: [string, string][] = [["amount", String(d.amount)], ["entry_date", d.date], ["note", d.note]];
                if (move) return [...base, ["direction", "Transfer"], ["from_account_id", String(d.out ? d.account : other)], ["to_account_id", String(d.out ? other : d.account)], ["fee", String(fee)], ["fee_category_id", d.feeCategory]];
                if (person) return [...base, ["person", person.name], ["owed_shown", String(person.owed)], ["account_id", String(d.account)]];
                return [...base, ["item", d.item.trim()], ["category_id", d.to.slice(1)], ["direction", d.out ? "Expense" : "Income"], ["account_id", String(d.account)]];
              };
              const add = () => run(c.id, () => addFromInboxAction(c.id, fields()), () => setToast({ id: c.id, text: `Added ${title ?? (person ? `${person.name} paid back` : d.item.trim())} · ${money(d.amount ?? 0)}`, undo: "Undo" }));
              const dismiss = () => run(c.id, () => dismissInboxAction(c.id), () => setToast({ id: c.id, text: `Crossed out ${c.item}`, undo: "Put back" }));

              return (
                <li key={c.id} className={working === c.id ? "working" : ""}>
                  <div className="inbox-from">
                    {c.source === "phone" ? <Smartphone size={13} /> : <Mail size={13} />}
                    <span>{c.app} · {c.when}</span>
                  </div>
                  <p className="inbox-said">{c.text}</p>
                  <div className="list-name">
                    {title ? <b>{title}</b> : person ? <b>{person.name} paid you back</b> : (
                      <input value={d.item} onChange={(e) => edit(c.id, { item: e.target.value })} aria-label="What it was" placeholder="What was it?" maxLength={200} />
                    )}
                    <div className="amount-input">
                      <em>Rp</em>
                      <input inputMode="decimal" value={d.amount ?? ""} placeholder="0" aria-label="Amount" onChange={(e) => { const n = Number(e.target.value.replace(/[^\d.]/g, "")); edit(c.id, { amount: e.target.value.trim() && Number.isFinite(n) ? n : null }); }} />
                    </div>
                  </div>
                  <div className="quick-fields">
                    <select className={d.account === null ? "check" : ""} value={d.account ?? ""} aria-label={d.out ? "The account it left" : "The account it went into"} onChange={(e) => edit(c.id, { account: e.target.value ? Number(e.target.value) : null })}>
                      {d.account === null && <option value="">{d.out ? "From which account?" : "Into which account?"}</option>}
                      {accounts.map((a) => <option key={a.id} value={a.id}>{d.out ? `From ${a.name}` : `Into ${a.name}`}</option>)}
                    </select>
                    <select className={d.to ? "" : "check"} value={d.to} aria-label="Category, or where it moved" onChange={(e) => edit(c.id, { to: e.target.value })}>
                      {!d.to && <option value="">{looksMove ? (d.out ? "To which account?" : "From which account?") : d.out ? "Category or where it went" : "Category or where it came from"}</option>}
                      {c.kind === "transfer" ? [mine, spent] : [spent, mine]}
                      {!d.out && owing.length > 0 && (
                        <optgroup label="A friend paying you back">
                          {owing.map((p) => <option key={p.name} value={`p:${p.name}`}>{p.name} (owes {money(p.owed)})</option>)}
                        </optgroup>
                      )}
                    </select>
                    <input type="date" value={d.date} max={today} aria-label="Date" onChange={(e) => e.target.value && edit(c.id, { date: e.target.value })} />
                    <button type="button" className="chip-button" onClick={() => edit(c.id, { out: !d.out, to: d.to.startsWith("p:") ? "" : d.to })}>
                      <ArrowLeftRight size={12} /> {d.out ? "Money out" : "Money in"}
                    </button>
                  </div>
                  {fee > 0 && (
                    <div className="quick-fields">
                      <small>Plus a {money(fee)} fee from the same account, as spending in</small>
                      <select className={d.feeCategory ? "" : "check"} value={d.feeCategory} aria-label="Category of the fee" onChange={(e) => edit(c.id, { feeCategory: e.target.value })}>
                        {!d.feeCategory && <option value="">Pick a category</option>}
                        {categories.filter((x) => !x.is_income).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    </div>
                  )}
                  {person && <small>{person.name} owes you {money(person.owed)}. {d.amount && d.amount < person.owed ? "The rest stays owed." : d.amount && d.amount > person.owed ? `The extra ${money(d.amount - person.owed)} becomes what you owe ${person.name}.` : "That settles it."}</small>}
                  {d.note && <small>{d.note}</small>}
                  {c.logged.map((l) => <small key={l} className="ask">Looks logged already: {l}. If it&apos;s the same, cross this out.</small>)}
                  {c.twins.map((t) => <small key={t} className="ask">Same amount as {t}: probably the same money. Add one and cross out the other.</small>)}
                  {errors[c.id] && <div className="form-error" role="alert"><AlertCircle size={15} /> {errors[c.id]}</div>}
                  <div className="inbox-buttons">
                    <button type="button" className="ghost-button" disabled={busy} onClick={dismiss} aria-label={`Cross out ${c.item}`}><X size={15} /> Not this</button>
                    <button type="button" className="primary-button" disabled={busy || Boolean(missing)} onClick={add}>{working === c.id && busy ? "Adding…" : missing ?? "Add"}</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {done.length > 0 && (
        <details className="extras inbox-done">
          <summary>Handled lately</summary>
          <ul className="list-logged">
            {done.map((x) => (
              <li key={x.id}>
                <span>{x.label}<small>{x.status === "added" ? "Added" : "Crossed out"} · {x.source === "phone" ? "notification" : "email"} of {x.when}</small></span>
                {x.undoable && <button type="button" className="chip-button" disabled={busy} onClick={() => run(x.id, () => restoreInboxAction(x.id), () => setToast(null))}>{x.status === "added" ? "Undo" : "Put back"}</button>}
              </li>
            ))}
          </ul>
          {Object.entries(errors).filter(([id, e]) => e && done.some((x) => x.id === Number(id))).map(([id, e]) => <div key={id} className="form-error" role="alert"><AlertCircle size={15} /> {e}</div>)}
        </details>
      )}

      {toast && (
        <div className="toast" role="status">
          {toast.text}
          <button type="button" className="toast-action" disabled={busy} onClick={() => run(toast.id, () => restoreInboxAction(toast.id), () => setToast(null))}>{toast.undo}</button>
          <button type="button" className="toast-action" aria-label="Close" onClick={() => setToast(null)}><X size={13} /></button>
        </div>
      )}
    </>
  );
}

/** A value to copy into the Gmail script or MacroDroid. */
export function CopyField({ label, value, secret = false }: { label: string; value: string; secret?: boolean }) {
  const [shown, setShown] = useState(!secret);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setShown(true); // select it by hand
    }
  };
  return (
    <div className="copy-field">
      <span>{label}</span>
      <input readOnly value={shown ? value : "•".repeat(Math.min(value.length, 24))} onFocus={(e) => shown && e.target.select()} aria-label={label} />
      {secret && <button type="button" className="icon-button subtle" onClick={() => setShown((s) => !s)} aria-label={shown ? "Hide" : "Show"}>{shown ? <EyeOff size={15} /> : <Eye size={15} />}</button>}
      <button type="button" className="chip-button" onClick={copy}>{copied ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy</>}</button>
    </div>
  );
}
