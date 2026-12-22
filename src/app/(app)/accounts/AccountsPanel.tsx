"use client";

import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, Banknote, Coins, CreditCard, HandCoins, Landmark, Pencil, PiggyBank, Plus, Scale, Smartphone, Archive, HelpCircle } from "lucide-react";
import { adjustBalanceAction, createAccountAction, transferAction, updateAccountAction } from "@/app/actions";
import { AccountSelect } from "@/components/EntryForm";
import { ErrorLine, Shell, useDone } from "@/components/Modal";
import { safely, submitWith } from "@/components/submit";
import { ACCOUNT_KINDS, ACCOUNT_KIND_COLORS, accountKindLabel, currencyFor, formatCurrency, formatDate } from "@/lib/format";
import type { AccountBalance } from "@/lib/stats";
import type { Account, AccountKind, Category } from "@/lib/types";

const KIND_ICON: Record<AccountKind, React.ComponentType<{ size?: number }>> = {
  bank: Landmark,
  savings: PiggyBank,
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
};

type Modal =
  | { type: "new" }
  | { type: "transfer"; from?: string; to?: string }
  | { type: "edit"; account: Account; balance: number }
  | { type: "adjust"; account: Account; balance: number }
  | null;

export function AccountsPanel({ user, rows, unassigned, today, monthName, transfers, feeCategories }: Props) {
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
      {modal?.type === "edit" && <EditAccountModal user={user} account={modal.account} balance={modal.balance} onClose={() => setModal(null)} onDone={done} />}

      {toast && <div className="toast">{toast}</div>}
    </>
  );
}

// ---------- modals ----------

function NewAccountModal({ user, today, onClose, onDone }: { user: string; today: string; onClose: () => void; onDone: (m?: string) => void }) {
  const [state, action, pending] = useActionState(safely(createAccountAction), null);
  const [kind, setKind] = useState<AccountKind>("bank");
  useDone(state, onDone);
  const symbol = currencyFor(user).symbol;
  return (
    <Shell kicker="New account" title="Add an account" onClose={onClose}>
      <form onSubmit={submitWith(action)}>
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
  const [state, action, pending] = useActionState(safely(transferAction), null);
  useDone(state, onDone);
  const [fromV, setFromV] = useState(from ?? String(accounts[0]?.id ?? ""));
  const [toV, setToV] = useState(to ?? String(accounts[1]?.id ?? ""));
  const symbol = currencyFor(user).symbol;
  return (
    <Shell kicker="Transfer" title="Move money between accounts" onClose={onClose}>
      <form onSubmit={submitWith(action)}>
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
  const [state, action, pending] = useActionState(safely(updateAccountAction), null);
  useDone(state, onDone);
  const canArchive = Math.abs(balance) < 0.005;
  return (
    <Shell kicker="Edit account" title={account.name} onClose={onClose}>
      <form onSubmit={submitWith(action)}>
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
        {/* Save comes first in the page, because Enter presses a form's first button. On screen it's still last. */}
        <div className="form-actions">
          <button type="submit" className="primary-button" disabled={pending} style={{ order: 3 }}>{pending ? "Saving…" : "Save"}</button>
          <button type="submit" name="archive" value="1" className="ghost-button" formNoValidate disabled={pending || !canArchive} style={{ marginRight: "auto", order: 1 }}>
            <Archive size={14} /> Archive
          </button>
          <button type="button" className="ghost-button" onClick={onClose} style={{ order: 2 }}>Cancel</button>
        </div>
      </form>
    </Shell>
  );
}

function AdjustModal({ user, account, balance, today, onClose, onDone }: { user: string; account: Account; balance: number; today: string; onClose: () => void; onDone: (m?: string) => void }) {
  const [state, action, pending] = useActionState(safely(adjustBalanceAction), null);
  useDone(state, onDone);
  const [actual, setActual] = useState("");
  const symbol = currencyFor(user).symbol;
  const n = Number(actual);
  const diff = actual.trim() !== "" && Number.isFinite(n) ? Math.round((n - balance) * 100) / 100 : null;
  return (
    <Shell kicker="Adjust balance" title={account.name} onClose={onClose}>
      <form onSubmit={submitWith(action)}>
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
