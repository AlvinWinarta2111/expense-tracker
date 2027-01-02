"use client";

import Link from "next/link";
import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Briefcase, HandCoins, MessageCircle, Undo2, Users } from "lucide-react";
import { deleteEntriesAction, recordPayoutAction, settleUpAction, type ActionResult } from "@/app/actions";
import { AccountSelect } from "@/components/EntryForm";
import { ErrorLine, Shell, useDone } from "@/components/Modal";
import { attempt, refreshIfOnline, safely, submitWith } from "@/components/submit";
import { ShareMessage } from "@/components/ShareMessage";
import { currencyFor, formatCurrency, formatDate, monthLabel } from "@/lib/format";
import { planPayout, type Payback } from "@/lib/reimburse";
import { planSettle, reminderMessage, type OpenLine, type PersonBalance } from "@/lib/split";
import type { Account, Category, Entry } from "@/lib/types";

type Props = {
  user: string;
  today: string;
  office: Entry[]; // dinas expenses still to be paid back
  officeTotal: number;
  people: PersonBalance[];
  history: Payback[];
  accounts: Account[];
  categories: Category[]; // normal ones
  defaultAccountId: number | null;
};

type Modal = { type: "payout"; office: Entry[] } | { type: "settle"; person: PersonBalance } | { type: "remind"; person: PersonBalance } | { type: "undo"; payback: Payback } | null;

