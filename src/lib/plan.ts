// Server-only. Monthly budgets and recurring entries.
import { randomUUID } from "node:crypto";
import { cache } from "react";
import { getSystemCategories, supabase, todayISO } from "./data";

function unavailable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return ["42P01", "42501", "PGRST205"].includes(error.code ?? "") || /does not exist|could not find|permission denied/i.test(error.message ?? "");
}

// ---------- budgets ----------

export type Budget = { category_id: number; amount: number };

export async function getBudgets(userId: string): Promise<{ ready: boolean; budgets: Budget[] }> {
  const { data, error } = await supabase().from("budgets").select("category_id, amount").eq("user_id", userId);
  if (unavailable(error)) return { ready: false, budgets: [] };
  if (error) throw new Error(`Loading budgets failed: ${error.message}`);
  return { ready: true, budgets: (data ?? []).map((b: { category_id: number; amount: number | string }) => ({ category_id: b.category_id, amount: Number(b.amount) })) };
}

/** Sets each category's budget; 0 removes it. */
export async function saveBudgets(userId: string, rows: Budget[]) {
  const keep = rows.filter((r) => r.amount > 0);
  const drop = rows.filter((r) => !(r.amount > 0)).map((r) => r.category_id);
  if (keep.length) {
    const { error } = await supabase()
      .from("budgets")
      .upsert(keep.map((r) => ({ user_id: userId, category_id: r.category_id, amount: r.amount })), { onConflict: "user_id,category_id" });
    if (error) throw new Error(error.message);
  }
  if (drop.length) {
    const { error } = await supabase().from("budgets").delete().eq("user_id", userId).in("category_id", drop);
    if (error) throw new Error(error.message);
  }
}

// ---------- recurring ----------

export type Recurring = {
  id: number;
  user_id: string;
  item: string;
  category_id: number;
  amount: number; // signed
  account_id: number | null; // for transfers: the "from" account
  to_account_id: number | null; // set = this rule is a transfer (amount is the positive amount moved)
  hour: number; // earliest hour on the due day (Asia/Jakarta), e.g. 15 for salary at ~3pm
  day_of_month: number;
  note: string;
  payment_method: string | null;
  active: boolean;
  last_run_month: string | null;
};

type RawRecurring = Omit<Recurring, "amount"> & { amount: number | string };
const toRecurring = (r: RawRecurring): Recurring => ({ ...r, amount: Number(r.amount), to_account_id: r.to_account_id ?? null, hour: Number(r.hour ?? 0) });

export async function getRecurring(userId: string): Promise<{ ready: boolean; items: Recurring[] }> {
  const { data, error } = await supabase().from("recurring").select("*").eq("user_id", userId).order("day_of_month").order("id");
  if (unavailable(error)) return { ready: false, items: [] };
  if (error) throw new Error(`Loading recurring entries failed: ${error.message}`);
  return { ready: true, items: ((data ?? []) as RawRecurring[]).map(toRecurring) };
}

export async function insertRecurring(userId: string, r: Omit<Recurring, "id" | "user_id" | "active">) {
  const { error } = await supabase().from("recurring").insert({ ...r, user_id: userId, active: true });
  if (error) throw new Error(error.message);
}

export async function updateRecurring(userId: string, id: number, patch: Partial<Pick<Recurring, "active">>) {
  const { error } = await supabase().from("recurring").update(patch).eq("id", id).eq("user_id", userId);
  if (error) throw new Error(error.message);
}

export async function deleteRecurring(userId: string, id: number) {
  const { error } = await supabase().from("recurring").delete().eq("id", id).eq("user_id", userId);
  if (error) throw new Error(error.message);
}

function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** The day this rule fires in a given month (31 becomes 30/28 in shorter months). */
export function dueDay(rule: Pick<Recurring, "day_of_month">, month: string): number {
  return Math.min(rule.day_of_month, daysInMonth(month));
}

