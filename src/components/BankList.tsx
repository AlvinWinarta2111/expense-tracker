"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { AlertCircle, ArrowLeftRight, CheckCircle2 } from "lucide-react";
import { checkBalancesAction, matchListAction, patchEntryAction, saveListAction, type ActionResult, type ListCheck, type Logged } from "@/app/actions";
import { ClueRow } from "@/components/ClueRow";
import { PhotoStrip } from "@/components/PhotoStrip";
import type { Photo, ScanJob } from "@/components/scan";
import { ScanButton } from "@/components/ScanButton";
import { attempt } from "@/components/submit";
import type { BankList as List, BankRow } from "@/lib/banklist";
import { mergeRows, type ListDraft } from "@/lib/bankmatch";
import { formatCurrency, formatDate } from "@/lib/format";
import type { Box } from "@/lib/textlines";
import type { AccountsState, Category } from "@/lib/types";

/** One screenshot of the list. */
export type ListPage = { list: List; areas: Box[]; photo: Photo };
export type BankProps = {
  accounts: AccountsState;
  categories: Category[];
  today: string;
  account?: number; // the account it's about, when that's known
  onDone: (message: string, ids: number[]) => void; // ids: what was added
};
type Props = BankProps & { user: string; first: ListPage; onBill?: () => void };
type Row = BankRow & { page: number };
type Edit = { on?: boolean; item?: string; to?: string; date?: string; flip?: boolean }; // to: "c5" = category 5, "a2" = moved to or from account 2

const short = (iso: string) => formatDate(iso).replace(/ \d{4}$/, "");