export function OwedPanel({ user, today, office, officeTotal, people, history, accounts, categories, defaultAccountId }: Props) {
  const router = useRouter();
  const [modal, setModal] = useState<Modal>(null);
  const [toast, setToast] = useState<string | null>(null);
  const friendsTotal = people.reduce((s, p) => s + p.balance, 0);
  const spendCategories = categories.filter((c) => !c.is_income);
  // Looked up again on every render, so an open dialog shows the current amount when the page refreshes.
  // Once settled they're no longer in the list: keep the dialog until it has said so.
  const settling = modal?.type === "settle" ? people.find((p) => p.key === modal.person.key) ?? modal.person : undefined;

  function done(msg?: string) {
    setModal(null);
    router.refresh();
    if (msg) {
      setToast(msg);
      setTimeout(() => setToast(null), 3000);
    }
  }

  return (
    <>
      <div className="owed-grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="section-kicker"><Briefcase size={11} /> Office · dinas</div>
              <h2>{formatCurrency(officeTotal, user)}</h2>
            </div>
            {office.length > 0 && <button className="primary-button" onClick={() => setModal({ type: "payout", office })}><HandCoins size={15} /> Office paid</button>}
          </div>
          {office.length ? (
            <>
              <ul className="owed-list">
                {office.map((e) => (
                  <li key={e.id} className="owed-row">
                    <span>
                      <b>{e.item}</b>
                      <small>{e.category_name} · {formatDate(e.entry_date)}{e.account_name ? ` · ${e.account_name}` : ""}</small>
                    </span>
                    <span className="amount">{formatCurrency(-e.amount, user)}</span>
                  </li>
                ))}
              </ul>
              <p className="owed-foot">Counts in your budget until the office pays. Then the month of the trip gets it back.</p>
            </>
          ) : (
            <p className="owed-foot">Nothing waiting. When you log a dinas expense, tick <b>The office pays this back</b> and it shows up here.</p>
          )}
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="section-kicker"><Users size={11} /> Friends</div>
              <h2>{formatCurrency(friendsTotal, user)}</h2>
            </div>
            <Link className="secondary-button" href="/add">Split a bill</Link>
          </div>
          {people.length ? (
            <ul className="owed-list">
              {people.map((p) => (
                <li key={p.key} className="owed-person">
                  <div className="owed-row">
                    <span>
                      <b>{p.name}</b>
                      <small>{p.balance > 0 ? "owes you" : "paid extra, so you owe them"} · last {formatDate(p.lastDate)}</small>
                    </span>
                    <span className={`amount ${p.balance > 0 ? "" : "neg-owe"}`}>{formatCurrency(Math.abs(p.balance), user)}</span>
                  </div>
                  <Ledger lines={p.lines} name={p.name} user={user} />
                  {p.settled.length > 0 && (
                    <details className="owed-settled">
                      <summary>Before that: settled on {formatDate(p.settled[p.settled.length - 1].date)}</summary>
                      <Ledger lines={p.settled} name={p.name} user={user} />
                    </details>
                  )}
                  <div className="owed-actions">
                    {p.balance > 0 && <button className="ghost-button" onClick={() => setModal({ type: "remind", person: p })}><MessageCircle size={14} /> Remind</button>}
                    <button className="secondary-button" onClick={() => setModal({ type: "settle", person: p })}><HandCoins size={14} /> {p.balance > 0 ? "They paid" : "I paid"}</button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="owed-foot">Nobody owes you anything. When you log a bill that includes friends, open <b>Split with friends</b>. Only your part counts as spending.</p>
          )}
        </section>
      </div>

      {history.length > 0 && (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="section-kicker">History</div>
              <h2>Paid back</h2>
            </div>
          </div>
          <ul className="owed-list">
            {history.map((h) => (
              <li key={h.id} className="owed-row with-action">
                <span>
                  <b>{h.title}</b>
                  <small>{formatDate(h.date)}{h.account ? ` · ${h.account}` : ""}{h.detail ? ` · ${h.detail}` : ""}</small>
                </span>
                <span className={`amount ${h.amount > 0 ? "pos" : ""}`}>{h.amount > 0 ? "+" : ""}{formatCurrency(h.amount, user)}</span>
                <button className="icon-button" title="Undo" aria-label={`Undo: ${h.title}`} onClick={() => setModal({ type: "undo", payback: h })}><Undo2 size={15} /></button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {modal?.type === "payout" && <PayoutModal user={user} office={modal.office} accounts={accounts} defaultAccountId={defaultAccountId} categories={categories} today={today} onClose={() => { setModal(null); refreshIfOnline(router); }} onDone={done} />}
      {settling && <SettleModal user={user} person={settling} accounts={accounts} defaultAccountId={defaultAccountId} categories={spendCategories} today={today} onClose={() => setModal(null)} onDone={done} />}
      {modal?.type === "remind" && (
        <Shell kicker="Reminder" title={modal.person.name} onClose={() => setModal(null)}>
          <ShareMessage
            user={user}
            build={(payTo) => reminderMessage({ name: modal.person.name, balance: modal.person.balance, lines: modal.person.lines, payTo, fmt: (n) => formatCurrency(n, user), day: formatDate })}
          />
        </Shell>
      )}
      {modal?.type === "undo" && <UndoModal payback={modal.payback} user={user} onClose={() => setModal(null)} onDone={done} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </>
  );
}

/** What you paid and what they paid, oldest first: the date, who paid, and what they owed after it. */
function Ledger({ lines, name, user }: { lines: OpenLine[]; name: string; user: string }) {
  if (!lines.length) return null;
  return (
    <ul className="owed-lines">
      <li className="head" aria-hidden="true"><span>Date</span><span>What</span><span>Amount · owed after</span></li>
      {lines.map((l, i) => (
        <li key={i}>
          <time dateTime={l.date}>{formatDate(l.date)}</time>
          <span>
            <b>{l.label === "Paid back" ? `${name} paid you back` : l.label}</b>
            {l.label !== "Paid back" && l.label !== "You paid back" && l.by && <small className={l.by}>{l.by === "you" ? "You paid" : `${name} paid`}</small>}
            {l.detail && <small>{l.detail}</small>}
          </span>
          <span className={l.amount < 0 ? "less" : ""}>{l.amount > 0 ? "+" : ""}{formatCurrency(l.amount, user)}<small>{formatCurrency(l.after, user)}</small></span>
        </li>
      ))}
    </ul>
  );
}

function UndoModal({ payback, user, onClose, onDone }: { payback: Payback; user: string; onClose: () => void; onDone: (m?: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  return (
    <Shell kicker="Undo" title={payback.title} onClose={onClose}>
      <p className="dialog-copy">
        {payback.from === "office"
          ? `This takes the ${formatCurrency(payback.amount, user)} out of ${payback.account ?? "your account"} again, and its expenses go back to awaiting.`
          : `This takes the ${formatCurrency(Math.abs(payback.amount), user)} back out, together with anything you let go or counted as income then.`}
      </p>
      {error && <div className="form-error" role="alert"><AlertCircle size={15} /> {error}</div>}
      <div className="form-actions">
        <button className="ghost-button" disabled={busy} onClick={onClose}>Keep it</button>
        <button
          className="danger-button solid"
          disabled={busy}
          onClick={() =>
            start(async () => {
              const res = await attempt(() => deleteEntriesAction([payback.id]));
              if (res.ok) onDone("Undone");
              else setError(res.error ?? "Couldn't undo. Try again.");
            })
          }
        >
          <Undo2 size={14} /> {busy ? "Working…" : "Undo"}
        </button>
      </div>
    </Shell>
  );
}

// `office` is the list from when the sheet was opened, on purpose. If those expenses turn out to be paid back already,
// saving again must be refused again, not quietly turn the whole payout into allowance.
function PayoutModal({
  user,
  office,
  accounts,
  defaultAccountId,
  categories,
  today,
  onClose,
  onDone,
}: {
  user: string;
  office: Entry[];
  accounts: Account[];
  defaultAccountId: number | null;
  categories: Category[];
  today: string;
  onClose: () => void;
  onDone: (m?: string) => void;
}) {
  const [state, action, pending] = useActionState(safely(recordPayoutAction), null);
  useDone(state, onDone);
  const symbol = currencyFor(user).symbol;
  const [picked, setPicked] = useState<Set<number>>(new Set(office.map((e) => e.id)));
  const [amount, setAmount] = useState("");
  const [extraCat, setExtraCat] = useState(String((categories.find((c) => c.is_income) ?? categories[0])?.id ?? ""));
  const received = Number(amount) || 0;
  const plan = planPayout(office.filter((e) => picked.has(e.id)).map((e) => ({ id: e.id, item: e.item, amount: e.amount, category_id: e.category_id, date: e.budget_date ?? e.entry_date })), received || 1);
  const due = typeof plan === "string" ? 0 : plan.due;
  const catName = (id: number) => categories.find((c) => c.id === id)?.name ?? "Expenses";
  const extraIsIncome = categories.find((c) => String(c.id) === extraCat)?.is_income;

  const toggle = (id: number) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Shell kicker="Dinas" title="The office paid" onClose={onClose}>
      <form onSubmit={submitWith(action)}>
        <div className="form-grid">
          <label className="field span-2">
            Total they paid (expenses and allowance together)
            <span className="amount-input">
              <em>{symbol}</em>
              <input name="amount" type="number" inputMode="decimal" min={0} step="any" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} required autoFocus />
            </span>
          </label>
          <label className="field">
            Went into
            <AccountSelect name="account_id" accounts={accounts} defaultValue={defaultAccountId ?? accounts[0]?.id ?? null} allowUnassigned={false} />
          </label>
          <label className="field">
            Date it arrived
            <input name="entry_date" type="date" defaultValue={today} max={today} required />
          </label>
        </div>

        <fieldset className="payout-items">
          <legend>What it covers · {formatCurrency(due, user)}</legend>
          {office.map((e) => (
            <label key={e.id}>
              <input type="checkbox" name="item" value={e.id} checked={picked.has(e.id)} onChange={() => toggle(e.id)} />
              <span>
                <b>{e.item}</b>
                <small>{e.category_name} · {formatDate(e.entry_date)}</small>
              </span>
              <span className="amount">{formatCurrency(-e.amount, user)}</span>
            </label>
          ))}
        </fieldset>

        {received > 0 && typeof plan !== "string" && (
          <div className="split-summary" style={{ marginTop: 14 }}>
            {plan.groups.filter((g) => g.amount > 0).map((g) => (
              <div key={`${g.month}${g.category_id}`} className="in"><span>Back into {catName(g.category_id)}, {monthLabel(g.month)}</span><b>+{formatCurrency(g.amount, user)}</b></div>
            ))}
            {plan.extra > 0 && (
              <div className="in">
                <span>
                  Left over: allowance, counts as{" "}
                  <select name="extra_category_id" value={extraCat} onChange={(e) => setExtraCat(e.target.value)} aria-label="Allowance counts as">
                    {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </span>
                <b>+{formatCurrency(plan.extra, user)}</b>
              </div>
            )}
          </div>
        )}
        {received > 0 && typeof plan !== "string" && plan.extra > 0 && !extraIsIncome && (
          <p className="form-hint">The allowance lowers what you spent on {catName(Number(extraCat))} in the month of the trip.</p>
        )}
        {received > 0 && typeof plan !== "string" && plan.short > 0 && (
          <p className="form-hint bad">
            That&apos;s {formatCurrency(plan.short, user)} less than you ticked. Untick anything they still have to pay. Otherwise the difference stays as your own spending.
          </p>
        )}

        <label className="field" style={{ marginTop: 14 }}>
          Note (optional)
          <input name="note" maxLength={200} placeholder="e.g. trip of 3–7 March" />
        </label>
        <ErrorLine state={state} />
        <div className="form-actions">
          <button type="button" className="ghost-button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-button" disabled={pending || received <= 0}><HandCoins size={15} /> {pending ? "Saving…" : "Save payout"}</button>
        </div>
      </form>
    </Shell>
  );
}

function SettleModal({
  user,
  person,
  accounts,
  defaultAccountId,
  categories,
  today,
  onClose,
  onDone,
}: {
  user: string;
  person: PersonBalance;
  accounts: Account[];
  defaultAccountId: number | null;
  categories: Category[];
  today: string;
  onClose: () => void;
  onDone: (m?: string) => void;
}) {
  const [state, action, pending] = useActionState(safely(settleUpAction), null);
  useDone(state, onDone);
  const symbol = currencyFor(user).symbol;
  const owed = person.balance;
  const youOwe = owed < 0; // they paid extra earlier; now you're paying them back
  const [amount, setAmount] = useState(String(Math.abs(owed)));
  const [into, setInto] = useState(String((accounts.find((a) => a.id === defaultAccountId) ?? accounts.find((a) => a.kind === "bank") ?? accounts[0])?.id ?? ""));
  const [choice, setChoice] = useState<"keep" | "close" | null>(null);
  // How they paid you back: money into an account, or by buying you something (food, a drink).
  const [via, setVia] = useState<"money" | "thing">("money");
  const inKind = via === "thing" && !youOwe;
  const foodCat = categories.find((c) => /food|makan|f&b/i.test(c.name)) ?? categories.find((c) => c.id === person.lastCategoryId) ?? categories[0];
  const [thingCat, setThingCat] = useState(String(foodCat?.id ?? ""));
  const router = useRouter();
  useEffect(() => {
    if (state?.error) refreshIfOnline(router); // usually means the page was out of date: load the current amount
  }, [state, router]);
  useEffect(() => setChoice(null), [owed]); // "let the rest go" was about the old amount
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
      <form onSubmit={submitWith(action)}>
        <input type="hidden" name="person" value={person.name} />
        <input type="hidden" name="amount" value={Number.isFinite(received) ? String(received) : ""} />
        <input type="hidden" name="resolve" value={resolve} />
        <input type="hidden" name="owed_shown" value={owed} />
        <input type="hidden" name="via" value={inKind ? "thing" : "money"} />
        <div className="split-summary" style={{ marginTop: 0, marginBottom: 14 }}>
          <div className="head">
            <span>{owed >= 0 ? `${person.name} owes you` : `You owe ${person.name}`}</span>
            <b>{formatCurrency(Math.abs(owed), user)}</b>
          </div>
        </div>
        {!youOwe && (
          <div className="segmented" style={{ marginBottom: 14 }} role="radiogroup" aria-label="How they paid you back">
            <label><input type="radio" checked={!inKind} onChange={() => setVia("money")} /><span>Sent money</span></label>
            <label><input type="radio" checked={inKind} onChange={() => setVia("thing")} /><span>Bought me something</span></label>
          </div>
        )}
        <div className="form-grid">
          {inKind && (
            <label className="field span-2">
              What did {person.name} buy you?
              <input name="what" placeholder="e.g. Uena, Americano" maxLength={200} required />
            </label>
          )}
          {inKind && (
            <label className="field">
              Category
              <select name="thing_category_id" value={thingCat} onChange={(e) => setThingCat(e.target.value)}>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          )}
          <label className="field">
            {youOwe ? `Amount you paid ${person.name}` : inKind ? "What it cost" : "Amount you received"}
            <span className="amount-input">
              <em>{symbol}</em>
              <input type="number" inputMode="decimal" min={0} step="any" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
            </span>
          </label>
          {!inKind && (
            <label className="field">
              {youOwe ? "Paid from" : "Went into"}
              <AccountSelect name="account_id" accounts={accounts} value={into} onChange={setInto} allowUnassigned={false} />
            </label>
          )}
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
            : inKind
              ? `No money reaches your accounts. What ${person.name} owes goes down, and what they bought counts as your spending.`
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
            {plan.received > 0 && !inKind && <div className="in"><span>Into {intoName}</span><b>+{formatCurrency(plan.received, user)}</b></div>}
            {plan.received > 0 && inKind && <div><span>Your spending ({categories.find((c) => String(c.id) === thingCat)?.name})</span><b>−{formatCurrency(plan.received, user)}</b></div>}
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
          <button type="submit" className="primary-button" disabled={pending || typeof plan === "string" || (!inKind && received !== 0 && !into)}>
            <HandCoins size={15} /> {pending ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Shell>
  );
}
