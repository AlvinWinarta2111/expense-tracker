"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { AlertCircle, ArrowRightLeft, Coins, HandCoins, Plus, Save, X } from "lucide-react";
import type { ActionResult } from "@/app/actions";
import { currencyFor, formatCurrency } from "@/lib/format";
import { evenShare, round2 } from "@/lib/split";
import type { Account, AccountsState, Category, Entry } from "@/lib/types";

export type BudgetInfo = Record<number, { budget: number; spent: number }>;

type Props = {
  user: string;
  categories: Category[];
  accounts: AccountsState;
  today: string;
  action: (prev: ActionResult | null, form: FormData) => Promise<ActionResult>;
  entry?: Entry; // edit mode
  submitLabel?: string;
  onDone?: (result: ActionResult) => void;
  onCancel?: () => void;
  budgetInfo?: BudgetInfo; // add mode: this month's budget per category, for the over-budget warning
  balances?: Record<number, number>; // add mode: current balance per account, to suggest a top-up
  people?: string[]; // add mode: names you've paid for before, for autocomplete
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

export function EntryForm({ user, categories, accounts, today, action, entry, submitLabel = "Save", onDone, onCancel, budgetInfo, balances, people = [] }: Props) {
  const [state, formAction, pending] = useActionState(action, null);
  const formRef = useRef<HTMLFormElement>(null);
  const isJpy = user === "jpy";
  const symbol = currencyFor(user).symbol;

  // The hidden "Owed to me" account is only used by "Paid for others" and Settle up,
  // except when editing a row that already sits in it (so saving doesn't move it).
  const list = accounts.accounts.filter((a) => a.kind !== "receivable" || a.id === entry?.account_id);
  const mainDefault = entry ? entry.account_id : (list.find((a) => a.kind !== "points") ?? list[0])?.id ?? null;
  const pointsDefault = (list.find((a) => a.kind === "points") ?? list[0])?.id ?? null;

  const [categoryId, setCategoryId] = useState<number>(entry?.category_id ?? categories[0]?.id ?? 0);
  const cat = categories.find((c) => c.id === categoryId);
  const [direction, setDirection] = useState<"Expense" | "Income">(
    entry ? (entry.amount > 0 ? "Income" : "Expense") : cat?.is_income ? "Income" : "Expense",
  );

  // Controlled only for the live split summary.
  const [amount, setAmount] = useState(entry ? String(Math.abs(entry.amount)) : "");
  const [cashback, setCashback] = useState("");
  const [points, setPoints] = useState("");
  const [mainAcc, setMainAcc] = useState(mainDefault == null ? "" : String(mainDefault));
  const [cbAcc, setCbAcc] = useState(pointsDefault == null ? "" : String(pointsDefault));
  const [ptAcc, setPtAcc] = useState(pointsDefault == null ? "" : String(pointsDefault));
  const [topup, setTopup] = useState("");
  const topupDefault = (list.find((a) => a.kind === "bank" && a.id !== mainDefault) ?? list.find((a) => a.kind !== "points" && a.id !== mainDefault))?.id ?? null;
  const [topupAcc, setTopupAcc] = useState(topupDefault == null ? "" : String(topupDefault));
  const [shares, setShares] = useState<{ name: string; amount: string }[]>([]);

  // New entries start with the category and account you used last time (per user, on this device).
  const memoryKey = `ems:last:${user}`;
  useEffect(() => {
    if (entry) return;
    try {
      const last = JSON.parse(localStorage.getItem(memoryKey) ?? "null") as { categoryId?: number; accountId?: string } | null;
      const c = categories.find((x) => x.id === last?.categoryId);
      if (c) {
        setCategoryId(c.id);
        setDirection(c.is_income ? "Income" : "Expense");
      }
      if (last?.accountId !== undefined && (last.accountId === "" || list.some((a) => String(a.id) === last.accountId))) setMainAcc(last.accountId);
    } catch {
      // storage unavailable: keep defaults
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (state?.ok) {
      if (!entry) {
        try {
          localStorage.setItem(memoryKey, JSON.stringify({ categoryId, accountId: mainAcc }));
        } catch {
          // ignore
        }
        // Keep category, type and account for the next entry; clear the rest.
        formRef.current?.reset();
        setAmount("");
        setCashback("");
        setPoints("");
        setTopup("");
        setShares([]);
      }
      onDone?.(state);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const pm = entry?.payment_method === "Card" ? "Card" : "Cash";
  const showAccounts = accounts.ready;
  const showExtras = accounts.ready && !entry && direction === "Expense";
  const nameOf = (id: string) => list.find((a) => String(a.id) === id)?.name ?? "Unassigned";

  const gross = num(amount);
  const cb = num(cashback);
  const pt = num(points);
  const tp = num(topup);
  const tooManyPoints = pt > gross && gross > 0;
  const decimals = 0; // rupiah and yen shares are split in whole units
  const named = shares.filter((s) => s.name.trim() || s.amount.trim());
  const others = round2(named.reduce((t, s) => t + num(s.amount), 0));
  const mine = round2(gross - others);
  const sharesTooBig = others > 0 && others > round2(gross - pt) + 0.004;
  const shareMissingName = named.some((s) => !s.name.trim() && num(s.amount) > 0);
  const topupSameAccount = tp > 0 && topupAcc === mainAcc;
  const topupNoTarget = tp > 0 && !mainAcc;
  // How much the paying account is short for its part of the bill (the rest is paid with points).
  const mainBalance = mainAcc && balances ? balances[Number(mainAcc)] ?? 0 : null;
  const shortfall = mainBalance !== null && gross > 0 ? Math.max(Math.round((gross - pt - mainBalance) * 100) / 100, 0) : 0;
  const budget = !entry && direction === "Expense" ? budgetInfo?.[categoryId] : undefined;
  const left = budget ? budget.budget - budget.spent : 0;
  const after = budget ? left - mine : 0;

  return (
    <form ref={formRef} action={formAction}>
      {entry && <input type="hidden" name="id" value={entry.id} />}
      <input type="hidden" name="category_name" value={cat?.name ?? ""} />
      <div className="form-grid">
        <label className="field span-2">
          Item
          <input name="item" defaultValue={entry?.item ?? ""} placeholder="e.g. Groceries at Superindo" required maxLength={200} />
        </label>
        <label className="field">
          Date
          <input name="entry_date" type="date" defaultValue={entry?.entry_date ?? today} required />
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
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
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
        <label className="field">
          {direction === "Expense" ? "Amount (full bill)" : "Amount"}
          <span className="amount-input">
            <em>{symbol}</em>
            <input name="amount" type="number" inputMode="decimal" min={0} step="any" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          </span>
        </label>
        {showAccounts && (
          <label className="field">
            {direction === "Expense" ? "Paid from" : "Received into"}
            <AccountSelect name="account_id" accounts={list} value={mainAcc} onChange={setMainAcc} />
          </label>
        )}
        <label className="field span-2">
          Note (optional)
          <input name="note" defaultValue={entry?.note ?? ""} maxLength={500} />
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

      {showAccounts && !list.length && (
        <p className="form-hint">
          Tip: add your bank accounts, e-wallets and points wallets on the <Link href="/accounts">Accounts</Link> page to see where your money sits.
        </p>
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

      {showExtras && (
        <details className="extras" onToggle={(e) => { if (e.currentTarget.open && !shares.length) setShares([{ name: "", amount: "" }]); }}>
          <summary><HandCoins size={15} /> Paid for others</summary>
          <datalist id="ems-people">
            {people.map((p) => <option key={p} value={p} />)}
          </datalist>
          {shares.map((s, i) => (
            <div key={i} className="share-row">
              <input name="share_name" list="ems-people" placeholder="Who (e.g. Daniel)" maxLength={60} value={s.name} onChange={(e) => setShares(shares.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} aria-label="Friend's name" />
              <span className="amount-input">
                <em>{symbol}</em>
                <input name="share_amount" type="number" inputMode="decimal" min={0} step="any" placeholder="Their share" value={s.amount} onChange={(e) => setShares(shares.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} aria-label="Their share" />
              </span>
              <button type="button" className="icon-button" title="Remove" aria-label="Remove" onClick={() => setShares(shares.filter((_, j) => j !== i))}><X size={14} /></button>
            </div>
          ))}
          <div className="share-actions">
            <button type="button" className="secondary-button" onClick={() => setShares([...shares, { name: "", amount: "" }])}><Plus size={14} /> Add person</button>
            {shares.length > 0 && gross > 0 && (
              <button type="button" className="link-button" onClick={() => setShares(shares.map((x) => ({ ...x, amount: String(evenShare(gross, shares.length, decimals)) })))}>
                Split evenly with me ({shares.length + 1} people)
              </button>
            )}
            {shares.length === 1 && gross > 0 && (
              <button type="button" className="link-button" onClick={() => setShares([{ ...shares[0], amount: String(round2(gross - pt)) }])}>
                All of it was for them
              </button>
            )}
          </div>
          <p className="form-hint">
            Enter the full bill above and each person&apos;s share here. Only your part counts as spending; their shares go to <b>Owed to me</b> until they pay you back (Accounts → Settle up).
          </p>
          {sharesTooBig && <p className="form-hint bad">Their shares add up to more than {pt > 0 ? "the part you paid from the account" : "the bill"}.</p>}
          {shareMissingName && <p className="form-hint bad">Give each share a name.</p>}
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
              {named.filter((s) => num(s.amount) > 0).map((s, i) => (
                <div key={i} className="move"><span>{s.name.trim() || "?"} owes you</span><b>{formatCurrency(num(s.amount), user)}</b></div>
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
        <button type="submit" className="primary-button" disabled={pending || tooManyPoints || topupSameAccount || topupNoTarget || sharesTooBig || shareMissingName}>
          <Save size={15} /> {pending ? "Saving…" : submitLabel}
        </button>
      </div>
    </form>
  );
}