/** What the bank shows next to what you logged: add what's missing, all at once. */
export function BankList({ user, accounts, categories, today, account: known, first, onBill, onDone }: Props) {
  const [pages, setPages] = useState([first]);
  const rows = useMemo(() => pages.reduce<Row[]>((all, p, page) => mergeRows(all, p.list.rows.map((r) => ({ ...r, page }))), []), [pages]);
  const [account, setAccount] = useState<number | null>(known ?? null);
  const [check, setCheck] = useState<ListCheck | null>(null);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false); // another screenshot
  const [busy, start] = useTransition();
  const money = (n: number) => formatCurrency(Math.abs(n), user);
  const own = accounts.accounts.filter((a) => a.kind !== "receivable");
  const nameOf = (id: number | null) => own.find((a) => a.id === id)?.name ?? "";

  async function compare(id = account) {
    let answer: ListCheck | undefined;
    const res = await attempt(async () => {
      const r = await matchListAction(rows.map(({ date, time, amount, sure, name, text }) => ({ date, time, amount, sure, name, text })), first.list.head, id);
      answer = r.check;
      return r;
    });
    if (!res.ok || !answer) return setError(res.error ?? "Couldn't compare. Try again.");
    setError(null);
    setCheck(answer);
    setAccount(answer.account_id);
  }
  useEffect(() => {
    start(() => compare());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  const fix = (run: () => Promise<ActionResult>) =>
    start(async () => {
      const res = await attempt(run);
      if (res.ok) await compare();
      else setError(res.error ?? "That didn't work. Try again.");
    });

  function another(job: ScanJob) {
    setReading(true);
    setError(null);
    Promise.all([job.photo, job.result])
      .then(([photo, r]) => (r.list ? setPages((p) => [...p, { list: r.list!, areas: r.areas, photo }]) : setError("No transactions found on that one.")))
      .catch((e: Error) => setError(e.message))
      .finally(() => setReading(false));
  }

  // What's typed or chosen for each one that's missing. The key stays the same when another screenshot is added.
  const keyOf = (d: ListDraft) => `${rows[d.rows[0]].page}:${rows[d.rows[0]].lines[0]}`;
  const list = (check?.drafts ?? []).map((d) => {
    const e = edits[keyOf(d)] ?? {};
    const amount = e.flip ? -d.amount : d.amount;
    const to = e.to ?? (d.other ? `a${d.other}` : `c${d.category_id}`);
    return { d, key: keyOf(d), row: rows[d.rows[0]], amount, on: e.on ?? d.state === "new", item: e.item ?? d.item, to, date: e.date ?? d.date ?? today, asks: !e.to && !d.other && (!d.sure || d.own) };
  });
  const edit = (key: string, patch: Edit) => setEdits((all) => ({ ...all, [key]: { ...all[key], ...patch } }));
  const chosen = list.filter((x) => x.on);
  const nameless = chosen.some((x) => x.to[0] === "c" && !x.item.trim());
  const balance = pages[0].list.balance;
  const days = rows.flatMap((r) => r.date ?? []).sort();

  function save() {
    if (!check) return;
    const entries = chosen.map((x): [string, string][] => {
      const [kind, id] = [x.to[0], x.to.slice(1)];
      const fields: [string, string][] = [["item", x.item.trim() || "Transfer"], ["entry_date", x.date], ["amount", String(Math.abs(x.amount))]];
      if (kind === "a") return [...fields, ["direction", "Transfer"], ["from_account_id", x.amount < 0 ? String(check.account_id) : id], ["to_account_id", x.amount < 0 ? id : String(check.account_id)]];
      return [...fields, ["category_id", id], ["direction", x.amount < 0 ? "Expense" : "Income"], ["account_id", String(check.account_id)]];
    });
    // What the bank calls it and what you call it, also for what was logged already.
    const names = [
      ...check.logged.flatMap(({ row, as }) => (as.length === 1 && categories.some((c) => c.id === as[0].category_id) ? [{ name: rows[row].name, item: as[0].item, category_id: as[0].category_id }] : [])),
      ...chosen.filter((x) => x.to[0] === "c" && x.d.rows.length === 1).map((x) => ({ name: x.row.name, item: x.item.trim(), category_id: Number(x.to.slice(1)) })),
    ];
    start(async () => {
      const res = await attempt(() => saveListAction(entries, names));
      if (!res.ok) return setError(res.error ?? "Couldn't save. Try again.");
      const added = chosen.length ? `Added ${chosen.length === 1 ? "one entry" : `${chosen.length} entries`}` : "Nothing to add";
      // If the screen shows the balance, see if it's right now.
      const name = nameOf(check.account_id);
      let after = "";
      if (balance !== null) {
        const r = await checkBalancesAction([{ id: check.account_id, actual: balance }]).catch(() => null);
        const gap = r?.results?.[0]?.gap;
        if (gap !== undefined) after = gap ? `. ${name} is still ${money(gap)} apart` : `. ${name} matches your bank`;
      }
      onDone(`${added}${after}`, res.ids ?? []);
    });
  }

  const clue = (m: Logged) => ({
    title: `${m.item}, ${short(m.date)}, ${money(m.amount)}`,
    why: "You logged it here, but the bank doesn't show it. Paid some other way, or not at all?",
    fix: m.alone ? ({ do: "move", id: m.id, to: null } as const) : ({ do: "open", href: `/entries?${new URLSearchParams({ q: m.item, account: String(account) })}` } as const),
  });

  return (
    <>
      <div className="list-from">
        <select value={account ?? ""} disabled={Boolean(known) || busy} aria-label="Which account this is" onChange={(e) => { const id = Number(e.target.value); setAccount(id); start(() => compare(id)); }}>
          {account === null && <option value="">Which account?</option>}
          {own.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <span>{rows.length} transaction{rows.length === 1 ? "" : "s"}{days.length > 0 && ` · ${days[0] === days.at(-1) ? short(days[0]) : `${short(days[0])} to ${short(days.at(-1)!)}`}`}</span>
      </div>

      <div className="list-body" aria-busy={busy}>
        {check && !list.length && <p className="check-ok"><CheckCircle2 size={15} /> Everything on it is logged</p>}
        {list.length > 0 && (
          <ul className="list-new">
            {list.map((x) => (
              <li key={x.key} className={x.on ? "" : "off"}>
                <input type="checkbox" checked={x.on} onChange={(e) => edit(x.key, { on: e.target.checked })} aria-label={`Add ${x.item || "this one"}`} />
                <div>
                  <PhotoStrip key={x.key} photo={pages[x.row.page].photo} areas={[around(x.row.lines.map((l) => pages[x.row.page].areas[l]).filter(Boolean))]} />
                  <div className="list-name">
                    {x.to[0] === "a" ? (
                      <b>{x.amount < 0 ? `${nameOf(account)} → ${nameOf(Number(x.to.slice(1)))}` : `${nameOf(Number(x.to.slice(1)))} → ${nameOf(account)}`}</b>
                    ) : (
                      <input value={x.item} onChange={(e) => edit(x.key, { item: e.target.value })} aria-label="What it was" placeholder="What was it?" maxLength={200} />
                    )}
                    <span className={`amount ${x.amount > 0 ? "pos" : ""}`}>{x.amount > 0 ? "+" : "−"}{money(x.amount)}</span>
                  </div>
                  <div className="quick-fields">
                    <select className={x.asks ? "check" : ""} value={x.to} onChange={(e) => edit(x.key, { to: e.target.value })} aria-label={`Category of ${x.item}`}>
                      <optgroup label="Category">{categories.map((c) => <option key={c.id} value={`c${c.id}`}>{c.name}</option>)}</optgroup>
                      <optgroup label={x.amount < 0 ? "Moved to my account" : "Moved from my account"}>{own.filter((a) => a.id !== account).map((a) => <option key={a.id} value={`a${a.id}`}>{x.amount < 0 ? `To ${a.name}` : `From ${a.name}`}</option>)}</optgroup>
                    </select>
                    <input type="date" value={x.date} max={today} onChange={(e) => e.target.value && edit(x.key, { date: e.target.value })} aria-label={`Date of ${x.item}`} />
                    {!x.row.sure && <button type="button" className="chip-button" onClick={() => edit(x.key, { flip: !edits[x.key]?.flip, to: undefined })}><ArrowLeftRight size={12} /> {x.amount < 0 ? "Money out" : "Money in"}</button>}
                  </div>
                  {!x.d.date && !edits[x.key]?.date && <small className="ask">The day isn&apos;t on the picture, so check the date.</small>}
                  {x.d.rows.length > 1 && <small>{x.d.rows.length} days of interest together</small>}
                  {x.d.own && x.asks && <small className="ask">Your own name is on it. Did it come from another account of yours?</small>}
                  {x.d.state === "start" && <small>From the day you entered your starting balance, so it may already be in it.</small>}
                  {x.d.state === "before" && <small>From before your starting balance, so it&apos;s already in it.</small>}
                </div>
              </li>
            ))}
          </ul>
        )}

        {check && check.close.length > 0 && (
          <>
            <div className="section-kicker">Logged with another amount</div>
            <ul className="clue-list">
              {check.close.map(({ row, as }) => (
                <li key={row}>
                  <span className="recent-copy"><b>{as.item}, {short(as.date)}</b><small>You logged {money(as.amount)}, the bank says {money(rows[row].amount)}.</small></span>
                  {as.alone ? <button type="button" className="chip-button strong" disabled={busy} onClick={() => fix(() => patchEntryAction(as.id, { amount: Math.sign(as.amount) * Math.abs(rows[row].amount) }))}>Make it {money(rows[row].amount)}</button> : <small className="muted">Change it under Entries.</small>}
                </li>
              ))}
            </ul>
          </>
        )}
        {check && check.only.length > 0 && (
          <>
            <div className="section-kicker">Only in here</div>
            <ul className="clue-list">{check.only.map((m) => <ClueRow key={m.id} clue={clue(m)} account={check.account_id} {...{ user, accounts, categories, today, busy, fix }} />)}</ul>
          </>
        )}
        {check && check.logged.length > 0 && (
          <details className="extras">
            <summary><CheckCircle2 size={15} /> {check.logged.length} already logged</summary>
            <ul className="list-logged">
              {check.logged.map(({ row, as }) => (
                <li key={row}><span>{as.length ? as.map((m) => m.item).join(" + ") : "Interest"}<small>{[rows[row].name, rows[row].date && short(rows[row].date!)].filter(Boolean).join(" · ")}</small></span><span className="amount">{rows[row].amount > 0 ? "+" : "−"}{money(rows[row].amount)}</span></li>
              ))}
            </ul>
          </details>
        )}
        {onBill && <p className="form-hint">Is this a bill, not a list from your bank? <button type="button" className="link-button" onClick={onBill}>Read it as a bill</button></p>}
      </div>

      <div className="scan-dock">
        {error && <div className="form-error" role="alert" style={{ margin: 0 }}><AlertCircle size={15} /> {error}</div>}
        <div className="scan-two">
          <ScanButton any onScan={another} className={`secondary-button ${reading || busy ? "waiting" : ""}`}>{reading ? "Reading…" : "Add a screenshot"}</ScanButton>
          <button type="button" className="primary-button" disabled={!check || busy || reading || nameless} onClick={save}>
            {!check ? (error && !busy ? "Can't compare" : "Comparing…") : busy ? "Working…" : nameless ? "Give each one a name" : chosen.length ? `Add ${chosen.length === 1 ? "this one" : `these ${chosen.length}`}` : "Done"}
          </button>
        </div>
      </div>
    </>
  );
}

/** One box around all the lines of a transaction. */
function around(areas: Box[]): Box {
  const [left, right] = [Math.min(...areas.map((a) => a.cx - a.w / 2)), Math.max(...areas.map((a) => a.cx + a.w / 2))];
  const [top, bottom] = [Math.min(...areas.map((a) => a.cy - a.h / 2)), Math.max(...areas.map((a) => a.cy + a.h / 2))];
  return { cx: (left + right) / 2, cy: (top + bottom) / 2, w: right - left, h: ((bottom - top) * 1.2) / 1.9, ux: 1, uy: 0 }; // the strip adds its own margin
}
