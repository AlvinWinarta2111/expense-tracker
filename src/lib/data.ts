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
export function isMissingSchema(error: { code?: string; message?: string } | null): boolean {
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
  counterparty?: string | null;
  reimbursable?: boolean | null;
  reimbursed_by?: string | null;
  budget_date?: string | null;
  created_at?: string | null;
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
      counterparty: r.counterparty ?? null,
      reimbursable: Boolean(r.reimbursable),
      reimbursed_by: r.reimbursed_by ?? null,
      budget_date: r.budget_date ?? null,
      created_at: r.created_at ?? null,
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
  counterparty?: string | null; // split bills and settle up (migration 005, like the ones below)
  reimbursable?: boolean;
  budget_date?: string | null;
};

/** Leaves out columns that weren't set, so they keep their value (or default) in the database. */
function stripUnset<T extends object>(row: T) {
  return Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined));
}

/** Inserts one or more rows in a single request (all succeed or none do). Returns their ids. */
export async function insertEntries(userId: string, rows: EntryRow[]): Promise<number[]> {
  if (!rows.length) return [];
  // In a bulk insert, a column that only some rows have is sent as null for the others, and "reimbursable" can't be null.
  const flagged = rows.some((r) => r.reimbursable !== undefined);
  const { data, error } = await supabase()
    .from("entries")
    .insert(rows.map((r) => ({ ...stripUnset(flagged ? { ...r, reimbursable: r.reimbursable ?? false } : r), user_id: userId })))
    .select("id");
  if (error) throw new Error(error.message);
  return (data ?? []).map((r: { id: number }) => r.id);
}

export type EntryPatch = { id: number; reimbursed_by?: string | null; if_awaiting?: boolean } & Partial<EntryRow>;

/** Adds, changes and removes entries as one all-or-nothing step (database function ems_apply, migration 005). */
export async function applyChanges(userId: string, c: { insert?: EntryRow[]; update?: EntryPatch[]; remove?: number[] }) {
  const { error } = await supabase().rpc("ems_apply", {
    p_user: userId,
    p_insert: (c.insert ?? []).map(stripUnset),
    p_update: (c.update ?? []).map(stripUnset),
    p_delete: [...new Set(c.remove ?? [])],
  });
  if (error) throw new Error(error.code === "PGRST202" ? "Run supabase/migrations/005_split_dinas_savings.sql in Supabase first." : error.message);
}

export type StoredEntry = {
  id: number;
  item: string;
  entry_date: string;
  category_id: number;
  amount: number;
  account_id: number | null;
  link_id: string | null;
  counterparty: string | null;
  reimbursable: boolean;
  reimbursed_by: string | null;
  budget_date: string | null;
};

/** Current rows straight from the database (never trust amounts sent by the browser). */
export async function getRows(userId: string, by: { ids: number[] } | { link: string }): Promise<StoredEntry[]> {
  const q = supabase().from("entries").select("*").eq("user_id", userId);
  const { data, error } = await ("ids" in by ? q.in("id", by.ids) : q.eq("link_id", by.link)).order("id");
  if (error) throw new Error(error.message);
  return ((data ?? []) as RawEntry[]).map((r) => ({
    id: r.id,
    item: r.item,
    entry_date: r.entry_date,
    category_id: r.category_id,
    amount: Number(r.amount),
    account_id: r.account_id ?? null,
    link_id: r.link_id ?? null,
    counterparty: r.counterparty ?? null,
    reimbursable: Boolean(r.reimbursable),
    reimbursed_by: r.reimbursed_by ?? null,
    budget_date: r.budget_date ?? null,
  }));
}

export async function updateEntry(userId: string, id: number, row: Partial<EntryRow>) {
  const { error } = await supabase().from("entries").update(stripUnset(row)).eq("id", id).eq("user_id", userId);
  if (error) throw new Error(error.message);
}

/** Whether this link_id is an office payout, i.e. some expense was paid back by it. */
export async function isPayout(userId: string, link: string): Promise<boolean> {
  const { data, error } = await supabase().from("entries").select("id").eq("user_id", userId).eq("reimbursed_by", link).limit(1);
  if (error && !isMissingSchema(error)) throw new Error(error.message);
  return Boolean(data?.length);
}

