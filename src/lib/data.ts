// Server-only. Same queries as db.py, run on the server so the Supabase key never reaches the browser.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Account, AccountKind, AccountsState, Category, CategoryKind, Entry } from "./types";

let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_KEY are not set.");
  client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

/** True when an error means "this table/column doesn't exist yet" (migration not run). */
function isMissingSchema(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return ["42P01", "42703", "PGRST204", "PGRST205"].includes(error.code ?? "") || /does not exist|could not find/i.test(error.message ?? "");
}

export async function getCategories(includeArchived = false): Promise<Category[]> {
  let q = supabase().from("categories").select("*").order("sort_order");
  if (!includeArchived) q = q.eq("archived", false);
  const { data, error } = await q;
  if (error) throw new Error(`Loading categories failed: ${error.message}`);
  return (data ?? []) as Category[];
}

/** The hidden Transfer / Cashback categories added by the migration. */
export async function getSystemCategories(): Promise<{ transfer: Category | null; cashback: Category | null }> {
  const all = await getCategories(true);
  return {
    transfer: all.find((c) => c.kind === "transfer") ?? null,
    cashback: all.find((c) => c.kind === "cashback") ?? null,
  };
}

export async function getAccounts(userId: string): Promise<AccountsState> {
  const { data, error } = await supabase()
    .from("accounts")
    .select("*")
    .eq("user_id", userId)
    .eq("archived", false)
    .order("sort_order")
    .order("id");
  if (isMissingSchema(error)) return { ready: false, accounts: [] };
  if (error) throw new Error(`Loading accounts failed: ${error.message}`);
  return { ready: true, accounts: (data ?? []) as Account[] };
}

type RawEntry = {
  id: number;
  item: string;
  entry_date: string;
  category_id: number;
  amount: number | string;
  note: string | null;
  payment_method?: string | null;
  account_id?: number | null;
  link_id?: string | null;
  reimbursable?: boolean | null;
  reimbursed_by?: string | null;
  budget_date?: string | null;
  categories: { name: string; is_income: boolean; color: string; kind?: CategoryKind } | null;
};

const PAGE = 1000; // Supabase returns at most 1000 rows per request, so page through.

/**
 * Pass the accounts list, or the still-pending getAccounts() promise so both queries run at the same time
 * (account names are only needed after the rows arrive).
 */
