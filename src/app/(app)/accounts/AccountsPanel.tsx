"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, Banknote, Coins, CreditCard, HandCoins, Landmark, Pencil, Plus, Scale, Smartphone, Archive, HelpCircle } from "lucide-react";
import { adjustBalanceAction, createAccountAction, settleUpAction, transferAction, updateAccountAction } from "@/app/actions";
import { AccountSelect } from "@/components/EntryForm";
import { ErrorLine, Shell, useDone } from "@/components/Modal";
import { ACCOUNT_KINDS, ACCOUNT_KIND_COLORS, accountKindLabel, currencyFor, formatCurrency, formatDate } from "@/lib/format";
import type { AccountBalance } from "@/lib/stats";
import { planSettle, type PersonBalance } from "@/lib/split";
import type { Account, AccountKind, Category } from "@/lib/types";

const KIND_ICON: Record<AccountKind, React.ComponentType<{ size?: number }>> = {
  bank: Landmark,
  ewallet: Smartphone,
  cash: Banknote,
  points: Coins,
  credit: CreditCard,
  receivable: HandCoins,
};

type Transfer = { id: number; item: string; date: string; amount: number; note: string | null };
type Props = {
  user: string;
  rows: AccountBalance[];
  unassigned: AccountBalance;
  today: string;
  monthName: string;
  transfers: Transfer[];
  feeCategories: Category[];
  people: PersonBalance[]; // who owes you (or you owe), from "Paid for others"
  owedTotal: number;
  spendCategories: Category[];
};

type Modal =
  | { type: "new" }
  | { type: "transfer"; from?: string; to?: string }
  | { type: "edit"; account: Account; balance: number }
  | { type: "adjust"; account: Account; balance: number }
  | { type: "settle"; person: PersonBalance }
  | null;

