// The day-by-day list of entries. Turns database rows into what you'd expect to see:
// a transfer or a friend paying you back is one line (not two), and a split bill shows your friends' parts on it.
// Pure helpers, tested in activity.test.ts.
import type { Share } from "./split.ts";
import type { Entry } from "./types.ts";

export type ActivityRow = {
  entry: Entry; // the row to edit or delete (linked rows go along)
  title: string;
  amount: number; // signed; for tone "move" the amount moved
  tone: "out" | "in" | "move";
  shares: Share[]; // what friends owe for this bill
  splittable: boolean; // false for the points part of a split bill: friends' parts are on its main row
  tags: string[];
  locked: string | null; // why it can't be edited; null = editable
  goesToo: { title: string; amount: number }[]; // what else is deleted with it (friends' parts of a bill are in shares)
};
export type ActivityDay = { date: string; spent: number; rows: ActivityRow[] };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

/** The bill a friend's share belongs to: the spending row saved together with it. */
const isBill = (e: Entry) => e.kind === "normal" && !e.is_income && !e.counterparty && Boolean(e.link_id);

/**
 * Friends' parts of split bills. A bill paid partly with points has more than one row;
 * the friends' parts belong to the first one (the part paid from your account).
 */
export function splitBills(entries: Entry[]): { shares: Map<number, Share[]>; links: Set<string>; otherRows: Set<number> } {
  const holder = new Map<string, number>(); // link_id → first spending row
  for (const e of entries) if (isBill(e)) holder.set(e.link_id!, Math.min(e.id, holder.get(e.link_id!) ?? e.id));
  const noteOf = new Map(entries.map((e) => [e.id, e.note]));
  const shares = new Map<number, Share[]>();
  const links = new Set<string>();
  for (const e of entries) {
    const id = e.link_id ? holder.get(e.link_id) : undefined;
    if (id === undefined || e.kind !== "transfer" || !e.counterparty || e.amount <= 0) continue;
    links.add(e.link_id!);
    const had = e.note && e.note !== noteOf.get(id) ? { note: e.note } : {}; // what they had, on a scanned bill
    shares.set(id, [...(shares.get(id) ?? []), { name: e.counterparty, amount: e.amount, ...had }]);
  }
  const otherRows = new Set(entries.filter((e) => isBill(e) && holder.get(e.link_id!) !== e.id).map((e) => e.id));
  return { shares, links, otherRows };
}

/** link_ids of office payouts. */
export const payoutLinks = (all: Entry[]) => new Set(all.map((e) => e.reimbursed_by).filter((x): x is string => Boolean(x)));

/** `all`: every entry, when `entries` is a filtered list. What a row belongs to may be outside the filter (another month, another type). */
export function toActivity(entries: Entry[], receivableIds: number[], all: Entry[] = entries): ActivityDay[] {
  const owed = new Set(receivableIds);
  const split = splitBills(all);
  const payouts = payoutLinks(all);
  const groups = new Map<string, Entry[]>();
  for (const e of all) if (e.link_id) groups.set(e.link_id, [...(groups.get(e.link_id) ?? []), e]);
  const legs = new Map<string, number>();
  for (const e of entries) if (e.kind === "transfer" && e.link_id) legs.set(e.link_id, (legs.get(e.link_id) ?? 0) + 1);

  const days = new Map<string, ActivityDay>();
  for (const e of entries) {
    const row = toRow(e);
    if (!row) continue;
    const day = days.get(e.entry_date) ?? { date: e.entry_date, spent: 0, rows: [] };
    day.rows.push(row);
    if (e.kind === "normal" && !e.is_income && e.amount < 0) day.spent -= e.amount;
    days.set(e.entry_date, day);
  }
  const list = [...days.values()].sort((a, b) => b.date.localeCompare(a.date));
  for (const d of list) d.rows.sort((a, b) => b.entry.id - a.entry.id);
  return list;

  /** The other things that were saved together with this row, each named once. */
  function together(e: Entry): ActivityRow["goesToo"] {
    const out: ActivityRow["goesToo"] = [];
    for (const x of (e.link_id && groups.get(e.link_id)) || []) {
      if (x.id === e.id) continue;
      const amount = Math.abs(x.amount);
      if (x.kind === "transfer" && x.counterparty) {
        if (x.account_id !== null && owed.has(x.account_id)) continue; // the other side of the same movement
        if (!split.links.has(x.link_id!)) out.push({ title: x.amount > 0 ? `${x.counterparty} paid you back` : `You paid ${x.counterparty} back`, amount });
        else if (!split.shares.has(e.id)) out.push({ title: `${x.counterparty}'s part`, amount });
      } else if (x.kind === "transfer") {
        if (x.amount < 0 && e.kind !== "transfer") out.push({ title: x.item.replace(/^Transfer · /, ""), amount });
      } else {
        out.push({ title: x.note?.includes("paid with points") ? `${x.item} (points)` : x.item, amount });
      }
    }
    return out;
  }

  function toRow(e: Entry): ActivityRow | null {
    const base = { entry: e, title: e.item, amount: e.amount, shares: split.shares.get(e.id) ?? [], splittable: !split.otherRows.has(e.id), tags: [] as string[], goesToo: together(e) };
    if (e.kind === "transfer") {
      if (e.counterparty) {
        if (e.link_id && split.links.has(e.link_id)) return null; // shown on the bill
        if (e.account_id !== null && owed.has(e.account_id)) return null; // the other side is the one that moved in your account
        const title = e.amount > 0 ? `${e.counterparty} paid you back` : e.item.startsWith("Settle up") ? `You paid ${e.counterparty} back` : e.item;
        return { ...base, title, amount: Math.abs(e.amount), tone: "move", locked: "Made by Settle up. To change it, delete it and settle up again." };
      }
      const paired = (e.link_id && (legs.get(e.link_id) ?? 0) > 1) || false;
      if (paired && e.amount > 0) return null; // the side it left from is shown instead
      return { ...base, title: e.item.replace(/^Transfer · /, ""), amount: paired ? -e.amount : e.amount, tone: "move", locked: "Transfers can't be edited. Delete it and add it again." };
    }
    if (e.kind === "cashback") return { ...base, tone: "in", locked: "Cashback goes with its bill. Delete it and add the bill again." };

    const payout = Boolean(e.link_id && payouts.has(e.link_id));
    const tags = [];
    if (e.reimbursable) tags.push(e.reimbursed_by ? "Dinas · paid back" : "Dinas · awaiting");
    if (e.month !== e.entry_date.slice(0, 7)) tags.push(`Counts in ${monthName(e.month)}`);
    // A friend paid for it (quick add "dibayarin …", or Settle up → Bought me something). "Let go" rows come from Settle up too.
    const paidBy = Boolean(e.counterparty) && e.amount < 0 && !e.item.startsWith("Let go ·");
    if (paidBy) tags.push(`Paid by ${e.counterparty}`);
    const locked = e.counterparty
      ? paidBy
        ? `${e.counterparty} paid for this. To change it, delete it and add it again.`
        : `Came from settling up with ${e.counterparty}. Delete it and settle up again.`
      : payout
        ? "Part of an office payout. Undo the payout to change it."
        : null;
    return { ...base, tone: e.amount > 0 ? "in" : "out", tags, locked };
  }
}

