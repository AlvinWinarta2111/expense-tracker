// "How am I doing this month": what's left to spend, what's still to come, and the pace. Pure helpers, tested in month.test.ts.
import { statDate } from "./stats.ts";
import type { Budget, Recurring } from "./plan.ts";
import type { Account, Entry } from "./types.ts";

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

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

export type UntilPayday = {
  account: string; // the one you pay most things from
  balance: number;
  date: string; // payday
  days: number; // from today up to and including payday
  perDay: number; // what it can take per day until then
  usual: number | null; // what left it per day in the last four weeks; null = too short to say
  dry: string | null; // the day it's empty at that pace, if that's no later than payday
};

/**
 * Real money instead of budgets: does the account you live from last until your next recurring income?
 * null when there's no payday, or no single account that pays for most things.
 */
export function untilPayday(entries: Entry[], accounts: Account[], rules: Recurring[], today: string): UntilPayday | null {
  const month = today.slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  const paydays = rules.filter((r) => r.active && r.amount > 0 && !r.to_account_id).map((r) => {
    const at = (r.last_run_month ?? "") < month ? month : next;
    return `${at}-${String(dueDay(r, at)).padStart(2, "0")}`;
  });
  const date = paydays.sort()[0];
  if (!date || date <= today) return null;

  const kindOf = new Map(accounts.map((a) => [a.id, a.kind]));
  const from = addDays(today, -28);
  const paid = entries.filter((e) => isSpending(e) && e.amount < 0 && e.entry_date >= from && ["bank", "ewallet", "cash"].includes(kindOf.get(e.account_id!) ?? ""));
  const uses = new Map<number, number>();
  for (const e of paid) uses.set(e.account_id!, (uses.get(e.account_id!) ?? 0) + 1);
  const [id, n] = [...uses].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
  if (n < 10 || n * 2 < paid.length) return null;
  const rows = entries.filter((e) => e.account_id === id);
  const balance = round2(rows.reduce((s, e) => s + e.amount, 0));
  if (balance <= 0) return null;

  // What left it: spending, and topping up a wallet or paying from another account. Not what you moved to another bank
  // account to keep, or what friends will pay back.
  const to = new Map(entries.filter((e) => e.kind === "transfer" && e.link_id && e.amount > 0).map((e) => [e.link_id, e.account_id]));
  const bought = new Set(entries.filter((e) => isSpending(e) && e.link_id && to.get(e.link_id) === e.account_id).map((e) => e.link_id));
  const topUp = (e: Entry) => e.kind === "transfer" && !e.counterparty && to.has(e.link_id) && (bought.has(e.link_id) || ["ewallet", "cash", "points"].includes(kindOf.get(to.get(e.link_id)!) ?? ""));
  const gone = (e: Entry) => e.amount < 0 && (e.kind === "normal" || topUp(e));
  const start = rows.reduce((min, e) => (e.entry_date < min ? e.entry_date : min), today);
  const since = start > from ? start : from;
  const span = daysBetween(since, today); // today isn't over yet
  const usual = span < 10 ? null : Math.round(rows.filter((e) => gone(e) && e.entry_date >= since && e.entry_date < today).reduce((s, e) => s - e.amount, 0) / span);

  const days = daysBetween(today, date) + 1;
  const dry = usual && balance / usual < days ? addDays(today, Math.floor(balance / usual)) : null;
  return { account: accounts.find((a) => a.id === id)!.name, balance, date, days, perDay: Math.floor(balance / days), usual, dry };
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
