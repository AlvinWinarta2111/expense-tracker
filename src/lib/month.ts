// "How am I doing this month": what's left to spend, what's still to come, and the pace. Pure helpers, tested in month.test.ts.
import { statDate } from "./stats.ts";
import type { Budget, Recurring } from "./plan.ts";
import type { Entry } from "./types.ts";

const round2 = (n: number) => Math.round(n * 100) / 100;

export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** The day this rule fires in a given month (31 becomes 30/28 in shorter months). */
export function dueDay(rule: Pick<Recurring, "day_of_month">, month: string): number {
  return Math.min(rule.day_of_month, daysInMonth(month));
}

const isSpending = (e: Entry) => e.kind === "normal" && !e.is_income;

/** Whether a month was logged from (nearly) the start. Comparing against a few days of data only misleads. */
export function comparable(entries: Entry[], month: string): boolean {
  return entries.length > 0 && entries.reduce((min, e) => (e.entry_date < min ? e.entry_date : min), "9999") <= `${month}-05`;
}

export type LeftToSpend = {
  budget: number; // all budgets together
  spent: number; // in budgeted categories
  left: number; // negative = over
  awaiting: number; // dinas money that will come back into this month's budgets
  leftAfter: number; // left once the office has paid
  daysLeft: number; // today included
  perDay: number | null; // null when there's nothing left
  perDayAfter: number | null;
  elapsed: number; // share of the month that has gone by, 0..1
};

/** null when there are no budgets. billsToCome (recurring expenses still due) are set aside before the daily amount. */
export function leftToSpend(entries: Entry[], budgets: Budget[], today: string, billsToCome: number): LeftToSpend | null {
  if (!budgets.length) return null;
  const month = today.slice(0, 7);
  const budgeted = new Set(budgets.map((b) => b.category_id));
  const mine = entries.filter((e) => e.month === month && isSpending(e) && budgeted.has(e.category_id));
  const budget = round2(budgets.reduce((s, b) => s + b.amount, 0));
  const spent = round2(mine.reduce((s, e) => s - e.amount, 0));
  const awaiting = round2(mine.filter((e) => e.reimbursable && !e.reimbursed_by).reduce((s, e) => s - e.amount, 0));
  const left = round2(budget - spent);
  const leftAfter = round2(left + awaiting);
  const day = Number(today.slice(8, 10));
  const daysLeft = daysInMonth(month) - day + 1;
  const daily = (amount: number) => (amount - billsToCome > 0 ? Math.floor((amount - billsToCome) / daysLeft) : null);
  return { budget, spent, left, awaiting, leftAfter, daysLeft, perDay: daily(left), perDayAfter: daily(leftAfter), elapsed: day / daysInMonth(month) };
}

export type StillToCome = { income: number; bills: number; items: { item: string; amount: number; date: string }[] };

/** Recurring income and bills that haven't been added yet this month. Transfers (savings) aren't either. */
export function stillToCome(rules: Recurring[], today: string): StillToCome {
  const month = today.slice(0, 7);
  const items = rules
    .filter((r) => r.active && !r.to_account_id && (r.last_run_month ?? "") < month)
    .map((r) => ({ item: r.item, amount: r.amount, date: `${month}-${String(dueDay(r, month)).padStart(2, "0")}` }))
    .sort((a, b) => a.date.localeCompare(b.date));
  return {
    income: items.reduce((s, i) => s + Math.max(i.amount, 0), 0),
    bills: items.reduce((s, i) => s + Math.max(-i.amount, 0), 0),
    items,
  };
}

export type PacePoint = {
  day: number;
  spent: number | null; // running total; null after today
  last: number | null; // running total the month before; null past its last day
  pace: number | null; // an even spend of the whole budget; null without budgets
};

function runningTotals(entries: Entry[], month: string): number[] {
  const perDay = new Array<number>(daysInMonth(month)).fill(0);
  for (const e of entries) if (e.month === month && isSpending(e)) perDay[Number(statDate(e).slice(8, 10)) - 1] -= e.amount;
  let total = 0;
  return perDay.map((x) => (total = round2(total + x)));
}

export function paceSeries(entries: Entry[], budget: number, month: string, today: string): PacePoint[] {
  const days = daysInMonth(month);
  const [y, m] = month.split("-").map(Number);
  const before = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  const now = runningTotals(entries, month);
  const last = runningTotals(entries, before);
  const until = month === today.slice(0, 7) ? Number(today.slice(8, 10)) : month < today.slice(0, 7) ? days : 0;
  return now.map((spent, i) => ({ day: i + 1, spent: i < until ? spent : null, last: last[i] ?? null, pace: budget ? Math.round((budget * (i + 1)) / days) : null }));
}