/**
 * Deletes the given entries plus anything linked to them (other transfer leg, cashback, points payment, friends' shares).
 * Deleting an office payout puts its expenses back to "awaiting".
 */
export async function deleteEntries(userId: string, ids: number[]): Promise<number> {
  if (!ids.length) return 0;
  const { data: picked, error: e1 } = await supabase().from("entries").select("*").eq("user_id", userId).in("id", ids);
  if (e1) throw new Error(e1.message);
  const links = [...new Set((picked ?? []).map((r: { link_id?: string | null }) => r.link_id).filter(Boolean))] as string[];

  // An expense the office already paid back can't go on its own: the payout would be left without it.
  // Everything saved together with a picked row is deleted too, so those rows count as well (e.g. the top-up of a paid-back taxi).
  const { data: along, error: e0 } = links.length ? await supabase().from("entries").select("*").eq("user_id", userId).in("link_id", links) : { data: [], error: null };
  if (e0) throw new Error(e0.message);
  const paidBack = [...(picked ?? []), ...(along ?? [])].find((r: { reimbursed_by?: string | null }) => r.reimbursed_by && !links.includes(r.reimbursed_by));
  if (paidBack) throw new Error(`"${paidBack.item}" was already paid back by the office. Undo that payout first (Owed to me → Paid back), then delete it.`);

  if (links.length) {
    const { data: marked, error: e2 } = await supabase().from("entries").select("id").eq("user_id", userId).in("reimbursed_by", links);
    if (e2 && !isMissingSchema(e2)) throw new Error(e2.message);
    if (marked?.length) {
      const remove = [...new Set([...(picked ?? []), ...(along ?? [])].map((r: { id: number }) => r.id))];
      await applyChanges(userId, { remove, update: marked.filter((r: { id: number }) => !remove.includes(r.id)).map((r: { id: number }) => ({ id: r.id, reimbursed_by: null })) });
      return remove.length;
    }
  }

  let q = supabase().from("entries").delete({ count: "exact" }).eq("user_id", userId);
  q = links.length ? q.or(`id.in.(${ids.join(",")}),link_id.in.(${links.join(",")})`) : q.in("id", ids);
  const { error, count } = await q;
  if (error) throw new Error(error.message);
  return count ?? ids.length;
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

export const RECEIVABLE_NAME = "Owed to me";

/** The hidden "Owed to me" account, created the first time you pay for someone. */
export async function ensureReceivable(userId: string, acc: AccountsState): Promise<Account> {
  const existing = acc.accounts.find((a) => a.kind === "receivable");
  if (existing) return existing;
  try {
    return await insertAccount(userId, RECEIVABLE_NAME, "receivable", acc.accounts.length);
  } catch (e) {
    // Name taken by an ordinary account: use a different name rather than fail.
    if (/already have an account/.test((e as Error).message)) return insertAccount(userId, `${RECEIVABLE_NAME} (IOU)`, "receivable", acc.accounts.length);
    throw e;
  }
}

/** Every "Owed to me" row (all receivable accounts), for working out one person's balance on the server. */
export async function receivableRows(userId: string, accountIds: number[]): Promise<{ amount: number; counterparty: string | null }[]> {
  if (!accountIds.length) return [];
  const out: { amount: number; counterparty: string | null }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase()
      .from("entries")
      .select("id, amount, counterparty")
      .eq("user_id", userId)
      .in("account_id", accountIds)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []).map((r: { amount: number | string; counterparty: string | null }) => ({ amount: Number(r.amount), counterparty: r.counterparty })));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

/** Sum of entries with no account (logged before accounts existed). */
export async function unassignedBalance(userId: string): Promise<number> {
  const { data, error } = await supabase().from("entries").select("amount").eq("user_id", userId).is("account_id", null);
  if (error) throw new Error(error.message);
  return (data ?? []).reduce((s: number, r: { amount: number | string }) => s + Number(r.amount), 0);
}

/** The date in the app's timezone (Vercel servers run in UTC). */
export function dateOf(at: string | Date): string {
  const tz = process.env.APP_TIMEZONE || "Asia/Jakarta";
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
}
export const todayISO = () => dateOf(new Date());
