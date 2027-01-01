// Server-only. Messages from your bank's emails and your phone's notifications, waiting for you to add them or cross them out (migration 007).
import { isMissingSchema, receivableRows, supabase } from "./data";
import type { Parsed } from "./ingest";
import { jakartaDate, owing, type InboxItem, type InboxStatus, type Logged, type Owing } from "./inboxmatch";
import type { Account } from "./types";

export type { InboxItem, InboxStatus } from "./inboxmatch";

const COLS = "id, source, occurred_at, app, text, kind, amount, fee, from_hint, to_hint, item, note, status, entry_ids";
type Raw = Omit<InboxItem, "amount" | "fee" | "entry_ids"> & { amount: number | string | null; fee: number | string | null; entry_ids: (number | string)[] | null };
const toItem = (r: Raw): InboxItem => ({ ...r, amount: r.amount === null ? null : Number(r.amount), fee: Number(r.fee ?? 0), entry_ids: (r.entry_ids ?? []).map(Number) });

/** How many wait for you. 0 before the database update. Only counts, so the overview stays quick. */
export async function countInbox(userId: string): Promise<number> {
  const { count, error, status } = await supabase().from("inbox").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("status", "new");
  if (isMissingSchema(error) || status === 404) return 0; // a HEAD request gets no error text, only the status
  if (error) throw new Error(`Loading the inbox failed: ${error.message}`);
  return count ?? 0;
}

/** What waits for you (newest first), and the last ones you handled. ready = false before the database update. */
export async function getInbox(userId: string): Promise<{ ready: boolean; open: InboxItem[]; done: InboxItem[] }> {
  const [open, done] = await Promise.all([
    supabase().from("inbox").select(COLS).eq("user_id", userId).eq("status", "new").order("occurred_at", { ascending: false }).limit(100),
    supabase().from("inbox").select(COLS).eq("user_id", userId).neq("status", "new").order("occurred_at", { ascending: false }).limit(12),
  ]);
  if (isMissingSchema(open.error) || isMissingSchema(done.error)) return { ready: false, open: [], done: [] };
  if (open.error || done.error) throw new Error(`Loading the inbox failed: ${(open.error ?? done.error)!.message}`);
  return { ready: true, open: (open.data as Raw[]).map(toItem), done: (done.data as Raw[]).map(toItem) };
}

/** Keeps a message. false when it came before (the same bank reference, or the same notification within a minute). */
export async function storeInbox(userId: string, p: Parsed): Promise<boolean> {
  const row = { user_id: userId, source: p.source, ref: p.ref.slice(0, 200), occurred_at: p.occurred_at, app: p.app.slice(0, 60), text: p.text.slice(0, 500), kind: p.kind,
    amount: p.amount, fee: p.fee, from_hint: p.from_hint?.slice(0, 80) ?? null, to_hint: p.to_hint?.slice(0, 80) ?? null, item: p.item.slice(0, 200), note: p.note.slice(0, 300) };
  const { data, error } = await supabase().from("inbox").upsert(row, { onConflict: "user_id,ref", ignoreDuplicates: true }).select("id");
  if (isMissingSchema(error)) throw new Error("The inbox isn't set up yet: run supabase/migrations/007_inbox.sql in Supabase.");
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
}

/** Takes a waiting message for adding, so tapping twice can't add it twice. Null when it isn't waiting any more. */
export async function claimInbox(userId: string, id: number): Promise<InboxItem | null> {
  const { data, error } = await supabase().from("inbox").update({ status: "added" }).eq("user_id", userId).eq("id", id).eq("status", "new").select(COLS);
  if (error) throw new Error(error.message);
  return data?.[0] ? toItem(data[0] as Raw) : null;
}

export async function getInboxItem(userId: string, id: number): Promise<InboxItem | null> {
  const { data, error } = await supabase().from("inbox").select(COLS).eq("user_id", userId).eq("id", id).limit(1);
  if (error) throw new Error(error.message);
  return data?.[0] ? toItem(data[0] as Raw) : null;
}

/** Changes a message, only while it still has the status you saw (so two tabs can't undo each other). */
export async function setInbox(userId: string, id: number, patch: { status?: InboxStatus; entry_ids?: number[] }, onlyIf?: InboxStatus): Promise<boolean> {
  let q = supabase().from("inbox").update(patch).eq("user_id", userId).eq("id", id);
  if (onlyIf) q = q.eq("status", onlyIf);
  const { data, error } = await q.select("id");
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
}

/** "cimb ••••4321" → your Octo Pay: what you picked last time for each hint. */
export async function getHints(userId: string): Promise<Map<string, number>> {
  const { data, error } = await supabase().from("account_hints").select("hint, account_id").eq("user_id", userId).limit(500);
  if (isMissingSchema(error)) return new Map();
  if (error) throw new Error(error.message);
  return new Map((data ?? []).map((h: { hint: string; account_id: number | string }) => [h.hint, Number(h.account_id)]));
}

export async function saveHints(userId: string, pairs: [string | null, number | null][]) {
  const rows = new Map<string, number>();
  for (const [h, a] of pairs) if (h?.trim() && typeof a === "number") rows.set(h.trim().toLowerCase(), a);
  if (!rows.size) return;
  const at = new Date().toISOString();
  const { error } = await supabase()
    .from("account_hints")
    .upsert([...rows].map(([hint, account_id]) => ({ user_id: userId, hint, account_id, updated_at: at })), { onConflict: "user_id,hint" });
  if (error && !isMissingSchema(error)) throw new Error(error.message);
}

const shiftDay = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Your entries with the same amounts around the same days as these messages, to warn when one looks logged already. */
export async function loggedNear(userId: string, items: InboxItem[]): Promise<Logged[]> {
  const withAmount = items.filter((i) => i.amount !== null);
  const amounts = [...new Set(withAmount.flatMap((i) => [i.amount!, i.amount! + i.fee]))].slice(0, 150);
  if (!amounts.length) return [];
  const days = withAmount.map((i) => jakartaDate(i.occurred_at)).sort();
  const { data, error } = await supabase()
    .from("entries")
    .select("id, item, amount, entry_date, account_id, category_id")
    .eq("user_id", userId)
    .gte("entry_date", shiftDay(days[0], -1))
    .lte("entry_date", shiftDay(days[days.length - 1], 1))
    .in("amount", [...amounts, ...amounts.map((n) => -n)])
    .limit(500);
  if (error) throw new Error(error.message);
  return (data ?? []).map((e: Logged) => ({ ...e, amount: Number(e.amount) }));
}

/** Friends who owe you now, for "paid back by". */
export async function owingNow(userId: string, accounts: Account[]): Promise<Owing[]> {
  const ids = accounts.filter((a) => a.kind === "receivable").map((a) => a.id);
  return owing(await receivableRows(userId, ids));
}