export async function getEntries(userId: string, accounts: Account[] | Promise<AccountsState> = []): Promise<Entry[]> {
  const rows: RawEntry[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase()
      .from("entries")
      .select("*, categories(*)")
      .eq("user_id", userId)
      .order("entry_date")
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Loading entries failed: ${error.message}`);
    rows.push(...((data ?? []) as RawEntry[]));
    if (!data || data.length < PAGE) break;
  }

  const accountList = Array.isArray(accounts) ? accounts : (await accounts).accounts;
  const accountName = new Map(accountList.map((a) => [a.id, a.name]));
  let running = 0;
  return rows.map((r) => {
    const amount = Number(r.amount);
    running += amount;
    const accountId = r.account_id ?? null;
    return {
      id: r.id,
      item: r.item,
      entry_date: r.entry_date,
      category_id: r.category_id,
      amount,
      note: r.note ?? null,
      payment_method: r.payment_method ?? null,
      category_name: r.categories?.name ?? null,
      category_color: r.categories?.color ?? null,
      is_income: Boolean(r.categories?.is_income),
      kind: r.categories?.kind ?? "normal",
      account_id: accountId,
      account_name: accountId !== null ? accountName.get(accountId) ?? "Archived account" : null,
      link_id: r.link_id ?? null,
      reimbursable: Boolean(r.reimbursable),
      reimbursed_by: r.reimbursed_by ?? null,
      budget_date: r.budget_date ?? null,
      running_balance: running,
      month: (r.budget_date ?? r.entry_date).slice(0, 7),
    };
  });
}

export type EntryRow = {
  item: string;
  entry_date: string;
  category_id: number;
  amount: number; // signed
  note: string;
  payment_method: string | null;
  account_id?: number | null; // only sent once the migration has run
  link_id?: string | null;
  reimbursable?: boolean; // only sent once the reimbursements migration has run
  budget_date?: string | null;
};

function stripUnset(row: EntryRow) {
  const out: Record<string, unknown> = { ...row };
  if (row.account_id === undefined) delete out.account_id;
  if (row.link_id === undefined) delete out.link_id;
  if (row.reimbursable === undefined) delete out.reimbursable;
  if (row.budget_date === undefined) delete out.budget_date;
  return out;
}

/** Inserts one or more rows in a single request (all succeed or none do). */
export async function insertEntries(userId: string, rows: EntryRow[]) {
  if (!rows.length) return;
  const { error } = await supabase()
    .from("entries")
    .insert(rows.map((r) => ({ ...stripUnset(r), user_id: userId })));
  if (error) throw new Error(error.message);
}

export async function updateEntry(userId: string, id: number, row: EntryRow) {
  const { error } = await supabase().from("entries").update(stripUnset(row)).eq("id", id).eq("user_id", userId);
  if (error) throw new Error(error.message);
}

/** Deletes the given entries plus anything linked to them (other transfer leg, cashback, points payment). */
export async function deleteEntries(userId: string, ids: number[]): Promise<number> {
  if (!ids.length) return 0;
  const { data: picked, error: e1 } = await supabase().from("entries").select("*").eq("user_id", userId).in("id", ids);
  if (e1) throw new Error(e1.message);
  const links = [...new Set((picked ?? []).map((r: { link_id?: string | null }) => r.link_id).filter(Boolean))] as string[];

  let q = supabase().from("entries").delete({ count: "exact" }).eq("user_id", userId);
  q = links.length ? q.or(`id.in.(${ids.join(",")}),link_id.in.(${links.join(",")})`) : q.in("id", ids);
  const { error, count } = await q;
  if (error) throw new Error(error.message);
  // Deleting a reimbursement payout puts its expenses back to "awaiting reimbursement".
  if (links.length) {
    const { error: e2 } = await supabase().from("entries").update({ reimbursed_by: null }).eq("user_id", userId).in("reimbursed_by", links);
    if (e2 && !isMissingSchema(e2)) throw new Error(e2.message);
  }
  return count ?? ids.length;
}

/** Marks reimbursable expenses as paid back by the payout with this link_id. Only touches still-pending rows. */
export async function markReimbursed(userId: string, ids: number[], payout: string): Promise<number> {
  const { data, error } = await supabase()
    .from("entries")
    .update({ reimbursed_by: payout })
    .eq("user_id", userId)
    .eq("reimbursable", true)
    .is("reimbursed_by", null)
    .in("id", ids)
    .select("id");
  if (error) throw new Error(error.message);
  return data?.length ?? 0;
}

/** True once the reimbursements migration (005) has been run. */
export async function reimbursementsReady(): Promise<boolean> {
  const { error } = await supabase().from("entries").select("reimbursable, reimbursed_by, budget_date").limit(1);
  if (isMissingSchema(error)) return false;
  if (error) throw new Error(error.message);
  return true;
}

export async function insertAccount(userId: string, name: string, kind: AccountKind, sortOrder: number): Promise<Account> {
  const { data, error } = await supabase()
    .from("accounts")
    .insert({ user_id: userId, name, kind, sort_order: sortOrder })
    .select()
    .single();
  if (error) {
    if (error.code === "23505") throw new Error(`You already have an account called "${name}".`);
    throw new Error(error.message);
  }
  return data as Account;
}

export async function updateAccount(userId: string, id: number, patch: { name?: string; kind?: AccountKind; archived?: boolean }) {
  const { error } = await supabase().from("accounts").update(patch).eq("id", id).eq("user_id", userId);
  if (error) {
    if (error.code === "23505") throw new Error(`You already have an account called "${patch.name}".`);
    throw new Error(error.message);
  }
}

export async function accountBalance(userId: string, accountId: number): Promise<number> {
  const { data, error } = await supabase().from("entries").select("amount").eq("user_id", userId).eq("account_id", accountId);
  if (error) throw new Error(error.message);
  return (data ?? []).reduce((s: number, r: { amount: number | string }) => s + Number(r.amount), 0);
}

/** Sum of entries with no account (logged before accounts existed). */
export async function unassignedBalance(userId: string): Promise<number> {
  const { data, error } = await supabase().from("entries").select("amount").eq("user_id", userId).is("account_id", null);
  if (error) throw new Error(error.message);
  return (data ?? []).reduce((s: number, r: { amount: number | string }) => s + Number(r.amount), 0);
}

/** "Today" in the app's timezone (Vercel servers run in UTC). */
export function todayISO(): string {
  const tz = process.env.APP_TIMEZONE || "Asia/Jakarta";
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
