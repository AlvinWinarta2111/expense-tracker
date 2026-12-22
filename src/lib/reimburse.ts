// Dinas: expenses the office pays back later. Pure helpers, tested in reimburse.test.ts.
//
// A dinas expense counts toward your budget like any other. When the office pays, it sends ONE total
// (expenses + allowance). The ticked expenses go back to the category and month they came from,
// so that month's budget recovers even if the money arrives later. Whatever is left over is the allowance.

import type { Entry } from "./types.ts";

export type PayoutItem = { id: number; item: string; amount: number; category_id: number; date: string }; // amount is negative; date = the month it counts toward

export type PayoutGroup = {
  category_id: number;
  month: string; // YYYY-MM
  lastDate: string; // latest expense in the group: the date the payback counts toward
  items: PayoutItem[];
  due: number; // what these expenses cost
  amount: number; // what the payout covers of it
};

export type PayoutPlan = {
  groups: PayoutGroup[];
  due: number; // all ticked expenses
  extra: number; // received beyond the expenses: your allowance
  short: number; // expenses not covered: stays as your own spending
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Expenses the office still owes you for, oldest first. */
export function awaitingOffice(entries: Entry[]): { items: Entry[]; total: number } {
  const items = entries.filter((e) => e.reimbursable && !e.reimbursed_by && e.amount < 0);
  return { items, total: round2(items.reduce((s, e) => s - e.amount, 0)) };
}

export type Payback = {
  id: number; // deleting this entry undoes the whole payback
  from: "office" | "friend";
  title: string;
  date: string;
  amount: number; // negative when you paid a friend back
  account: string | null;
  detail: string;
};

/** Money that came back: office payouts and friends who settled up, newest first. One line per payback. */
export function paybackHistory(entries: Entry[], receivableIds: number[]): Payback[] {
  const payouts = new Set(entries.map((e) => e.reimbursed_by).filter(Boolean));
  const owed = new Set(receivableIds);
  const byPayout = new Map<string, Payback>();
  const out: Payback[] = [];
  for (const e of entries) {
    if (e.link_id && payouts.has(e.link_id)) {
      const cur = byPayout.get(e.link_id);
      const part = e.item.replace(/^Paid back by office · /, "");
      if (cur) {
        cur.amount = round2(cur.amount + e.amount);
        cur.detail += `, ${part}`;
      } else {
        const p: Payback = { id: e.id, from: "office", title: "Office payout", date: e.entry_date, amount: e.amount, account: e.account_name, detail: part };
        byPayout.set(e.link_id, p);
        out.push(p);
      }
    } else if (e.kind === "transfer" && e.counterparty && e.item.startsWith("Settle up") && !(e.account_id !== null && owed.has(e.account_id))) {
      out.push({ id: e.id, from: "friend", title: e.amount > 0 ? `${e.counterparty} paid you back` : `You paid ${e.counterparty} back`, date: e.entry_date, amount: e.amount, account: e.account_name, detail: e.note ?? "" });
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
}

export function planPayout(items: PayoutItem[], received: number): PayoutPlan | string {
  if (!Number.isFinite(received) || received <= 0) return "Enter the total the office paid.";
  const map = new Map<string, PayoutGroup>();
  let left = received; // paid less than ticked: the oldest expenses are covered first
  for (const it of [...items].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)) {
    const month = it.date.slice(0, 7);
    const key = `${month}|${it.category_id}`;
    const g = map.get(key) ?? { category_id: it.category_id, month, lastDate: it.date, items: [], due: 0, amount: 0 };
    g.items.push(it);
    g.due = round2(g.due - it.amount);
    const covered = round2(Math.min(-it.amount, left));
    g.amount = round2(g.amount + covered);
    left = round2(left - covered);
    if (it.date > g.lastDate) g.lastDate = it.date;
    map.set(key, g);
  }
  const groups = [...map.values()];
  const due = round2(groups.reduce((s, g) => s + g.due, 0));
  return { groups, due, extra: left, short: round2(Math.max(due - received, 0)) };
}
