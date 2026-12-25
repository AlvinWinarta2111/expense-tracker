"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { AlertCircle, ArrowLeftRight, Check, CheckCircle2, Plus, Scale } from "lucide-react";
import { addManyAction, checkBalancesAction, closeCheckAction, deleteEntriesAction, patchEntryAction, transferAction, type ActionResult, type BalanceResult } from "@/app/actions";
import { Shell } from "@/components/Modal";
import { QuickAdd } from "@/components/QuickAdd";
import { attempt } from "@/components/submit";
import type { FormContext } from "@/lib/context";
import { currencyFor, formatCurrency, formatDate, formatNumber } from "@/lib/format";
import type { Clue, Fix } from "@/lib/gap";
import type { AccountBalance } from "@/lib/stats";
import type { AccountsState, Category } from "@/lib/types";

type Props = {
  user: string;
  rows: AccountBalance[];
  accounts: AccountsState;
  categories: Category[];
  context: FormContext;
  today: string;
  only?: number; // start with this account
  onClose: () => void;
  onDone: (msg: string) => void;
};

/** What you type in a balance box, with thousands separators as you go. */
function asTyped(text: string, user: string): string {
  const { decimal } = currencyFor(user);
  const [whole, ...rest] = text.replace(new RegExp(`[^\\d${decimal === "." ? "\\." : decimal}-]`, "g"), "").split(decimal);
  const digits = whole.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  return `${text.trim().startsWith("-") ? "-" : ""}${digits ? formatNumber(Number(digits), user, 0) : ""}${rest.length ? `${decimal}${rest.join("").replace(/\D/g, "").slice(0, 2)}` : ""}`;
}
function toNumber(text: string, user: string): number | null {
  const { thousands, decimal } = currencyFor(user);
  const n = Number(text.split(thousands).join("").replace(decimal, "."));
  return /\d/.test(text) && Number.isFinite(n) ? n : null;
}

function moveForm(from: number | string, to: number | string, amount: number, date: string): FormData {
  const form = new FormData();
  form.set("from_account_id", String(from));
  form.set("to_account_id", String(to));
  form.set("amount", String(amount));
  form.set("entry_date", date);
  return form;
}

