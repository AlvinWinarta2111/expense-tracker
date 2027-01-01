// What the inbox suggests for each message from your bank or phone: which of your accounts, which category,
// and whether it looks logged already. Plain rules, no database, tested in inboxmatch.test.ts.
import { bankKey, type BankNames } from "./bankmatch.ts";
import type { Kind } from "./ingest.ts";
import { personKey } from "./split.ts";
import type { Account, Category } from "./types.ts";

export type InboxStatus = "new" | "added" | "dismissed";
export type InboxItem = {
  id: number;
  source: "email" | "phone";
  occurred_at: string;
  app: string;
  text: string;
  kind: Kind;
  amount: number | null;
  fee: number;
  from_hint: string | null;
  to_hint: string | null;
  item: string;
  note: string;
  status: InboxStatus;
  entry_ids: number[];
};

/** What the card shows before you change anything. */
export type Draft = {
  out: boolean; // money out of `account`, else into it
  account: number | null; // the account of yours it's about
  to: string; // "c2" a category, "a6" another account of yours, "p:Budi" Budi paying you back, "" not picked yet
  amount: number | null;
  item: string;
  date: string; // YYYY-MM-DD in Jakarta
  note: string;
};

/** An entry you logged already, to compare with. */
export type Logged = { id: number; item: string; amount: number; entry_date: string; account_id: number | null; category_id: number };
export type Owing = { name: string; owed: number };
export type Ctx = { accounts: Account[]; categories: Category[]; learned: Map<string, number>; names: BankNames; owing: Owing[] };

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
// The name in the notification or email, and what the account is usually called
const ALIAS: Record<string, string> = { gojek: "gopay", shopee: "shopeepay" };
const rp = (n: number) => `Rp ${n.toLocaleString("id-ID")}`;

export function jakartaDate(iso: string, tz = "Asia/Jakarta"): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

/**
 * Which of your accounts "Seabank", "Go-Pay" or "CIMB ••••4321" is: the one you picked for it last time, or else the
 * only account whose name fits. Null when it isn't clear (both your CIMB accounts fit "CIMB"): you pick it once.
 */
export function accountFor(hint: string | null, accounts: Account[], learned: Map<string, number>): number | null {
  if (!hint?.trim()) return null;
  const own = accounts.filter((a) => !a.archived && a.kind !== "receivable");
  const known = learned.get(hint.trim().toLowerCase());
  if (known !== undefined && own.some((a) => a.id === known)) return known;
  const plain = squash(hint.replace(/[•*]+\s*\d*/g, " "));
  const h = ALIAS[plain] ?? plain;
  if (h.length < 3) return null;
  const fits = own.filter((a) => {
    const n = squash(a.name);
    return n.length >= 3 && (n === h || h.includes(n) || n.includes(h));
  });
  return fits.length === 1 ? fits[0].id : null;
}

/** "Siti Aminah" sent it, and "Siti" owes you: probably paying you back. */
export function samePerson(owedName: string, sender: string | null): boolean {
  if (!sender) return false;
  const a = personKey(owedName).split(" "), b = personKey(sender).split(" ");
  return a.join(" ") === b.join(" ") || a.every((w) => b.includes(w));
}

/** Who owes you what, from the "Owed to me" rows. */
export function owing(rows: { amount: number; counterparty: string | null }[]): Owing[] {
  const by = new Map<string, Owing>();
  for (const r of rows) {
    if (!r.counterparty?.trim()) continue;
    const k = personKey(r.counterparty);
    const p = by.get(k) ?? { name: r.counterparty.trim(), owed: 0 };
    p.owed = Math.round((p.owed + Number(r.amount)) * 100) / 100;
    by.set(k, p);
  }
  return [...by.values()].filter((p) => p.owed >= 0.005).sort((x, y) => x.name.localeCompare(y.name));
}

const usable = (c: Category) => !c.archived && (c.kind ?? "normal") === "normal";

export function draftFor(i: InboxItem, c: Ctx): Draft {
  const date = jakartaDate(i.occurred_at);
  const memory = c.names.get(bankKey(i.item));
  const remembered = memory?.category_id && c.categories.some((x) => x.id === memory.category_id && usable(x)) ? memory : undefined;
  if (i.kind === "transfer") {
    const from = accountFor(i.from_hint, c.accounts, c.learned);
    const to = accountFor(i.to_hint, c.accounts, c.learned);
    return { out: true, account: from, to: to !== null && to !== from ? `a${to}` : "", amount: i.amount, item: i.item, date, note: i.note };
  }
  if (i.kind === "income") {
    const friend = c.owing.find((p) => samePerson(p.name, i.from_hint));
    const income = c.categories.filter((x) => x.is_income && usable(x));
    const to = friend ? `p:${friend.name}` : remembered ? `c${remembered.category_id}` : income.length === 1 ? `c${income[0].id}` : "";
    return { out: false, account: accountFor(i.to_hint, c.accounts, c.learned), to, amount: i.amount, item: remembered?.item || i.item, date, note: i.note };
  }
  // Spending (or not clear yet). A fee on top came out of the same account, so it's part of what you paid.
  const fee = i.fee > 0 && i.amount !== null ? i.fee : 0;
  return {
    out: true,
    account: accountFor(i.from_hint, c.accounts, c.learned),
    to: remembered ? `c${remembered.category_id}` : "",
    amount: i.amount === null ? null : i.amount + fee,
    item: remembered?.item || i.item,
    date,
    note: [i.note, fee ? `incl. ${rp(fee)} fee` : ""].filter(Boolean).join(" · "),
  };
}

/** Two messages about the same money: the same amount within a few minutes (your phone and the bank's email, or a notification shown twice). */
export function twinsOf(items: InboxItem[], minutes = 15): Map<number, InboxItem[]> {
  const out = new Map<number, InboxItem[]>();
  for (const a of items) {
    for (const b of items) {
      if (a.id === b.id || a.amount === null || a.amount !== b.amount) continue;
      if (Math.abs(Date.parse(a.occurred_at) - Date.parse(b.occurred_at)) > minutes * 60_000) continue;
      out.set(a.id, [...(out.get(a.id) ?? []), b]);
    }
  }
  return out;
}

const dayGap = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

/** Entries you logged yourself that look like this message: the same amount, a day either side, the same kind of movement. */
export function loggedFor(i: InboxItem, entries: Logged[], transferCategories: number[]): Logged[] {
  if (i.amount === null) return [];
  const amounts = new Set([i.amount, i.amount + i.fee]);
  const day = jakartaDate(i.occurred_at);
  return entries
    .filter((e) => amounts.has(Math.abs(Number(e.amount))) && dayGap(e.entry_date, day) <= 1)
    .filter((e) => {
      const move = transferCategories.includes(e.category_id);
      if (i.kind === "transfer") return move;
      if (i.kind === "expense") return !move && e.amount < 0;
      if (i.kind === "income") return e.amount > 0; // a friend paying you back is logged as a move out of "Owed to me"
      return true;
    })
    .slice(0, 3);
}
