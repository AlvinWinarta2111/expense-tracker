"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Pencil, Search, Trash2, X } from "lucide-react";
import { deleteEntriesAction, updateEntryAction } from "@/app/actions";
import { EntryForm } from "@/components/EntryForm";
import { attempt } from "@/components/submit";
import { splitBills } from "@/lib/activity";
import { categoryColor, formatCurrency, formatDate, monthLabel } from "@/lib/format";
import type { AccountsState, Category, Entry } from "@/lib/types";

type Props = { user: string; month: string; entries: Entry[]; categories: Category[]; accounts: AccountsState; today: string; people: string[]; payouts: string[]; elsewhere: Entry[] };

export function EntriesTable({ user, month, entries, categories, accounts, today, people, payouts, elsewhere }: Props) {
  const isJpy = user === "jpy";
  const showAcc = accounts.ready;
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [cat, setCat] = useState("All");
  const [type, setType] = useState<"All" | "Income" | "Expense" | "Transfer" | "Cashback">("All");
  const [acc, setAcc] = useState("All");
  const [pm, setPm] = useState("All");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState<Entry | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [deleting, startDelete] = useTransition();

  const catOptions = useMemo(() => [...new Set(entries.map((e) => e.category_name).filter(Boolean))].sort() as string[], [entries]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter(
      (e) =>
        (!q || e.item.toLowerCase().includes(q) || (e.note ?? "").toLowerCase().includes(q)) &&
        (cat === "All" || e.category_name === cat) &&
        (type === "All" ||
          (type === "Transfer" ? e.kind === "transfer" : type === "Cashback" ? e.kind === "cashback" : e.kind === "normal" && (type === "Income" ? e.is_income : !e.is_income))) &&
        (acc === "All" || (acc === "" ? e.account_id === null : String(e.account_id) === acc)) &&
        (!isJpy || pm === "All" || e.payment_method === pm),
    );
  }, [entries, search, cat, type, acc, pm, isJpy]);

  const filtersOn = search || cat !== "All" || type !== "All" || pm !== "All" || acc !== "All";
  const visibleSelected = filtered.filter((e) => selected.has(e.id));
  const allChecked = filtered.length > 0 && visibleSelected.length === filtered.length;
  const filteredTotal = filtered.reduce((s, e) => s + e.amount, 0);
  const selectedIds = new Set(visibleSelected.map((e) => e.id));
  const selectedLinks = new Set(visibleSelected.map((e) => e.link_id).filter(Boolean));
  const linkedExtra = [...entries, ...elsewhere].filter((e) => !selectedIds.has(e.id) && e.link_id && selectedLinks.has(e.link_id));
  const split = useMemo(() => splitBills(entries), [entries]);
  const only = visibleSelected.length === 1 ? visibleSelected[0] : null;
  const editable = Boolean(only && only.kind === "normal" && !only.counterparty && !(only.link_id && payouts.includes(only.link_id)));

  function toggle(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allChecked ? new Set() : new Set(filtered.map((e) => e.id)));
  }

  function flash(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  }

  function runDelete() {
    const ids = visibleSelected.map((e) => e.id);
    setDeleteError(null);
    startDelete(async () => {
      const res = await attempt(() => deleteEntriesAction(ids));
      if (!res.ok) {
        setDeleteError(res.error ?? "Delete failed.");
        return;
      }
      setConfirmDelete(false);
      setSelected(new Set());
      router.refresh();
      flash(res.message ?? "Deleted");
    });
  }

  return (
    <section className="panel wide-table">
      <div className="panel-heading">
        <div>
          <div className="section-kicker">{monthLabel(month)}</div>
          <h2>All entries this month</h2>
        </div>
        <span className="count-label">
          {filtered.length} of {entries.length} shown · net {formatCurrency(filteredTotal, user)}
        </span>
      </div>

      <div className="filter-bar">
        <label className="grow">
          Search
          <span style={{ position: "relative", display: "block" }}>
            <Search size={13} style={{ position: "absolute", left: 9, top: 9, color: "var(--muted)" }} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by item or note…" style={{ paddingLeft: 28 }} />
          </span>
        </label>
        <label>
          Category
          <select value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="All">All categories</option>
            {catOptions.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        {isJpy && (
          <label>
            Payment
            <select value={pm} onChange={(e) => setPm(e.target.value)}>
              <option value="All">All</option>
              <option>Card</option>
              <option>Cash</option>
            </select>
          </label>
        )}
        {showAcc && (
          <label>
            Account
            <select value={acc} onChange={(e) => setAcc(e.target.value)}>
              <option value="All">All accounts</option>
              {accounts.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              <option value="">Unassigned</option>
            </select>
          </label>
        )}
        <label>
          Type
          <select value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            <option value="All">All</option>
            <option>Income</option>
            <option>Expense</option>
            {showAcc && <option>Transfer</option>}
            {showAcc && <option>Cashback</option>}
          </select>
        </label>
        {filtersOn && (
          <button className="clear-filters" onClick={() => { setSearch(""); setCat("All"); setType("All"); setPm("All"); setAcc("All"); }}>
            Clear filters
          </button>
        )}
      </div>

      <div className="table-wrap">
        <table className="entries">
          <thead>
            <tr>
              <th style={{ width: 36 }}><input type="checkbox" aria-label="Select all" checked={allChecked} onChange={toggleAll} /></th>
              <th>Date</th>
              <th>Item</th>
              <th>Category</th>
              {showAcc && <th>Account</th>}
              {isJpy && <th>Payment</th>}
              <th className="num">Amount</th>
              <th className="num">Running balance</th>
              <th>Note</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((e) => (
              <tr key={e.id} className={selected.has(e.id) ? "selected" : ""} onClick={() => toggle(e.id)} style={{ cursor: "pointer" }}>
                <td onClick={(ev) => ev.stopPropagation()}>
                  <input type="checkbox" aria-label={`Select ${e.item}`} checked={selected.has(e.id)} onChange={() => toggle(e.id)} />
                </td>
                <td className="muted" style={{ whiteSpace: "nowrap" }}>
                  {formatDate(e.entry_date)}
                  {e.month !== e.entry_date.slice(0, 7) && <small style={{ display: "block" }}>counts in {monthLabel(e.month)}</small>}
                </td>
                <td style={{ fontWeight: 700 }}>
                  {e.item}
                  {e.reimbursable && <span className="tag" style={{ marginLeft: 7 }}>{e.reimbursed_by ? "Dinas · paid back" : "Dinas · awaiting"}</span>}
                </td>
                <td>
                  <span className={`chip kind-${e.kind}`}><i style={{ background: categoryColor(e.category_name, e.category_color) }} />{e.category_name}</span>
                </td>
                {showAcc && <td className={e.account_name ? "" : "muted"} style={{ whiteSpace: "nowrap" }}>{e.account_name ?? "Unassigned"}</td>}
                {isJpy && <td className="muted">{e.payment_method ?? "—"}</td>}
                <td className={`num amount ${e.amount > 0 ? "pos" : "neg"}`}>{formatCurrency(e.amount, user)}</td>
                <td className="num amount muted">{formatCurrency(e.running_balance, user)}</td>
                <td className="note-cell" title={e.note ?? ""}>{e.note || ""}</td>
              </tr>
            ))}
            {!filtered.length && (
              <tr><td colSpan={7 + (isJpy ? 1 : 0) + (showAcc ? 1 : 0)} className="muted" style={{ textAlign: "center", padding: 30 }}>No entries match these filters.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="table-actions">
        <span className="count-label">{visibleSelected.length ? `${visibleSelected.length} selected` : "Click rows to select"}</span>
        <span className="spacer" />
        <button
          className="secondary-button"
          disabled={!editable}
          title={only && !editable ? "Transfers, cashback and paybacks can't be edited. Delete and add them again." : undefined}
          onClick={() => setEditing(visibleSelected[0])}
        >
          <Pencil size={14} /> Edit selected
        </button>
        <button className="danger-button" disabled={!visibleSelected.length} onClick={() => { setDeleteError(null); setConfirmDelete(true); }}>
          <Trash2 size={14} /> Delete selected ({visibleSelected.length})
        </button>
      </div>

      {editing && (
        <div className="overlay" onClick={() => setEditing(null)}>
          <div className="composer-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="composer-head">
              <div>
                <div className="section-kicker">Edit entry</div>
                <h2>{editing.item}</h2>
              </div>
              <button className="icon-button" onClick={() => setEditing(null)} aria-label="Close"><X size={18} /></button>
            </div>
            <EntryForm
              user={user}
              categories={categories}
              accounts={accounts}
              today={today}
              entry={editing}
              shares={split.shares.get(editing.id)}
              splittable={!split.otherRows.has(editing.id)}
              people={people}
              action={updateEntryAction}
              submitLabel="Save changes"
              onCancel={() => setEditing(null)}
              onDone={() => {
                setEditing(null);
                setSelected(new Set());
                router.refresh();
                flash("Entry updated");
              }}
            />
          </div>
        </div>
      )}

      {confirmDelete && (
        <div className="overlay" onClick={() => !deleting && setConfirmDelete(false)}>
          <div className="composer-card" style={{ width: "min(460px, 100%)" }} onClick={(e) => e.stopPropagation()} role="alertdialog" aria-modal="true">
            <div className="composer-head">
              <div>
                <div className="section-kicker">Delete entries</div>
                <h2>Delete {visibleSelected.length + linkedExtra.length} entr{visibleSelected.length + linkedExtra.length === 1 ? "y" : "ies"}?</h2>
              </div>
            </div>
            <p className="dialog-copy">
              This removes them from Supabase permanently. It can&apos;t be undone.
              {linkedExtra.length > 0 && " Linked rows (the other side of a transfer, cashback, a points payment, friends' parts of a bill) go with them so your balances stay correct."}
            </p>
            <ul className="dialog-list">
              {[...visibleSelected, ...linkedExtra].map((e) => (
                <li key={e.id}>
                  <span>{e.item} <span className="muted">· {formatDate(e.entry_date)}</span></span>
                  <span className="amount">{formatCurrency(e.amount, user)}</span>
                </li>
              ))}
            </ul>
            {deleteError && <div className="form-error"><AlertCircle size={15} /> {deleteError}</div>}
            <div className="form-actions">
              <button className="ghost-button" disabled={deleting} onClick={() => setConfirmDelete(false)}>Cancel</button>
              <button className="danger-button solid" disabled={deleting} onClick={runDelete}>
                <Trash2 size={14} /> {deleting ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </section>
  );
}
