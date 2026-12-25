"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowLeftRight, MessageCircle, Repeat, Trash2 } from "lucide-react";
import { deleteEntriesAction, updateEntryAction } from "@/app/actions";
import { EntryForm } from "@/components/EntryForm";
import { Shell } from "@/components/Modal";
import { ShareMessage } from "@/components/ShareMessage";
import { attempt } from "@/components/submit";
import type { ActivityDay, ActivityRow } from "@/lib/activity";
import { categoryColor, dayLabel, formatCurrency, formatDate } from "@/lib/format";
import { billMessage } from "@/lib/split";
import type { AccountsState, Category } from "@/lib/types";

type Props = {
  user: string;
  days: ActivityDay[];
  today: string;
  categories: Category[];
  accounts: AccountsState;
  people: string[];
  after?: Record<number, number>; // the account's balance after each entry
};

/** Entries grouped by day. Tap one to edit, repeat or delete it. */
export function EntryList({ user, days, today, categories, accounts, people, after }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState<ActivityRow | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  function done(msg: string) {
    setOpen(null);
    router.refresh();
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  }

  return (
    <>
      {days.map((day) => (
        <section key={day.date} className="day-group" aria-label={dayLabel(day.date, today)}>
          <div className="day-head">
            <b>{dayLabel(day.date, today)}</b>
            {day.spent > 0 && <span>{formatCurrency(day.spent, user)}</span>}
          </div>
          <ul className="day-rows">
            {day.rows.map((r) => (
              <li key={r.entry.id}>
                <button type="button" className="entry-row" onClick={() => setOpen(r)}>
                  <span className="recent-icon" style={{ background: r.tone === "move" ? "#8A8A84" : categoryColor(r.entry.category_name, r.entry.category_color) }}>
                    {r.tone === "move" ? <ArrowLeftRight size={14} /> : (r.entry.category_name ?? "?").slice(0, 1)}
                  </span>
                  <span className="recent-copy">
                    <b>{r.title}</b>
                    <small>
                      {[r.tone === "move" ? null : r.entry.category_name, r.tone === "move" && !r.entry.counterparty ? null : r.entry.account_name, r.entry.payment_method, r.entry.note].filter(Boolean).join(" · ") || "Between your accounts"}
                    </small>
                    {(r.tags.length > 0 || r.shares.length > 0) && (
                      <span className="tag-row">
                        {r.tags.map((t) => <span key={t} className="tag">{t}</span>)}
                        {r.shares.map((s) => <span key={s.name} className="tag owed">{s.name} {formatCurrency(s.amount, user)}</span>)}
                      </span>
                    )}
                  </span>
                  <span className={`amount ${r.tone === "in" ? "pos" : r.tone === "move" ? "muted" : "neg"}`}>
                    {r.tone === "in" ? "+" : r.tone === "move" && r.amount >= 0 ? "" : r.amount < 0 ? "−" : ""}
                    {formatCurrency(Math.abs(r.amount), user)}
                    {after?.[r.entry.id] !== undefined && <small>{formatCurrency(after[r.entry.id], user)}</small>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {open && (
        <EntrySheet key={open.entry.id} user={user} row={open} today={today} categories={categories} accounts={accounts} people={people} onClose={() => setOpen(null)} onDone={done} />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </>
  );
}

function EntrySheet({ user, row, today, categories, accounts, people, onClose, onDone }: Omit<Props, "days" | "after"> & { row: ActivityRow; onClose: () => void; onDone: (msg: string) => void }) {
  const [view, setView] = useState<"main" | "delete" | "message">("main");
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const e = row.entry;
  const isPayout = Boolean(row.locked?.includes("payout"));
  const repeatable = e.kind === "normal" && !row.locked;

  return (
    <Shell kicker={row.locked ? formatDate(e.entry_date) : "Edit entry"} title={row.title} onClose={onClose}>
      {view === "main" && (
        <>
          {row.locked ? (
            <div className="split-summary" style={{ marginTop: 0 }}>
              <div className="head"><span>{e.account_name ?? "Unassigned"}</span><b>{formatCurrency(row.amount, user)}</b></div>
              {e.note && <p className="form-hint" style={{ margin: 0 }}>{e.note}</p>}
              <p className="form-hint" style={{ margin: 0 }}>{row.locked}</p>
            </div>
          ) : (
            <EntryForm
              user={user}
              categories={categories}
              accounts={accounts}
              today={today}
              entry={e}
              shares={row.shares}
              splittable={row.splittable}
              people={people}
              action={updateEntryAction}
              submitLabel="Save changes"
              onDone={() => onDone("Entry updated")}
            />
          )}
          <div className="sheet-actions">
            {repeatable && <Link className="ghost-button" href={`/add?again=${e.id}`}><Repeat size={14} /> Log again</Link>}
            {row.shares.length > 0 && <button type="button" className="ghost-button" onClick={() => setView("message")}><MessageCircle size={14} /> Message friends</button>}
            <span className="spacer" />
            <button type="button" className="danger-button" onClick={() => setView("delete")}><Trash2 size={14} /> {isPayout ? "Undo payout" : "Delete"}</button>
          </div>
        </>
      )}

      {view === "message" && (
        <>
          <ShareMessage
            user={user}
            build={(payTo) =>
              billMessage({ item: e.item, date: e.entry_date, gross: Math.abs(e.amount) + row.shares.reduce((s, x) => s + x.amount, 0), shares: row.shares, payTo, fmt: (n) => formatCurrency(n, user), day: formatDate })
            }
          />
          <div className="form-actions"><button type="button" className="ghost-button" onClick={() => setView("main")}>Back</button></div>
        </>
      )}

      {view === "delete" && (
        <div role="alertdialog" aria-label="Delete entry">
          <p className="dialog-copy">
            {isPayout ? "This removes the whole payout, and its expenses go back to awaiting reimbursement." : "This removes the entry for good."}
            {!isPayout && row.shares.length > 0 && ` ${row.shares.map((s) => s.name).join(" and ")} won't owe you for it any more.`}
            {!isPayout && row.goesToo.length > 0 && " These were saved together with it, so they go too:"}
          </p>
          {!isPayout && row.goesToo.length > 0 && (
            <ul className="dialog-list">
              {row.goesToo.map((g, i) => <li key={i}><span>{g.title}</span><span className="amount">{formatCurrency(g.amount, user)}</span></li>)}
            </ul>
          )}
          {error && <div className="form-error" role="alert"><AlertCircle size={15} /> {error}</div>}
          <div className="form-actions">
            <button type="button" className="ghost-button" disabled={busy} onClick={() => setView("main")}>Keep it</button>
            <button
              type="button"
              className="danger-button solid"
              disabled={busy}
              onClick={() =>
                start(async () => {
                  const res = await attempt(() => deleteEntriesAction([e.id]));
                  if (res.ok) onDone(isPayout ? "Payout undone" : "Deleted");
                  else setError(res.error ?? "Couldn't delete. Try again.");
                })
              }
            >
              <Trash2 size={14} /> {busy ? "Working…" : isPayout ? "Undo payout" : "Delete"}
            </button>
          </div>
        </div>
      )}
    </Shell>
  );
}
