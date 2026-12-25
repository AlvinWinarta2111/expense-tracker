// Server-only. When balances were compared with the bank, and how the bank spells your shops (migration 006).
import { dateOf, isMissingSchema, supabase } from "./data";
import { lastChecks, type Check, type LastCheck } from "./gap";
import type { Entry } from "./types";

/** The latest checks, newest first. Empty when the database update hasn't been run yet. */
export async function getChecks(userId: string): Promise<Check[]> {
  const { data, error } = await supabase().from("balance_checks").select("account_id, checked_at, apart").eq("user_id", userId).order("checked_at", { ascending: false }).limit(300);
  if (isMissingSchema(error)) return [];
  if (error) throw new Error(`Loading balance checks failed: ${error.message}`);
  return (data ?? []).map((c: { account_id: number; checked_at: string; apart: number | string }) => ({ ...c, apart: Number(c.apart) }));
}

export async function saveChecks(userId: string, rows: { account_id: number; actual: number; found: number; apart: number }[]) {
  if (!rows.length) return;
  const { error } = await supabase().from("balance_checks").insert(rows.map((r) => ({ ...r, user_id: userId })));
  if (error && !isMissingSchema(error)) throw new Error(error.message);
}

/** Per account: when its balance was last right, with the date in the app's timezone. */
export function checkedOn(entries: Entry[], checks: Check[]): Map<number, LastCheck & { on: string }> {
  return new Map([...lastChecks(entries, checks)].map(([id, c]) => [id, { ...c, on: dateOf(c.at) }]));
}