export function AccountsPanel({ user, rows, unassigned, today, monthName, transfers, feeCategories, people, owedTotal, spendCategories }: Props) {
  const router = useRouter();
  const [modal, setModal] = useState<Modal>(null);
  const [toast, setToast] = useState<string | null>(null);
  const accounts = rows.map((r) => r.account!) as Account[];
  const hasUnassigned = Math.abs(unassigned.balance) > 0.004;

  function done(msg?: string) {
    setModal(null);
    router.refresh();
    if (msg) {
      setToast(msg);
      setTimeout(() => setToast(null), 2600);
    }
  }

  return (
    <>
      <section className="panel" style={{ marginBottom: 19 }}>
        <div className="panel-heading">
          <div>
            <div className="section-kicker">Balances</div>
            <h2>Your accounts</h2>
          </div>
          <div className="top-actions" style={{ paddingTop: 0 }}>
            <button className="secondary-button" disabled={!accounts.length} onClick={() => setModal({ type: "transfer" })}>
              <ArrowLeftRight size={15} /> Transfer
            </button>
            <button className="primary-button" onClick={() => setModal({ type: "new" })}>
              <Plus size={16} /> New account
            </button>
          </div>
        </div>

        {!accounts.length ? (
          <div className="empty-state">
            <div className="empty-icon"><Landmark size={21} /></div>
            <h3>Add your first account</h3>
            <p>Start with where your money actually is: e.g. BCA, Jago, GoPay, cash, and a points wallet like Shopee Koin. Enter today&apos;s real balance for each.</p>
            <button className="primary-button" onClick={() => setModal({ type: "new" })}><Plus size={16} /> New account</button>
          </div>
        ) : (
          <div className="account-grid">
            {rows.map((r) => {
              const a = r.account!;
              const Icon = KIND_ICON[a.kind] ?? Landmark;
              return (
                <div key={a.id} className="account-card">
                  <div className="account-top">
                    <span className="account-icon" style={{ background: `${ACCOUNT_KIND_COLORS[a.kind]}1f`, color: ACCOUNT_KIND_COLORS[a.kind] }}><Icon size={16} /></span>
                    <span className="account-name">
                      <b>{a.name}</b>
                      <small>{accountKindLabel(a.kind)}</small>
                    </span>
                    <button className="icon-button" title="Adjust balance to match your bank/app" onClick={() => setModal({ type: "adjust", account: a, balance: r.balance })}><Scale size={14} /></button>
                    <button className="icon-button" title="Edit account" onClick={() => setModal({ type: "edit", account: a, balance: r.balance })}><Pencil size={14} /></button>
                  </div>
                  <div className={`account-balance ${r.balance < 0 ? "neg" : ""}`}>{formatCurrency(r.balance, user)}</div>
                  <div className="account-flow">
                    <span>{monthName}</span>
                    <span className="flows">
                      <span className="in">in +{formatCurrency(r.monthIn, user)}</span>
                      <span>out −{formatCurrency(r.monthOut, user)}</span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {hasUnassigned && (
          <div className="unassigned-bar">
            <HelpCircle size={16} />
            <div>
              <b>Unassigned: {formatCurrency(unassigned.balance, user)}</b>
              <span>
                Entries logged before accounts existed (or without one). {unassigned.balance > 0
                  ? "Move it into the accounts where the money really is."
                  : "Negative means your accounts hold more than you've logged; the gap is untracked income or a starting balance."}
              </span>
            </div>
            {accounts.length > 0 && (
              <button className="secondary-button" onClick={() => setModal({ type: "transfer", from: "", to: String(accounts[0].id) })}>
                Assign to account
              </button>
            )}
          </div>
        )}
      </section>

      <section className="panel" style={{ marginBottom: 19 }}>
        <div className="panel-heading">
          <div>
            <div className="section-kicker">Paid for others · {formatCurrency(owedTotal, user)} in total</div>
            <h2>Owed to me</h2>
          </div>
          <Link className="secondary-button" href="/add"><HandCoins size={15} /> Paid for someone</Link>
        </div>
        {people.length ? (
          <ul className="owed-list">
            {people.map((p) => (
              <li key={p.key} className="owed-row">
                <span>
                  <b>{p.name}</b>
                  <small>{p.balance > 0 ? "owes you" : "you owe them (they paid extra)"} · last {formatDate(p.lastDate)}</small>
                </span>
                <span className={`amount ${p.balance > 0 ? "pos" : "neg-owe"}`}>{formatCurrency(Math.abs(p.balance), user)}</span>
                <button className="primary-button" onClick={() => setModal({ type: "settle", person: p })}>Settle up</button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="panel-body muted" style={{ fontSize: 12, margin: 0 }}>
            Nobody owes you anything. When you pay a bill that includes friends&apos; shares, add them under <b>Paid for others</b> on the New entry form. Only your part counts as spending.
          </p>
        )}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <div className="section-kicker">Moves between accounts</div>
            <h2>Recent transfers</h2>
          </div>
        </div>
        {transfers.length ? (
          <div className="recent-list">
            {transfers.map((t) => (
              <div key={t.id} className="recent-row">
                <span className="recent-icon" style={{ background: "#8A8A84" }}><ArrowLeftRight size={13} /></span>
                <span className="recent-copy">
                  <b>{t.item.replace(/^Transfer · /, "")}</b>
                  <small>{formatDate(t.date)}{t.note ? ` · ${t.note}` : ""}</small>
                </span>
                <span className="amount neg">{formatCurrency(t.amount, user)}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="panel-body muted" style={{ fontSize: 12, margin: 0 }}>No transfers yet. Top-ups (BCA → GoPay) and moves between banks go here, not in spending.</p>
        )}
      </section>

      {modal?.type === "new" && <NewAccountModal user={user} today={today} onClose={() => setModal(null)} onDone={done} />}
      {modal?.type === "transfer" && (
        <TransferModal user={user} accounts={accounts} feeCategories={feeCategories} today={today} from={modal.from} to={modal.to} onClose={() => setModal(null)} onDone={done} />
      )}
      {modal?.type === "adjust" && <AdjustModal user={user} account={modal.account} balance={modal.balance} today={today} onClose={() => setModal(null)} onDone={done} />}
      {modal?.type === "settle" && (
        <SettleModal user={user} person={modal.person} accounts={accounts} categories={spendCategories} today={today} onClose={() => setModal(null)} onDone={done} />
      )}
      {modal?.type === "edit" && <EditAccountModal user={user} account={modal.account} balance={modal.balance} onClose={() => setModal(null)} onDone={done} />}

      {toast && <div className="toast">{toast}</div>}
    </>
  );
}

// ---------- modals ----------

function NewAccountModal({ user, today, onClose, onDone }: { user: string; today: string; onClose: () => void; onDone: (m?: string) => void }) {
  const [state, action, pending] = useActionState(createAccountAction, null);
  const [kind, setKind] = useState<AccountKind>("bank");
  useDone(state, onDone);
  const symbol = currencyFor(user).symbol;
  return (
    <Shell kicker="New account" title="Add an account" onClose={onClose}>
      <form action={action}>
        <div className="form-grid">
          <label className="field span-2">
            Name
            <input name="name" placeholder={kind === "points" ? "e.g. Shopee Koin" : "e.g. BCA"} required maxLength={40} autoFocus />
          </label>
          <label className="field">
            Type
            <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as AccountKind)}>
              {ACCOUNT_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </select>
          </label>
          <label className="field">
            Balance as of
            <input name="entry_date" type="date" defaultValue={today} />
          </label>
          <label className="field span-2">
            {kind === "points" ? "Points you have now" : kind === "credit" ? "Amount owed now (as a negative number)" : "Balance right now"}
            <span className="amount-input">
              <em>{symbol}</em>
              <input name="starting_balance" type="number" step="any" placeholder="0" />
            </span>
          </label>
        </div>
        <p className="form-hint">
          The starting balance isn&apos;t counted as income. If you have older entries without an account (&quot;Unassigned&quot;), it&apos;s taken from those first so nothing is counted twice.
          {kind === "points" ? ` Points are counted 1 point = ${symbol} 1.` : ""}
        </p>
        <ErrorLine state={state} />
        <div className="form-actions">
          <button type="button" className="ghost-button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-button" disabled={pending}><Plus size={15} /> {pending ? "Adding…" : "Add account"}</button>
        </div>
      </form>
    </Shell>
  );
}

function TransferModal({
  user,
  accounts,
  feeCategories,
  today,
  from,
  to,
  onClose,
  onDone,
}: {
  user: string;
  accounts: Account[];
  feeCategories: Category[];
  today: string;
  from?: string;
  to?: string;
  onClose: () => void;
  onDone: (m?: string) => void;
}) {
  const [state, action, pending] = useActionState(transferAction, null);
  useDone(state, onDone);
  const [fromV, setFromV] = useState(from ?? String(accounts[0]?.id ?? ""));
  const [toV, setToV] = useState(to ?? String(accounts[1]?.id ?? ""));
  const symbol = currencyFor(user).symbol;
  return (
    <Shell kicker="Transfer" title="Move money between accounts" onClose={onClose}>
      <form action={action}>
        <div className="form-grid">
          <label className="field">
            From
            <AccountSelect name="from_account_id" accounts={accounts} value={fromV} onChange={setFromV} />
          </label>
          <label className="field">
            To
            <AccountSelect name="to_account_id" accounts={accounts} value={toV} onChange={setToV} />
          </label>
          <label className="field">
            Amount
            <span className="amount-input">
              <em>{symbol}</em>
              <input name="amount" type="number" min={0} step="any" placeholder="0" required autoFocus />
            </span>
          </label>
          <label className="field">
            Date
            <input name="entry_date" type="date" defaultValue={today} required />
          </label>
          <label className="field span-2">
            Note (optional)
            <input name="note" maxLength={200} placeholder="e.g. Top up GoPay" />
          </label>
          <label className="field">
            Admin / top-up fee (optional)
            <span className="amount-input">
              <em>{symbol}</em>
              <input name="fee" type="number" min={0} step="any" placeholder="0" />
            </span>
          </label>
          <label className="field">
            Fee category
            <select name="fee_category_id" defaultValue={(feeCategories.find((c) => /living|admin|fee|bank/i.test(c.name)) ?? feeCategories[0])?.id}>
              {feeCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        </div>
        <p className="form-hint">The transfer itself isn&apos;t income or spending. The fee is counted as spending from the &quot;From&quot; account.</p>
        <ErrorLine state={state} />
        <div className="form-actions">
          <button type="button" className="ghost-button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-button" disabled={pending || fromV === toV}>
            <ArrowLeftRight size={15} /> {pending ? "Saving…" : "Save transfer"}
          </button>
        </div>
      </form>
    </Shell>
  );
}

function EditAccountModal({ user, account, balance, onClose, onDone }: { user: string; account: Account; balance: number; onClose: () => void; onDone: (m?: string) => void }) {
  const [state, action, pending] = useActionState(updateAccountAction, null);
  useDone(state, onDone);
  const canArchive = Math.abs(balance) < 0.005;
  return (
    <Shell kicker="Edit account" title={account.name} onClose={onClose}>
      <form action={action}>
        <input type="hidden" name="id" value={account.id} />
        <div className="form-grid">
          <label className="field">
            Name
            <input name="name" defaultValue={account.name} required maxLength={40} />
          </label>
          <label className="field">
            Type
            <select name="kind" defaultValue={account.kind}>
              {ACCOUNT_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </select>
          </label>
        </div>
        <p className="form-hint">
          Current balance {formatCurrency(balance, user)}.{" "}
          {canArchive ? "You can archive this account; its history stays in your entries." : "To archive it, transfer the balance out first."}
        </p>
        <ErrorLine state={state} />
        <div className="form-actions">
          <button type="submit" name="archive" value="1" className="ghost-button" formNoValidate disabled={pending || !canArchive} style={{ marginRight: "auto" }}>
            <Archive size={14} /> Archive
          </button>
          <button type="button" className="ghost-button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-button" disabled={pending}>{pending ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Shell>
  );
}

function AdjustModal({ user, account, balance, today, onClose, onDone }: { user: string; account: Account; balance: number; today: string; onClose: () => void; onDone: (m?: string) => void }) {
  const [state, action, pending] = useActionState(adjustBalanceAction, null);
  useDone(state, onDone);
  const [actual, setActual] = useState("");
  const symbol = currencyFor(user).symbol;
  const n = Number(actual);
  const diff = actual.trim() !== "" && Number.isFinite(n) ? Math.round((n - balance) * 100) / 100 : null;
  return (
    <Shell kicker="Adjust balance" title={account.name} onClose={onClose}>
      <form action={action}>
        <input type="hidden" name="id" value={account.id} />
        <div className="form-grid">
          <label className="field span-2">
            {account.kind === "credit" ? "Amount owed per your card app (as a negative number)" : "Balance your bank / app shows now"}
            <span className="amount-input">
              <em>{symbol}</em>
              <input name="actual_balance" type="number" step="any" placeholder={String(balance)} value={actual} onChange={(e) => setActual(e.target.value)} required autoFocus />
            </span>
          </label>
          <label className="field">
            Date
            <input name="entry_date" type="date" defaultValue={today} required />
          </label>
        </div>
        <div className="split-summary" style={{ marginTop: 14 }}>
          <div className="head"><span>In this app now</span><b>{formatCurrency(balance, user)}</b></div>
          {diff !== null && (
            <div className={diff >= 0 ? "in" : ""}>
              <span>{diff === 0 ? "Already matches" : "Correction to add"}</span>
              <b>{diff > 0 ? "+" : diff < 0 ? "−" : ""}{formatCurrency(Math.abs(diff), user)}</b>
            </div>
          )}
        </div>
        <p className="form-hint">
          The correction changes the balance but isn&apos;t counted as income or spending. If the gap is a purchase you forgot to log,
          add it as a normal entry instead so it shows up in your spending.
        </p>
        <ErrorLine state={state} />
        <div className="form-actions">
          <button type="button" className="ghost-button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-button" disabled={pending || diff === null}><Scale size={15} /> {pending ? "Saving…" : "Save adjustment"}</button>
        </div>
      </form>
    </Shell>
  );
}

function SettleModal({
  user,
  person,
  accounts,
  categories,
  today,
  onClose,
  onDone,
}: {
  user: string;
  person: PersonBalance;
  accounts: Account[];
  categories: Category[];
  today: string;
  onClose: () => void;
  onDone: (m?: string) => void;
}) {
  const [state, action, pending] = useActionState(settleUpAction, null);
  useDone(state, onDone);
  const symbol = currencyFor(user).symbol;
  const owed = person.balance;
  const youOwe = owed < 0; // they paid extra earlier; now you're paying them back
  const [amount, setAmount] = useState(String(Math.abs(owed)));
  const [into, setInto] = useState(String((accounts.find((a) => a.kind === "bank") ?? accounts.find((a) => a.kind !== "points") ?? accounts[0])?.id ?? ""));
  const [choice, setChoice] = useState<"keep" | "close" | null>(null);
  const entered = amount.trim() === "" ? 0 : Math.abs(Number(amount));
  const received = youOwe ? -entered : entered;
  const diff = Number.isFinite(received) ? Math.round((owed - received) * 100) / 100 : 0;
  // Default: a shortfall stays owed; an overpayment counts as income. Paying back less than you owe stays owed.
  const resolve = choice ?? (diff < 0 && !youOwe ? "close" : "keep");
  const setResolve = setChoice;
  const plan = Number.isFinite(received) ? planSettle(owed, received, resolve) : "Enter a number.";
  const hasDiff = Math.abs(diff) >= 0.005;
  const intoName = accounts.find((a) => String(a.id) === into)?.name ?? "the account";

  return (
    <Shell kicker="Settle up" title={person.name} onClose={onClose}>
      <form action={action}>
        <input type="hidden" name="person" value={person.name} />
        <input type="hidden" name="amount" value={Number.isFinite(received) ? String(received) : ""} />
        <input type="hidden" name="resolve" value={resolve} />
        <div className="split-summary" style={{ marginTop: 0, marginBottom: 14 }}>
          <div className="head">
            <span>{owed >= 0 ? `${person.name} owes you` : `You owe ${person.name}`}</span>
            <b>{formatCurrency(Math.abs(owed), user)}</b>
          </div>
        </div>
        <div className="form-grid">
          <label className="field">
            {youOwe ? `Amount you paid ${person.name}` : "Amount you received"}
            <span className="amount-input">
              <em>{symbol}</em>
              <input type="number" inputMode="decimal" min={0} step="any" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
            </span>
          </label>
          <label className="field">
            {youOwe ? "Paid from" : "Went into"}
            <AccountSelect name="account_id" accounts={accounts} value={into} onChange={setInto} allowUnassigned={false} />
          </label>
          <label className="field">
            Date
            <input name="entry_date" type="date" defaultValue={today} required />
          </label>
          <label className="field">
            Note (optional)
            <input name="note" maxLength={200} />
          </label>
        </div>
        <p className="form-hint">
          {youOwe
            ? `Enter exactly what you sent, so ${intoName}'s balance matches your bank. It isn't counted as spending.`
            : `Enter exactly what arrived, so ${intoName}'s balance matches your bank. It isn't counted as income.`}
        </p>

        {hasDiff && !youOwe && (
          <div className="settle-choice">
            {diff > 0 ? (
              <>
                <label>
                  <input type="radio" value="keep" checked={resolve === "keep"} onChange={() => setResolve("keep")} />
                  <span>Keep {formatCurrency(diff, user)} as still owed by {person.name}</span>
                </label>
                <label>
                  <input type="radio" value="close" checked={resolve === "close"} onChange={() => setResolve("close")} />
                  <span>Let the {formatCurrency(diff, user)} go. It counts as my spending in{" "}
                    <select name="category_id" defaultValue={person.lastCategoryId ?? categories[0]?.id} onClick={() => setResolve("close")} aria-label="Category">
                      {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </span>
                </label>
              </>
            ) : (
              <>
                <label>
                  <input type="radio" value="close" checked={resolve === "close"} onChange={() => setResolve("close")} />
                  <span>Count the extra {formatCurrency(-diff, user)} as income</span>
                </label>
                <label>
                  <input type="radio" value="keep" checked={resolve === "keep"} onChange={() => setResolve("keep")} />
                  <span>Keep it: I owe {person.name} {formatCurrency(-diff, user)}</span>
                </label>
              </>
            )}
          </div>
        )}

        {typeof plan !== "string" && (
          <div className="split-summary" style={{ marginTop: 14 }}>
            {plan.received > 0 && <div className="in"><span>Into {intoName}</span><b>+{formatCurrency(plan.received, user)}</b></div>}
            {plan.received < 0 && <div><span>From {intoName}</span><b>−{formatCurrency(-plan.received, user)}</b></div>}
            {plan.letGo > 0 && <div><span>Counted as your spending</span><b>−{formatCurrency(plan.letGo, user)}</b></div>}
            {plan.extraIncome > 0 && <div className="in"><span>Counted as income</span><b>+{formatCurrency(plan.extraIncome, user)}</b></div>}
            <div className="head">
              <span>{Math.abs(plan.remaining) < 0.005 ? "After this" : plan.remaining > 0 ? `${person.name} still owes` : `You'll owe ${person.name}`}</span>
              <b>{Math.abs(plan.remaining) < 0.005 ? "Settled" : formatCurrency(Math.abs(plan.remaining), user)}</b>
            </div>
          </div>
        )}

        <ErrorLine state={state} />
        <div className="form-actions">
          <button type="button" className="ghost-button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-button" disabled={pending || typeof plan === "string" || (received !== 0 && !into)}>
            <HandCoins size={15} /> {pending ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Shell>
  );
}