/** Type what your bank shows. Matches are remembered; for a difference it looks for the cause, and you fix it here. */
export function BalanceCheck({ user, rows, accounts, categories, context, today, only, onClose, onDone }: Props) {
  const [all, setAll] = useState(!only);
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [results, setResults] = useState<BalanceResult[] | null>(null);
  const first = useRef<Record<number, number>>({}); // how far apart they were before you fixed anything
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const money = (n: number) => formatCurrency(n, user);
  const nameOf = (id: number) => rows.find((r) => r.account!.id === id)?.account!.name ?? "";
  const shown = rows.filter((r) => all || r.account!.id === only);
  const filled = rows.flatMap((r) => {
    const actual = toNumber(typed[r.account!.id] ?? "", user);
    return actual === null ? [] : [{ id: r.account!.id, actual }];
  });
  const apart = (results ?? []).filter((r) => r.gap);
  const match = (results ?? []).filter((r) => !r.gap);
  const names = (list: BalanceResult[]) => (list.length > 2 ? `${list.length} accounts` : list.map((r) => nameOf(r.id)).join(" and "));

  async function compare() {
    let answer: BalanceResult[] | undefined;
    const res = await attempt(async () => {
      const r = await checkBalancesAction(filled.map((x) => ({ ...x, found: first.current[x.id] })));
      answer = r.results;
      return r;
    });
    if (!res.ok || !answer) return setError(res.error ?? "Couldn't compare. Try again.");
    setError(null);
    for (const r of answer) first.current[r.id] ??= r.gap;
    if (answer.some((r) => r.gap)) return setResults(answer);
    onDone(answer.length === 1 ? `${nameOf(answer[0].id)} matches` : `${names(answer)} match`);
  }

  /** Does something about a difference, then compares again. */
  const fix = (run: () => Promise<ActionResult>) =>
    start(async () => {
      const res = await attempt(run);
      if (res.ok) await compare();
      else setError(res.error ?? "That didn't work. Try again.");
    });

  function finish() {
    start(async () => {
      const res = await attempt(() => closeCheckAction(apart.map((r) => ({ id: r.id, actual: r.actual, found: first.current[r.id], correct: false }))));
      if (res.ok) onDone(`Saved: ${names(apart)} still ${apart.length === 1 ? `${money(Math.abs(apart[0].gap))} apart` : "apart"}`);
      else setError(res.error ?? "Couldn't save. Try again.");
    });
  }

  const problem = error && <div className="form-error" role="alert"><AlertCircle size={15} /> {error}</div>;

  if (results)
    return (
      <Shell key="apart" kicker="Check balances" title="Not the same yet" onClose={onClose}>
        {match.length > 0 && <p className="check-ok"><CheckCircle2 size={15} /> {names(match)} {match.length === 1 ? "matches" : "match"}</p>}
        {apart.map((r) => (
          <Gap
            key={r.id}
            r={r}
            name={nameOf(r.id)}
            {...{ user, accounts, categories, context, today, busy, fix }}
            onCorrect={() => fix(() => closeCheckAction([{ id: r.id, actual: r.actual, found: first.current[r.id], correct: true }]))}
            onSaved={() => start(compare)}
          />
        ))}
        {problem}
        <div className="form-actions">
          <button type="button" className="ghost-button" disabled={busy} onClick={() => { setResults(null); setError(null); }}>Change the numbers</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={finish}>{busy ? "Working…" : "Leave it for now"}</button>
        </div>
      </Shell>
    );

  return (
    <Shell kicker="Check balances" title={only && !all ? nameOf(only) : "What do your apps show?"} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (filled.length && !busy) start(compare); }}>
        <ul className="check-list">
          {shown.map(({ account, balance }) => {
            const { id, name, kind } = account!;
            const actual = toNumber(typed[id] ?? "", user);
            const gap = actual === null ? null : Math.round((actual - balance) * 100) / 100;
            return (
              <li key={id}>
                <span className="recent-copy">
                  <b>{name}</b>
                  {gap === null ? <small>{money(balance)} here</small> : <small className={gap ? "ask" : "good"}>{gap ? `${money(Math.abs(gap))} ${gap > 0 ? "more" : "less"} than here` : "The same"}</small>}
                </span>
                <span className="amount-input">
                  <em>{currencyFor(user).symbol}</em>
                  <input value={typed[id] ?? ""} onChange={(e) => setTyped((t) => ({ ...t, [id]: asTyped(e.target.value, user) }))} inputMode={kind === "credit" ? "text" : "decimal"} autoComplete="off" autoFocus={id === only} placeholder="0" aria-label={`What ${name} shows`} />
                </span>
                <button type="button" className={`check-same ${gap === 0 ? "on" : ""}`} aria-label={`${name} shows the same`} title="It shows the same" onClick={() => setTyped((t) => ({ ...t, [id]: gap === 0 ? "" : asTyped(formatNumber(balance, user), user) }))}><Check size={16} /></button>
              </li>
            );
          })}
        </ul>
        <p className="form-hint">Leave out what you&apos;re not checking now. Tap <Check size={12} /> when your app shows the same amount.</p>
        {problem}
        <div className="form-actions">
          {!all && rows.length > 1 && <button type="button" className="ghost-button" onClick={() => setAll(true)}>All accounts</button>}
          <button type="submit" className="primary-button" disabled={!filled.length || busy}><Scale size={15} /> {busy ? "Comparing…" : "Compare"}</button>
        </div>
      </form>
    </Shell>
  );
}

type GapProps = Pick<Props, "user" | "accounts" | "categories" | "context" | "today"> & {
  r: BalanceResult;
  name: string;
  busy: boolean;
  fix: (run: () => Promise<ActionResult>) => void;
  onCorrect: () => void;
  onSaved: () => void;
};