/** Current hour (0-23) in the app's timezone. */
export function currentHour(): number {
  const tz = process.env.APP_TIMEZONE || "Asia/Jakarta";
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", hourCycle: "h23" }).format(new Date()));
}

export function isDue(rule: Pick<Recurring, "day_of_month" | "active" | "last_run_month" | "hour">, today: string, hourNow: number): boolean {
  const month = today.slice(0, 7);
  if (!rule.active) return false;
  if (rule.last_run_month && rule.last_run_month >= month) return false;
  const day = Number(today.slice(8, 10));
  const due = dueDay(rule, month);
  return day > due || (day === due && hourNow >= (rule.hour ?? 0));
}

/**
 * Adds this month's entry for every due rule. Safe to call often and from several places at once:
 * each rule is "claimed" for the month with a conditional update before its entry is inserted.
 * userId = undefined runs for every user (used by the daily cron).
 */
export async function runRecurring(userId?: string): Promise<number> {
  const today = todayISO();
  const hourNow = currentHour();
  const month = today.slice(0, 7);
  let q = supabase().from("recurring").select("*").eq("active", true);
  if (userId) q = q.eq("user_id", userId);
  const { data, error } = await q;
  if (unavailable(error)) return 0;
  if (error) throw new Error(error.message);

  let added = 0;
  for (const rule of ((data ?? []) as RawRecurring[]).map(toRecurring)) {
    if (!isDue(rule, today, hourNow)) continue;
    const claim = await supabase()
      .from("recurring")
      .update({ last_run_month: month })
      .eq("id", rule.id)
      .or(`last_run_month.is.null,last_run_month.lt.${month}`)
      .select("id");
    if (claim.error) throw new Error(claim.error.message);
    if (!claim.data?.length) continue; // another request already added it

    const day = String(dueDay(rule, month)).padStart(2, "0");
    const base = {
      user_id: rule.user_id,
      item: rule.item,
      entry_date: `${month}-${day}`,
      note: rule.note ? `${rule.note} · recurring` : "recurring",
    };
    let rows: Record<string, unknown>[];
    if (rule.to_account_id) {
      // Transfer (e.g. savings): two linked legs in the Transfer category, not income or spending.
      const { transfer } = await getSystemCategories();
      if (!transfer) throw new Error("Transfer category is missing.");
      const link = randomUUID();
      const amt = Math.abs(rule.amount);
      rows = [
        { ...base, category_id: transfer.id, amount: -amt, account_id: rule.account_id, payment_method: null, link_id: link },
        { ...base, category_id: transfer.id, amount: amt, account_id: rule.to_account_id, payment_method: null, link_id: link },
      ];
    } else {
      rows = [{ ...base, category_id: rule.category_id, amount: rule.amount, account_id: rule.account_id, payment_method: rule.payment_method }];
    }
    const { error: insErr } = await supabase().from("entries").insert(rows);
    if (insErr) {
      // Give the month back so it's retried next time.
      await supabase().from("recurring").update({ last_run_month: rule.last_run_month }).eq("id", rule.id);
      throw new Error(insErr.message);
    }
    added++;
  }
  return added;
}

/**
 * Page-load catch-up. Runs at most once per user per hour on each server instance, so normal navigation
 * costs no extra database trip. The daily cron and the recurring actions also run it. Never breaks the page.
 */
const lastCatchUp = new Map<string, string>();
export const catchUpRecurring = cache(async (userId: string) => {
  // Once per hour (not per day), so an entry with an earliest time (e.g. salary at 15:00) shows up that afternoon.
  const slot = `${todayISO()}T${currentHour()}`;
  if (lastCatchUp.get(userId) === slot) return 0;
  try {
    const added = await runRecurring(userId);
    lastCatchUp.set(userId, slot);
    return added;
  } catch (e) {
    console.error("recurring catch-up failed:", (e as Error).message);
    return 0;
  }
});
