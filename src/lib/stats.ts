// Same maths as views/home.py and views/analytics.py, extended for transfers and cashback:
//   income   = normal entries in income categories
//   spent    = normal expenses at full bill price (including the part paid with points)
//   cashback = cashback/points earned
//   saved    = income - spent + cashback   (same result as the old "bill minus cashback" method)
// Transfers move money between accounts and are left out of income/spent.
import type { Account, Entry } from "./types";

export type MonthStats = { income: number; spent: number; cashback: number; saved: number };

export function monthStats(entries: Entry[], month: string): MonthStats {
  let income = 0;
  let spent = 0;
  let cashback = 0;
  for (const e of entries) {
    if (e.month !== month) continue;
    if (e.kind === "cashback") cashback += e.amount;
    else if (e.kind === "transfer") continue;
    else if (e.is_income) income += e.amount;
    else spent -= e.amount;
  }
  return { income, spent, cashback, saved: income - spent + cashback };
}

export function pctDelta(cur: number, prev: number): number | null {
  if (!prev) return null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

export type CategoryTotal = { name: string; category_id: number; total: number; pct: number; color: string | null };

export function spendingByCategory(entries: Entry[], month: string): CategoryTotal[] {
  const map = new Map<string, { total: number; color: string | null; category_id: number }>();
  for (const e of entries) {
    if (e.month !== month || e.is_income || e.kind !== "normal") continue;
    const key = e.category_name ?? "Uncategorised";
    const cur = map.get(key) ?? { total: 0, color: e.category_color, category_id: e.category_id };
    cur.total += e.amount;
    map.set(key, cur);
  }
  // Spending is negative, so flip the sign. Refunds/reimbursements are positive and reduce it; a category
  // that got back more than it spent this month shows 0 (Math.abs used to show that as spending).
  const rows = [...map.entries()].map(([name, v]) => ({ name, category_id: v.category_id, total: Math.max(-v.total, 0), color: v.color }));
  const sum = rows.reduce((s, r) => s + r.total, 0);
  return rows
    .map((r) => ({ ...r, pct: sum ? Math.round((r.total / sum) * 1000) / 10 : 0 }))
    .sort((a, b) => b.total - a.total);
}

export type TrendPoint = { month: string; income: number; spent: number; cashback: number; saved: number };

export function monthlyTrend(entries: Entry[]): TrendPoint[] {
  const months = [...new Set(entries.map((e) => e.month))].sort();
  return months.map((m) => ({ month: m, ...monthStats(entries, m) }));
}

export function allMonths(entries: Entry[]): string[] {
  return [...new Set(entries.map((e) => e.month))].sort().reverse();
}

export type AccountBalance = {
  account: Account | null; // null = "Unassigned" (entries logged before accounts existed, or without one)
  balance: number;
  monthIn: number;
  monthOut: number;
  count: number;
};

/** Balance per account. Unassigned + all accounts always adds up to the overall balance. */
export function accountBalances(entries: Entry[], accounts: Account[], month: string): { rows: AccountBalance[]; unassigned: AccountBalance } {
  const byId = new Map<number, AccountBalance>(accounts.map((a) => [a.id, { account: a, balance: 0, monthIn: 0, monthOut: 0, count: 0 }]));
  const unassigned: AccountBalance = { account: null, balance: 0, monthIn: 0, monthOut: 0, count: 0 };
  // Starting balances aren't real money moving this month: either a transfer out of "Unassigned",
  // or a one-legged opening balance (a transfer row with no other side).
  const legs = new Map<string, number>();
  for (const e of entries) if (e.kind === "transfer" && e.link_id) legs.set(e.link_id, (legs.get(e.link_id) ?? 0) + 1);
  const allocations = new Set(
    entries.filter((e) => e.kind === "transfer" && e.link_id && (e.account_id === null || legs.get(e.link_id) === 1)).map((e) => e.link_id),
  );
  for (const e of entries) {
    // Archived accounts can only be archived at zero balance, so their history is skipped here.
    if (e.account_id !== null && !byId.has(e.account_id)) continue;
    const row = e.account_id !== null ? byId.get(e.account_id)! : unassigned;
    row.balance += e.amount;
    row.count += 1;
    // Real date here, not e.month: a reimbursement counts toward the trip's month for budgets,
    // but the money arrived in the account when it arrived.
    if (e.entry_date.slice(0, 7) === month && !(e.link_id && allocations.has(e.link_id))) {
      if (e.amount >= 0) row.monthIn += e.amount;
      else row.monthOut -= e.amount;
    }
  }
  return { rows: [...byId.values()], unassigned };
}

/** Budget state for colouring: amber from 80% used, red once over. */
export function budgetTone(spent: number, budget: number): "ok" | "warn" | "over" {
  if (!budget) return "ok";
  const r = spent / budget;
  return r > 1 ? "over" : r >= 0.8 ? "warn" : "ok";
}

/** Expenses the office still owes you (dinas), oldest first. */
export function pendingReimbursements(entries: Entry[]): { items: Entry[]; total: number } {
  const items = entries.filter((e) => e.reimbursable && !e.reimbursed_by && e.amount < 0);
  return { items, total: items.reduce((s, e) => s - e.amount, 0) };
}