/** The account's balance after each line of the list, like a bank statement. A split bill is one line. */
export function balanceAfter(entries: Entry[], accountId: number): Record<number, number> {
  const out: Record<number, number> = {};
  const lineOf = new Map<string, number>(); // split bill → the row it's shown on
  let sum = 0;
  for (const e of [...entries].sort((a, b) => a.entry_date.localeCompare(b.entry_date) || a.id - b.id)) {
    if (e.account_id !== accountId) continue;
    sum = Math.round((sum + e.amount) * 100) / 100;
    const bill = e.link_id && (isBill(e) || (e.kind === "transfer" && e.counterparty)) ? e.link_id : null;
    const line = (bill && lineOf.get(bill)) || e.id;
    if (bill) lineOf.set(bill, line);
    out[line] = sum;
  }
  return out;
}

export type EntryFilter = {
  q?: string;
  month?: string; // YYYY-MM, by the date it happened
  category?: number;
  account?: number;
  type?: "expense" | "income" | "transfer" | "cashback";
};

/** Rows that match, plus the other rows saved together with them (so a split bill stays whole). */
export function filterEntries(entries: Entry[], f: EntryFilter): Entry[] {
  const q = f.q?.trim().toLowerCase() ?? "";
  const digits = /^[\d.,]+$/.test(q) ? q.replace(/[.,]/g, "") : "";
  const bills = new Set(entries.filter(isBill).map((e) => e.link_id));
  // The rows that make up a split bill: the bill itself and your friends' parts.
  const splitOf = (e: Entry) => (e.link_id && bills.has(e.link_id) && (isBill(e) || (e.kind === "transfer" && e.counterparty)) ? e.link_id : null);
  const ofType = (e: Entry) => {
    if (!f.type) return true;
    if (f.type === "cashback") return e.kind === "cashback";
    if (f.type === "transfer") return e.kind === "transfer" && !splitOf(e); // friends' parts belong to the bill
    return e.kind === "normal" && e.is_income === (f.type === "income");
  };
  const matches = (e: Entry) =>
    (!f.month || e.entry_date.startsWith(f.month)) &&
    (!f.category || e.category_id === f.category) &&
    (!f.account || e.account_id === f.account) &&
    ofType(e) &&
    (!q ||
      [e.item, e.note, e.category_name, e.account_name, e.counterparty].some((s) => s?.toLowerCase().includes(q)) ||
      (digits.length > 0 && String(Math.abs(e.amount)) === digits));
  const hits = entries.filter(matches);
  const ids = new Set(hits.map((e) => e.id));
  const whole = new Set(hits.map(splitOf).filter(Boolean));
  return entries.filter((e) => ids.has(e.id) || whole.has(splitOf(e)));
}
