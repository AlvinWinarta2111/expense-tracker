// Server-only. Locks login for 15 minutes after repeated wrong passwords.
// Two counters: per user + IP (5 wrong tries) and per user from anywhere (20 wrong tries).
// If the login_attempts table isn't set up yet, or the database errors, login still works
// (the password check itself never depends on this).
import { supabase } from "./data";

const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;

type Counter = { key: string; limit: number };
type Row = { key: string; fails: number; first_fail: string; locked_until: string | null };

export function loginCounters(username: string, ip: string): Counter[] {
  return [
    { key: `user:${username}|ip:${ip}`, limit: 5 },
    { key: `user:${username}`, limit: 20 },
  ];
}

async function readRows(keys: string[]): Promise<Row[] | null> {
  try {
    const { data, error } = await supabase().from("login_attempts").select("*").in("key", keys);
    if (error) {
      console.error("login_attempts unavailable:", error.message);
      return null;
    }
    return (data ?? []) as Row[];
  } catch (e) {
    console.error("login_attempts unavailable:", (e as Error).message);
    return null;
  }
}

/** Minutes left on the longest active lock, or 0 if not locked. */
export async function lockedMinutes(counters: Counter[]): Promise<number> {
  const rows = await readRows(counters.map((c) => c.key));
  if (!rows) return 0;
  const now = Date.now();
  let ms = 0;
  for (const r of rows) {
    const until = r.locked_until ? Date.parse(r.locked_until) : 0;
    if (until > now) ms = Math.max(ms, until - now);
  }
  return ms ? Math.ceil(ms / 60000) : 0;
}

/** Records a wrong password. Returns minutes locked if this attempt triggered a lock. */
export async function recordFailure(counters: Counter[]): Promise<number> {
  const rows = await readRows(counters.map((c) => c.key));
  if (!rows) return 0;
  const now = Date.now();
  let lockedFor = 0;
  const upserts = counters.map((c) => {
    const r = rows.find((x) => x.key === c.key);
    const fresh = !r || now - Date.parse(r.first_fail) > WINDOW_MS;
    const fails = fresh ? 1 : r!.fails + 1;
    const lock = fails >= c.limit;
    if (lock) lockedFor = Math.ceil(LOCK_MS / 60000);
    return {
      key: c.key,
      fails: lock ? 0 : fails, // start counting again after the lock expires
      first_fail: fresh || lock ? new Date(now).toISOString() : r!.first_fail,
      locked_until: lock ? new Date(now + LOCK_MS).toISOString() : r?.locked_until ?? null,
    };
  });
  try {
    const { error } = await supabase().from("login_attempts").upsert(upserts, { onConflict: "key" });
    if (error) console.error("login_attempts write failed:", error.message);
  } catch (e) {
    console.error("login_attempts write failed:", (e as Error).message);
  }
  return lockedFor;
}

/** Successful login clears the counters for this user + IP and the user's global count. */
export async function clearFailures(counters: Counter[]) {
  try {
    await supabase().from("login_attempts").delete().in("key", counters.map((c) => c.key));
  } catch {
    // not important
  }
}
