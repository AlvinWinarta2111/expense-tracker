"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { AlertCircle, ArrowRightLeft, Coins, Save } from "lucide-react";
import type { ActionResult } from "@/app/actions";
import type { Scan } from "@/components/scan";
import { ScanSheet } from "@/components/ScanSheet";
import { SplitBill } from "@/components/SplitBill";
import { safely, submitWith } from "@/components/submit";
import { toSplit } from "@/lib/claims";
import { currencyFor, formatCurrency } from "@/lib/format";
import type { ItemMemory } from "@/lib/quickadd";
import { resolveSplit, round2, type Share, type SplitState } from "@/lib/split";
import type { Account, AccountsState, Category, Entry } from "@/lib/types";

export type BudgetInfo = Record<number, { budget: number; spent: number }>;

/** Values to start a new entry with (from quick add, or "log again"). */
export type Draft = {
  item?: string;
  amount?: number | null;
  direction?: "Expense" | "Income";
  category_id?: number;
  account_id?: number | null;
  date?: string;
  note?: string;
  reimbursable?: boolean;
  split?: boolean;
  friends?: string[];
  payment?: "Card" | "Cash" | null; // yen
  paidBy?: string | null; // a friend paid for this (often how they pay you back)
  scan?: Scan; // a scanned bill, with who had what
};

type Props = {
  user: string;
  categories: Category[];
  accounts: AccountsState;
  today: string;
  action: (prev: ActionResult | null, form: FormData) => Promise<ActionResult>;
  entry?: Entry; // edit mode
  shares?: Share[]; // edit mode: what friends owe for this bill
  splittable?: boolean; // edit mode: false for the points part of a bill that's split on its main row
  draft?: Draft; // add mode
  submitLabel?: string;
  onDone?: (result: ActionResult) => void;
  onCancel?: () => void;
  budgetInfo?: BudgetInfo; // add mode: this month's budget per category, for the over-budget warning
  balances?: Record<number, number>; // add mode: current balance per account, to suggest a top-up
  people?: string[]; // friends you've split with before
  memory?: ItemMemory[]; // add mode: what you've logged before, to fill in category and account
  defaultAccountId?: number | null; // add mode: the account you usually pay with
};

export function AccountSelect({
  name,
  accounts,
  defaultValue,
  value,
  onChange,
  unassignedLabel = "Unassigned",
  allowUnassigned = true,
}: {
  name: string;
  accounts: Account[];
  defaultValue?: number | null;
  value?: string;
  onChange?: (v: string) => void;
  unassignedLabel?: string;
  allowUnassigned?: boolean;
}) {
  const controlled = value !== undefined;
  return (
    <select
      name={name}
      {...(controlled ? { value, onChange: (e) => onChange?.(e.target.value) } : { defaultValue: defaultValue == null ? "" : String(defaultValue) })}
    >
      {allowUnassigned && <option value="">{unassignedLabel}</option>}
      {accounts.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name}
          {a.kind === "points" ? " (points)" : ""}
        </option>
      ))}
    </select>
  );
}

