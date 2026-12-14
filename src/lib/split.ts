// "Paid for others" and "Settle up": pure helpers, no database access, so they can be tested on their own.
//
// How money is recorded (all rows of one action share a link_id):
//   Bill 300k from Seabank, Daniel's share 200k →
//     Seabank −100k (your category: your spending)
//     Seabank −200k → Owed to me +200k (transfer, counterparty Daniel: not spending)
//   Daniel sends 195k into Seabank → Owed to me −195k → Seabank +195k (transfer)
//     "Let the rest go": Owed to me −5k in a spending category (it becomes your spending)
//     Overpaid by 390 and "count as income": Owed to me +390 in the Income category
import type { Entry } from "./types";

export type Share = { name: string; amount: number };

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** Same person whatever the spelling of case or spaces: "daniel " = "Daniel". */
export const personKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

export const cleanName = (name: string) => name.trim().replace(/\s+/g, " ").slice(0, 60);

/**
 * Reads the "paid for others" rows from the form (parallel name / amount lists).
 * Blank rows are skipped. The same person twice is merged. Returns an error message for bad input.
 */
export function parseShares(names: string[], amounts: string[]): Share[] | string {
  const merged = new Map<string, Share>();
  for (let i = 0; i < Math.max(names.length, amounts.length); i++) {
    const name = cleanName(names[i] ?? "");
    const raw = String(amounts[i] ?? "").trim();
    if (!name && !raw) continue;
    const amount = Number(raw.replace(/[^\d.-]/g, ""));
    if (!name) return "Give each share a name.";
    if (!raw || !Number.isFinite(amount) || amount <= 0) return `Enter how much ${name} owes you.`;
    const key = personKey(name);
    const cur = merged.get(key);
    merged.set(key, { name: cur?.name ?? name, amount: round2((cur?.amount ?? 0) + amount) });
  }
  return [...merged.values()];
}

/** Even split between you and `people` friends. Each friend's share is rounded; you keep the remainder. */
export function evenShare(gross: number, people: number, decimals: number): number {
  if (gross <= 0 || people <= 0) return 0;
  const f = 10 ** decimals;
  return Math.floor((gross / (people + 1)) * f) / f;
}

export type BillSplit = { mine: number; others: number; cashPart: number; mineFromCash: number };

/**
 * Splits a bill into your spending and what others owe.
 * cashPart is what the paying account paid (the rest was points); others' shares come out of that.
 */
export function splitBill(gross: number, points: number, shares: Share[]): BillSplit | string {
  const others = round2(shares.reduce((s, x) => s + x.amount, 0));
  const cashPart = round2(gross - points);
  if (others > cashPart + 0.004) {
    return points > 0
      ? "Other people's shares can't be more than the part you paid from the account (the points part is yours)."
      : "Other people's shares can't be more than the bill.";
  }
  return { mine: round2(gross - others), others, cashPart, mineFromCash: round2(cashPart - others) };
}

export type SettlePlan = {
  received: number; // money in (negative = you paid them back)
  diff: number; // owed − received: > 0 still owed, < 0 overpaid
  letGo: number; // becomes your spending
  extraIncome: number; // becomes income
  remaining: number; // still owed after this (negative = you owe them)
};

/**
 * What a settle-up does. resolve = "keep" leaves any difference on the person; "close" brings them to zero.
 * received is negative only when you owed them (they had paid extra) and you paid them back.
 */
export function planSettle(owed: number, received: number, resolve: "keep" | "close"): SettlePlan | string {
  if (!Number.isFinite(received)) return "Enter the amount you received.";
  if (received < 0 && owed >= 0) return "Enter the amount you received.";
  if (received > 0 && owed < 0) return "You owe them, so enter what you paid back.";
  const diff = round2(owed - received);
  const close = resolve === "close" && Math.abs(diff) >= 0.005;
  if (Math.abs(received) < 0.005 && !close) return owed < 0 ? "Enter what you paid back." : "Enter the amount you received, or choose to let the rest go.";
  return {
    received: round2(received),
    diff,
    letGo: close && diff > 0 ? diff : 0,
    extraIncome: close && diff < 0 ? -diff : 0,
    remaining: close ? 0 : diff,
  };
}

export type PersonBalance = {
  key: string;
  name: string; // first spelling used (so "Kw" stays "Kw" after a later "kw")
  balance: number; // > 0 they owe you, < 0 you owe them
  lastDate: string;
  count: number;
  lastCategoryId: number | null; // category of the latest bill you paid for them (default for "let go")
};

/** Balance per person in the "Owed to me" account(s). */
export function owedByPerson(entries: Entry[], receivableIds: number[]): PersonBalance[] {
  const ids = new Set(receivableIds);
  // Category of the bill each IOU belongs to: the normal expense row sharing its link_id.
  const billCategory = new Map<string, number>();
  for (const e of entries) if (e.link_id && e.kind === "normal" && !e.is_income && e.account_id !== null && !ids.has(e.account_id)) billCategory.set(e.link_id, e.category_id);

  const map = new Map<string, PersonBalance>();
  for (const e of entries) {
    if (e.account_id === null || !ids.has(e.account_id) || !e.counterparty) continue;
    const key = personKey(e.counterparty);
    const cur = map.get(key) ?? { key, name: cleanName(e.counterparty), balance: 0, lastDate: e.entry_date, count: 0, lastCategoryId: null };
    cur.balance = round2(cur.balance + e.amount);
    cur.count += 1;
    if (e.entry_date >= cur.lastDate) cur.lastDate = e.entry_date;
    if (e.amount > 0 && e.link_id && billCategory.has(e.link_id)) cur.lastCategoryId = billCategory.get(e.link_id)!;
    map.set(key, cur);
  }
  return [...map.values()].sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
}