/** One account that's off: what could explain it, and ways to put it right. */
function Gap({ r, name, user, accounts, categories, context, today, busy, fix, onCorrect, onSaved }: GapProps) {
  const [tool, setTool] = useState<"add" | "move" | null>(null);
  const money = (n: number) => formatCurrency(n, user);
  const more = r.gap > 0;
  const others = accounts.accounts.filter((a) => a.id !== r.id && a.kind !== "receivable");
  const [other, setOther] = useState(String(others[0]?.id ?? ""));
  const [amount, setAmount] = useState("");
  useEffect(() => setAmount(asTyped(formatNumber(Math.abs(r.gap), user), user)), [r.gap, user]);
  const moved = toNumber(amount, user);

  const move = () => fix(() => transferAction(null, more ? moveForm(other, r.id, moved!, today) : moveForm(r.id, other, moved!, today)));

  // Whatever you usually pay with, what's missing here went through this account.
  const here = { ...context, defaultAccountId: r.id, memory: context.memory.map((m) => ({ ...m, account_id: r.id })) };

  return (
    <section className="gap-card">
      <div className="gap-head"><b>{name}</b><span className="amount">{more ? "+" : "−"}{money(Math.abs(r.gap))}</span></div>
      <p className="form-hint">
        It shows {money(r.actual)}, your entries add up to {money(r.counted)}.
        {r.last && ` They were the same on ${formatDate(r.last).replace(/ \d{4}$/, "")}, ${r.logged ? `and you logged ${r.logged === 1 ? "one entry" : `${r.logged} entries`} on it since` : "and nothing was logged on it since"}.`}
        {!r.clues.length && (more ? ` ${r.logged ? "No single entry explains it: money" : "Money"} came in that isn't logged${r.logged ? ", or something was logged that didn't leave this account" : ""}.` : ` ${r.logged ? "No single entry explains it, so something" : "Something"} you paid for is probably missing.`)}
      </p>
      {r.clues.length > 0 && <ul className="clue-list">{r.clues.map((c, i) => <ClueRow key={i} clue={c} {...{ user, accounts, categories, today, busy, fix }} account={r.id} />)}</ul>}
      <div className="chip-row">
        <button type="button" className="chip-button" aria-pressed={tool === "add"} onClick={() => setTool(tool === "add" ? null : "add")}><Plus size={13} /> Add what&apos;s missing</button>
        {others.length > 0 && <button type="button" className="chip-button" aria-pressed={tool === "move"} onClick={() => setTool(tool === "move" ? null : "move")}><ArrowLeftRight size={13} /> {more ? "Came from another account" : "Went to another account"}</button>}
        <button type="button" className="chip-button" disabled={busy} onClick={onCorrect}><Scale size={13} /> Just correct it</button>
      </div>
      {tool === "add" && <QuickAdd user={user} categories={categories} accounts={accounts} today={today} context={here} hint={more ? "+ interest 1.250, + cashback 5k" : "kopi 18k, parkir 5k kemarin"} onSaved={onSaved} />}
      {tool === "move" && (
        <div className="gap-move">
          <select value={other} onChange={(e) => setOther(e.target.value)} aria-label={more ? "Which account it came from" : "Which account it went to"}>{others.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          <span className="amount-input"><em>{currencyFor(user).symbol}</em><input value={amount} onChange={(e) => setAmount(asTyped(e.target.value, user))} inputMode="decimal" aria-label="Amount moved" /></span>
          <button type="button" className="secondary-button" disabled={busy || !moved || moved < 0} onClick={move}>Add</button>
        </div>
      )}
    </section>
  );
}

function ClueRow({ clue, account, user, accounts, categories, today, busy, fix }: Pick<GapProps, "user" | "accounts" | "categories" | "today" | "busy" | "fix"> & { clue: Clue; account: number }) {
  const [asking, setAsking] = useState(false);
  const f: Fix = clue.fix;
  const nameOf = (id: number) => accounts.accounts.find((a) => a.id === id)?.name ?? "";
  const remove = (id: number) => fix(() => deleteEntriesAction([id]));
  const add = (x: Extract<Fix, { do: "add" }>) => {
    const spending = categories.filter((c) => !c.is_income);
    const category = x.category_id ?? (x.moneyIn ? categories.find((c) => c.is_income) : spending.find((c) => /living|admin|fee|bank/i.test(c.name)) ?? spending[0])?.id;
    fix(() => addManyAction([[["item", x.item], ["entry_date", "today"], ["category_id", String(category)], ["direction", x.moneyIn ? "Income" : "Expense"], ["amount", String(x.amount)], ["account_id", String(account)]]]));
  };
  const transfer = (x: Extract<Fix, { do: "transfer" }>) => fix(() => transferAction(null, moveForm(x.from, x.to, x.amount, today)));

  return (
    <li>
      <span className="recent-copy"><b>{clue.title}</b><small>{clue.why}</small></span>
      {f.do === "open" ? (
        <Link className="chip-button strong" href={f.href}>Open</Link>
      ) : asking ? null : (
        <button
          type="button"
          className="chip-button strong"
          disabled={busy}
          onClick={() => (f.do === "delete" || (f.do === "move" && f.to === null) ? setAsking(true) : f.do === "move" ? fix(() => patchEntryAction(f.id, { account_id: f.to! })) : f.do === "amount" ? fix(() => patchEntryAction(f.id, { amount: f.amount })) : f.do === "add" ? add(f) : transfer(f))}
        >
          {f.do === "delete" ? "Delete one" : f.do === "move" ? (f.to === null ? "Yes, this one" : `Move to ${nameOf(f.to)}`) : f.do === "amount" ? `Make it ${formatCurrency(Math.abs(f.amount), user)}` : f.do === "add" ? "Add it" : "Add this move"}
        </button>
      )}
      {asking && (f.do === "delete" || f.do === "move") && (
        <div className="chip-row tight">
          {f.do === "move" && accounts.accounts.filter((a) => a.id !== account && a.kind !== "receivable").map((a) => <button key={a.id} type="button" className="chip-button" disabled={busy} onClick={() => fix(() => patchEntryAction(f.id, { account_id: a.id }))}>{a.name}</button>)}
          <button type="button" className="chip-button strong" disabled={busy} onClick={() => remove(f.id)}>{f.do === "move" ? "It never happened, delete it" : "Yes, delete it"}</button>
          <button type="button" className="chip-button" onClick={() => setAsking(false)}>Cancel</button>
        </div>
      )}
    </li>
  );
}