const num = (s: string) => {
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const NO_SPLIT: SplitState = { mode: "even", included: true, mine: "", friends: [] };
/** A scanned bill becomes a split "by order", or no split when it was all yours. */
const splitOf = (s: Scan): SplitState => {
  const split = toSplit(s.bill.items, s.claims, s.people);
  return split.friends.length ? split : NO_SPLIT;
};

export function EntryForm({ user, categories, accounts, today, action, entry, shares, splittable = true, draft, submitLabel = "Save", onDone, onCancel, budgetInfo, balances, people = [], memory = [], defaultAccountId }: Props) {
  const [state, formAction, pending] = useActionState(safely(action), null);
  const formRef = useRef<HTMLFormElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const isJpy = user === "jpy";
  const symbol = currencyFor(user).symbol;

  // The hidden "Owed to me" account is only used by split bills and Settle up,
  // except when editing a row that already sits in it (so saving doesn't move it).
  const list = accounts.accounts.filter((a) => a.kind !== "receivable" || a.id === entry?.account_id);
  // An entry on an archived account keeps it, instead of quietly becoming "Unassigned" when you save.
  if (entry && entry.account_id !== null && !list.some((a) => a.id === entry.account_id)) {
    list.push({ id: entry.account_id, user_id: user, name: entry.account_name ?? "Archived account", kind: "bank", archived: true, sort_order: 999 });
  }
  const firstAccount = (list.find((a) => a.id === defaultAccountId) ?? list.find((a) => a.kind !== "points" && a.kind !== "savings") ?? list[0])?.id ?? null;
  const mainDefault = entry ? entry.account_id : draft?.account_id !== undefined ? draft.account_id : firstAccount;
  const pointsDefault = (list.find((a) => a.kind === "points") ?? list[0])?.id ?? null;
  const firstCategory = draft?.category_id ?? (categories.find((c) => !c.is_income) ?? categories[0])?.id ?? 0;

  const [item, setItem] = useState(entry?.item ?? draft?.item ?? "");
  const [categoryId, setCategoryId] = useState<number>(entry?.category_id ?? firstCategory);
  const cat = categories.find((c) => c.id === categoryId);
  const [direction, setDirection] = useState<"Expense" | "Income">(
    entry ? (entry.amount > 0 ? "Income" : "Expense") : draft?.direction ?? (cat?.is_income ? "Income" : "Expense"),
  );

  // Editing a split bill shows the full bill again, with your friends' parts filled in.
  const [amount, setAmount] = useState(entry ? String(round2(Math.abs(entry.amount) + (shares ?? []).reduce((t, x) => t + x.amount, 0))) : draft?.amount ? String(draft.amount) : "");
  const [split, setSplit] = useState<SplitState>(() =>
    shares?.length
      ? { ...NO_SPLIT, mode: "exact", friends: shares.map((x) => ({ name: x.name, value: String(x.amount), note: x.note })) }
      : draft?.scan
        ? splitOf(draft.scan)
        : { ...NO_SPLIT, friends: (draft?.friends ?? []).map((name) => ({ name, value: "" })) },
  );
  const [splitOpen, setSplitOpen] = useState(Boolean(shares?.length || draft?.split));
  // "A friend paid for this": no account pays; it goes against what they owe you (add mode only).
  const [paidByOn, setPaidByOn] = useState(Boolean(draft?.paidBy));
  const [paidBy, setPaidBy] = useState(draft?.paidBy ?? "");
  const [scan, setScan] = useState(draft?.scan);
  const [rescan, setRescan] = useState(false); // changing who had what
  const [cashback, setCashback] = useState("");
  const [points, setPoints] = useState("");
  const [mainAcc, setMainAcc] = useState(mainDefault == null ? "" : String(mainDefault));
  const [cbAcc, setCbAcc] = useState(pointsDefault == null ? "" : String(pointsDefault));
  const [ptAcc, setPtAcc] = useState(pointsDefault == null ? "" : String(pointsDefault));
  const [topup, setTopup] = useState("");
  const topupDefault = (list.find((a) => a.kind === "savings" && a.id !== mainDefault) ?? list.find((a) => a.kind === "bank" && a.id !== mainDefault) ?? list.find((a) => a.kind !== "points" && a.id !== mainDefault))?.id ?? null;
  const [topupAcc, setTopupAcc] = useState(topupDefault == null ? "" : String(topupDefault));
  // Category and account follow the item you type, until you pick them yourself.
  // A refund (type Income in a spending category) keeps its type when you change the category.
  const picked = useRef({ category: false, account: false, direction: direction === "Income" && !cat?.is_income });
  const categoryOf = useRef<{ Expense?: number; Income?: number }>({}); // to go back to when you switch the type back

  function chooseCategory(id: number) {
    setCategoryId(id);
    const c = categories.find((x) => x.id === id);
    // Type "Income" picked by hand + a spending category = a refund, so leave the type alone then.
    if (c && (c.is_income || !picked.current.direction)) setDirection(c.is_income ? "Income" : "Expense");
  }

  function chooseDirection(d: "Expense" | "Income") {
    picked.current.direction = true;
    setDirection(d);
    if (Boolean(cat?.is_income) === (d === "Income") || !cat) return; // the category already fits
    categoryOf.current[direction] = categoryId;
    const before = categories.find((x) => x.id === categoryOf.current[d] && x.is_income === (d === "Income"));
    setCategoryId((before ?? categories.find((x) => x.is_income === (d === "Income")) ?? cat).id);
  }

  function typeItem(text: string) {
    setItem(text);
    if (entry) return;
    const known = memory.find((m) => m.key === text.trim().replace(/\s+/g, " ").toLowerCase());
    if (!known) return;
    if (!picked.current.category && categories.some((c) => c.id === known.category_id)) chooseCategory(known.category_id);
    if (!picked.current.account && known.account_id !== null && list.some((a) => a.id === known.account_id)) setMainAcc(String(known.account_id));
  }

  // New entries start with the category you used last time (per user, on this device).
  const memoryKey = `ems:last:${user}`;
  useEffect(() => {
    if (entry || draft) return;
    try {
      const last = JSON.parse(localStorage.getItem(memoryKey) ?? "null") as { categoryId?: number } | null;
      const c = categories.find((x) => x.id === last?.categoryId);
      if (c) {
        setCategoryId(c.id);
        setDirection(c.is_income ? "Income" : "Expense");
      }
    } catch {
      // storage unavailable: keep defaults
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (state?.ok) {
      if (!entry) {
        try {
          localStorage.setItem(memoryKey, JSON.stringify({ categoryId }));
        } catch {
          // ignore
        }
        // Keep category, type and account for the next entry; clear the rest.
        formRef.current?.reset();
        picked.current = { category: false, account: false, direction: false };
        if (!cat?.is_income) setDirection("Expense"); // after a refund, the next entry is spending again
        setItem("");
        setAmount("");
        setCashback("");
        setPoints("");
        setTopup("");
        setSplit(NO_SPLIT);
        setSplitOpen(false);
        setPaidByOn(false);
        setPaidBy("");
        setScan(undefined);
      }
      onDone?.(state);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const pm = (entry?.payment_method ?? draft?.payment) === "Card" ? "Card" : "Cash";
  const showAccounts = accounts.ready;
  const isExpense = direction === "Expense";
  const hasAccounts = accounts.ready && list.length > 0; // splitting and paybacks move money through an account
  const friendPaid = paidByOn && !entry && isExpense && hasAccounts;
  const showExtras = accounts.ready && !entry && isExpense && !friendPaid;
  const showSplit = hasAccounts && isExpense && splittable && !entry?.counterparty && !friendPaid;
  const nameOf = (id: string) => list.find((a) => String(a.id) === id)?.name ?? "Unassigned";

  const gross = num(amount);
  const cb = num(cashback);
  const pt = num(points);
  const tp = num(topup);
  const tooManyPoints = pt > gross && gross > 0;
  const divided = showSplit ? resolveSplit(split, gross, round2(gross - pt)) : { shares: [], mine: gross, problem: null };
  const others = round2(divided.shares.reduce((t, x) => t + x.amount, 0));
  const mine = divided.mine;
  const topupSameAccount = tp > 0 && topupAcc === mainAcc;
  const topupNoTarget = tp > 0 && !mainAcc;
  // How much the paying account is short for its part of the bill (the rest is paid with points).
  const mainBalance = mainAcc && balances ? balances[Number(mainAcc)] ?? 0 : null;
  const shortfall = mainBalance !== null && gross > 0 ? Math.max(Math.round((gross - pt - mainBalance) * 100) / 100, 0) : 0;
  const budget = !entry && isExpense ? budgetInfo?.[categoryId] : undefined;
  const left = budget ? budget.budget - budget.spent : 0;
  const after = budget ? left - mine : 0;

  const typedItem = item.trim().toLowerCase();
  const suggestions = entry ? [] : memory.filter((m) => m.key !== typedItem && (!typedItem || m.key.startsWith(typedItem))).slice(0, 6);

  return (
    <>
    <form ref={formRef} onSubmit={submitWith(formAction)}>
      {entry && <input type="hidden" name="id" value={entry.id} />}
      {entry && <input type="hidden" name="shares_shown" value={shares?.length ?? 0} />}
      <input type="hidden" name="category_name" value={cat?.name ?? ""} />
      <div className="form-grid entry-grid">
        <div className="segmented wide span-2">
          {(["Expense", "Income"] as const).map((d) => (
            <label key={d}>
              <input
                type="radio"
                name="direction"
                value={d}
                checked={direction === d}
                onChange={() => chooseDirection(d)}
              />
              <span className={d === "Income" ? "income" : ""}>{d}</span>
            </label>
          ))}
        </div>
        <div className="field span-2">
          <label htmlFor="entry-item">Item</label>
          <input id="entry-item" name="item" value={item} onChange={(e) => typeItem(e.target.value)} placeholder="What was it?" required maxLength={200} autoComplete="off" />
          {suggestions.length > 0 && (
            <div className="chip-row tight">
              {suggestions.map((m) => (
                <button key={m.key} type="button" className="chip-button" onClick={() => { typeItem(m.item); amountRef.current?.focus(); }}>{m.item}</button>
              ))}
            </div>
          )}
        </div>
        <div className="field half">
          <label htmlFor="entry-amount">{isExpense ? "Amount (full bill)" : "Amount"}</label>
          <span className="amount-input">
            <em>{symbol}</em>
            <input id="entry-amount" ref={amountRef} name="amount" type="number" inputMode="decimal" min={0} step="any" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} required />
            {!isJpy && gross > 0 && gross < 10_000 && Number.isInteger(gross) && (
              <button type="button" className="zeros" title="Add three zeros" onClick={() => { setAmount(String(gross * 1000)); amountRef.current?.focus(); }}>000</button>
            )}
          </span>
        </div>
        <label className="field half">
          Date
          <input name="entry_date" type="date" defaultValue={entry?.entry_date ?? draft?.date ?? today} required />
        </label>
        <label className="field">
          Category
          <select name="category_id" value={categoryId} onChange={(e) => { picked.current.category = true; chooseCategory(Number(e.target.value)); }}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
        {friendPaid && (
          <label className="field">
            Who paid?
            <input name="paid_by" list="ems-paid-by" placeholder="Name" maxLength={60} value={paidBy} onChange={(e) => setPaidBy(e.target.value)} required />
            <datalist id="ems-paid-by">{people.map((p) => <option key={p} value={p} />)}</datalist>
          </label>
        )}
        {showAccounts && !friendPaid && (
          <label className="field">
            {isExpense ? "Paid from" : "Received into"}
            <AccountSelect name="account_id" accounts={list} value={mainAcc} onChange={(v) => { picked.current.account = true; setMainAcc(v); }} />
          </label>
        )}
        {isJpy && (
          <div className="field">
            Payment method
            <div className="segmented">
              {["Card", "Cash"].map((m) => (
                <label key={m}>
                  <input type="radio" name="payment_method" value={m} defaultChecked={m === pm} />
                  <span>{m}</span>
                </label>
              ))}
            </div>
          </div>
        )}
        <label className="field span-2">
          Note (optional)
          <input name="note" defaultValue={entry?.note ?? draft?.note ?? ""} maxLength={500} />
        </label>
      </div>

      {budget && (
        <div className={`budget-hint ${after < 0 ? "over" : left - mine < budget.budget * 0.2 ? "warn" : ""}`} role="status">
          {after < 0 ? (
            <>
              <b>Over budget:</b> this puts {cat?.name} {formatCurrency(-after, user)} over its {formatCurrency(budget.budget, user)} monthly budget
              {left > 0 ? ` (only ${formatCurrency(left, user)} left).` : " (already used up)."}
            </>
          ) : (
            <>
              <b>{cat?.name} budget:</b> {formatCurrency(Math.max(left, 0), user)} left of {formatCurrency(budget.budget, user)} this month
              {mine > 0 ? ` → ${formatCurrency(after, user)} after this.` : "."}
            </>
          )}
        </div>
      )}

      {!isExpense && cat && !cat.is_income && (
        <div className="budget-hint" role="status"><b>Money back into {cat.name}:</b> this lowers what you spent there. It isn&apos;t counted as income.</div>
      )}

      {showAccounts && !list.length && (
        <p className="form-hint">
          Tip: add your bank accounts, e-wallets and points wallets on the <Link href="/accounts">Accounts</Link> page to see where your money sits.
        </p>
      )}

      {showSplit && <SplitBill user={user} gross={gross} cashPart={round2(gross - pt)} state={split} onChange={setSplit} people={people} open={splitOpen} onToggle={setSplitOpen} onItems={scan && (() => setRescan(true))} />}

      {hasAccounts && isExpense && !entry && (
        <label className="check-card">
          <input type="checkbox" checked={paidByOn} onChange={(e) => setPaidByOn(e.target.checked)} />
          <span>
            <b>A friend paid for this</b>
            <small>{friendPaid && paidBy.trim() ? `No money leaves your accounts. It comes off what ${paidBy.trim()} owes you, or you'll owe them.` : "E.g. they paid you back by buying your food. No money leaves your accounts."}</small>
          </span>
        </label>
      )}

      {hasAccounts && isExpense && !entry?.counterparty && !friendPaid && (
        <label className="check-card">
          {entry?.reimbursed_by ? (
            <input type="checkbox" checked disabled readOnly />
          ) : (
            <input type="checkbox" name="reimbursable" defaultChecked={entry?.reimbursable ?? draft?.reimbursable ?? false} />
          )}
          <span>
            <b>The office pays this back (dinas)</b>
            <small>{entry?.reimbursed_by ? "Already paid back." : "Counts in your budget until they do."}</small>
          </span>
        </label>
      )}

      {showExtras && (
        <details className="extras">
          <summary><Coins size={15} /> Cashback &amp; points</summary>
          <div className="form-grid">
            <label className="field">
              Cashback earned
              <span className="amount-input">
                <em>{symbol}</em>
                <input name="cashback" type="number" inputMode="decimal" min={0} step="any" placeholder="0" value={cashback} onChange={(e) => setCashback(e.target.value)} />
              </span>
            </label>
            <label className="field">
              Cashback goes into
              <AccountSelect name="cashback_account_id" accounts={list} value={cbAcc} onChange={setCbAcc} allowUnassigned={false} />
            </label>
            <label className="field">
              Part paid with points
              <span className="amount-input">
                <em>{symbol}</em>
                <input name="points_used" type="number" inputMode="decimal" min={0} step="any" placeholder="0" value={points} onChange={(e) => setPoints(e.target.value)} />
              </span>
            </label>
            <label className="field">
              Points taken from
              <AccountSelect name="points_account_id" accounts={list} value={ptAcc} onChange={setPtAcc} allowUnassigned={false} />
            </label>
          </div>
          {!list.length ? (
            <p className="form-hint">Add a points wallet (e.g. Shopee Koin, GoPay Coins) on the <Link href="/accounts">Accounts</Link> page first.</p>
          ) : (
            <p className="form-hint">Enter the full bill above. Points are counted 1 point = {symbol} 1.</p>
          )}
        </details>
      )}

      {showExtras && list.length > 1 && (
        <details className="extras">
          <summary><ArrowRightLeft size={15} /> Top up first</summary>
          <div className="form-grid">
            <label className="field">
              Top up from
              <AccountSelect name="topup_account_id" accounts={list} value={topupAcc} onChange={setTopupAcc} allowUnassigned={false} />
            </label>
            <label className="field">
              Top-up amount
              <span className="amount-input">
                <em>{symbol}</em>
                <input name="topup_amount" type="number" inputMode="decimal" min={0} step="any" placeholder="0" value={topup} onChange={(e) => setTopup(e.target.value)} />
              </span>
            </label>
          </div>
          <p className="form-hint">
            For when you move money into {mainAcc ? nameOf(mainAcc) : "the paying account"} right before paying (e.g. bank → e-wallet). It&apos;s saved as a transfer, not spending.
            {mainBalance !== null && gross > 0 && (
              <>
                {" "}{nameOf(mainAcc)} has {formatCurrency(mainBalance, user)}
                {shortfall > 0 ? (
                  <>
                    , {formatCurrency(shortfall, user)} short.{" "}
                    <button type="button" className="link-button" onClick={() => setTopup(String(shortfall))}>Top up {formatCurrency(shortfall, user)}</button>
                    {" · "}
                    <button type="button" className="link-button" onClick={() => setTopup(String(gross - pt))}>Top up the full {formatCurrency(gross - pt, user)}</button>
                  </>
                ) : (
                  <>, enough for this bill.</>
                )}
              </>
            )}
          </p>
          {topupSameAccount && <p className="form-hint bad">Pick a different account than the one you paid from.</p>}
          {topupNoTarget && <p className="form-hint bad">Pick the account you paid from (above) so the top-up has somewhere to go.</p>}
        </details>
      )}

      {gross > 0 && (cb > 0 || pt > 0 || tp > 0 || others > 0) && (
        <div className={`split-summary ${tooManyPoints ? "bad" : ""}`}>
          {tooManyPoints ? (
            <>Points used can&apos;t be more than the bill.</>
          ) : (
            <>
              <div className="head">
                <span>{others > 0 ? "Your spending" : "Spending recorded"}</span>
                <b>{formatCurrency(Math.max(mine, 0), user)}</b>
              </div>
              {tp > 0 && (
                <div className="move"><span>Top up {nameOf(topupAcc)} → {nameOf(mainAcc)}</span><b>{formatCurrency(tp, user)}</b></div>
              )}
              {gross - pt > 0 && (
                <div><span>From {nameOf(mainAcc)}</span><b>−{formatCurrency(gross - pt, user)}</b></div>
              )}
              {pt > 0 && <div><span>From {nameOf(ptAcc)}</span><b>−{formatCurrency(pt, user)}</b></div>}
              {cb > 0 && <div className="in"><span>Cashback into {nameOf(cbAcc)}</span><b>+{formatCurrency(cb, user)}</b></div>}
              {divided.shares.filter((x) => x.amount > 0).map((x) => (
                <div key={x.name} className="move"><span>{x.name || "?"} owes you</span><b>{formatCurrency(x.amount, user)}</b></div>
              ))}
            </>
          )}
        </div>
      )}

      {state?.error && (
        <div className="form-error" role="alert"><AlertCircle size={15} /> {state.error}</div>
      )}

      <div className="form-actions">
        {onCancel && <button type="button" className="ghost-button" onClick={onCancel}>Cancel</button>}
        <button type="submit" className="primary-button" disabled={pending || tooManyPoints || topupSameAccount || topupNoTarget || Boolean(divided.problem)}>
          <Save size={15} /> {pending ? "Saving…" : submitLabel}
        </button>
      </div>
    </form>
    {/* Outside the form: its own fields and buttons mustn't submit this one. */}
    {rescan && scan && (
      <ScanSheet
        user={user}
        known={people}
        canSplit={hasAccounts}
        scan={scan}
        onClose={() => setRescan(false)}
        onDone={(s) => {
          if (s.bill.total !== scan.bill.total) setAmount(String(s.bill.total)); // otherwise keep what you typed
          setScan(s);
          setSplit(splitOf(s));
          setRescan(false);
        }}
      />
    )}
    </>
  );
}
