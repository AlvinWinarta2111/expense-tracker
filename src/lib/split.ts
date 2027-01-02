// Split bill and Settle up: pure helpers, no database access, so they can be tested on their own (split.test.ts).
//
// How money is recorded (all rows of one action share a link_id):
//   Bill 300k from the bank, Budi's share 200k →
//     Bank −100k (your category: your spending)
//     Bank −200k → Owed to me +200k (transfer, counterparty Budi: not spending)
//   Budi sends 195k into the bank → Owed to me −195k → Bank +195k (transfer)
//     "Let the rest go": Owed to me −5k in a spending category (it becomes your spending)
//     Overpaid by 500 and "count as income": Owed to me +500 in the Income category
import type { Entry } from "./types";

export type Share = { name: string; amount: number; note?: string }; // note: what they had, on a scanned bill

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** Same person whatever the spelling of case or spaces: "budi " = "Budi". */
export const personKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

export const cleanName = (name: string) => name.trim().replace(/\s+/g, " ").slice(0, 60);

/**
 * Reads the "paid for others" rows from the form (parallel name / amount lists).
 * Blank rows are skipped. The same person twice is merged. Returns an error message for bad input.
 */
export function parseShares(names: string[], amounts: string[], notes: string[] = []): Share[] | string {
  const merged = new Map<string, Share>();
  for (let i = 0; i < Math.max(names.length, amounts.length); i++) {
    const name = cleanName(names[i] ?? "");
    const raw = String(amounts[i] ?? "").trim();
    if (!name && !raw) continue;
    const amount = Number(raw.replace(/[^\d.-]/g, ""));
    if (!name) return "Give each share a name.";
    if (!raw || !Number.isFinite(amount) || amount <= 0) return `Enter how much ${name} owes you.`;
    const key = personKey(name);
    const cur = merged.get(key);
    const note = [cur?.note, notes[i]?.trim().slice(0, 500)].filter(Boolean).join(", ");
    merged.set(key, { name: cur?.name ?? name, amount: round2((cur?.amount ?? 0) + amount), ...(note ? { note } : {}) });
  }
  return [...merged.values()];
}

export type SplitMode = "even" | "order" | "exact";

/**
 * Divides a bill between you and your friends. The result always adds up to exactly `gross`.
 *   even:  everyone pays the same.
 *   order: `me` and `friends` are what each person ordered at menu price. Whatever the bill is above or below
 *          that (tax, service, delivery, discount) is spread in proportion.
 *   exact: `friends` are the amounts as typed; you pay the rest.
 * me = null means you're not part of the bill (it was all for them).
 * Friends' shares are whole units, rounded down; you pay the leftover rupiah, or the friend with the biggest share if you're not in it.
 */
export function divideBill(gross: number, mode: SplitMode, me: number | null, friends: number[]): { mine: number; friends: number[] } {
  if (mode === "exact") return { mine: round2(gross - friends.reduce((s, x) => s + x, 0)), friends };
  const weights = friends.map((x) => (mode === "even" ? 1 : Math.max(x, 0)));
  const myWeight = me === null ? 0 : mode === "even" ? 1 : Math.max(me, 0);
  const all = weights.reduce((s, x) => s + x, myWeight);
  if (gross <= 0 || !all) return { mine: Math.max(gross, 0), friends: friends.map(() => 0) };

  const shares = weights.map((w) => Math.floor((gross * w) / all));
  const left = round2(gross - shares.reduce((s, x) => s + x, 0));
  if (myWeight) return { mine: left, friends: shares };
  if (mode === "even") {
    // Spread the leftover one by one, so nobody pays noticeably more.
    for (let i = 0; i < Math.floor(left); i++) shares[i % shares.length] += 1;
  } else {
    shares[weights.indexOf(Math.max(...weights))] += Math.floor(left);
  }
  return { mine: round2(gross - shares.reduce((s, x) => s + x, 0)), friends: shares };
}

/** What's typed in the split form. */
export type SplitState = {
  mode: SplitMode;
  included: boolean; // even split: you're one of the people
  mine: string; // by order: what you ordered
  friends: { name: string; value: string; note?: string }[]; // value: their order (order) or what they owe (exact). note: what they had
};

const typed = (s: string) => {
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Works out everyone's part from the form. problem = what still has to be fixed before saving. */
export function resolveSplit(s: SplitState, gross: number, cashPart: number): { shares: Share[]; mine: number; extraPct: number | null; problem: string | null } {
  const rows = s.friends.filter((f) => f.name.trim() || (s.mode !== "even" && typed(f.value)));
  const nothing = { shares: [], mine: gross, extraPct: null, problem: null };
  if (!rows.length || gross <= 0) return nothing;

  const orders = rows.map((f) => typed(f.value));
  const me = s.mode === "even" ? (s.included ? 0 : null) : typed(s.mine);
  const d = divideBill(gross, s.mode, me, s.mode === "even" ? rows.map(() => 0) : orders);
  // What they had goes along with their part, unless you split it evenly after all.
  const shares = rows.map((f, i) => ({ name: cleanName(f.name), amount: d.friends[i], ...(f.note && s.mode !== "even" ? { note: f.note } : {}) }));
  const ordered = orders.reduce((t, x) => t + x, typed(s.mine));

  const nameless = rows.some((f) => !f.name.trim());
  const empty = rows.find((_, i) => s.mode !== "even" && !orders[i]);
  const twice = rows.find((f, i) => rows.findIndex((g) => personKey(g.name) === personKey(f.name)) !== i);
  const split = splitBill(gross, round2(gross - cashPart), shares);
  const problem = nameless
    ? "Give each person a name."
    : twice
      ? `${cleanName(twice.name)} is in there twice.`
      : empty
        ? s.mode === "order" ? `Enter what ${cleanName(empty.name)} ordered.` : `Enter how much ${cleanName(empty.name)} owes you.`
        : typeof split === "string" ? split : null;
  return { shares, mine: d.mine, extraPct: s.mode === "order" && ordered ? (gross / ordered - 1) * 100 : null, problem };
}

export type BillSplit = { mine: number; others: number; cashPart: number; mineFromCash: number };

/**
 * Splits a bill into your spending and what others owe.
 * cashPart is what the paying account paid (the rest was points); others' shares come out of that.
 */
export function splitBill(gross: number, points: number, shares: Share[]): BillSplit | string {
  const others = round2(shares.reduce((s, x) => s + x.amount, 0));
  const cashPart = round2(gross - points);
  if (others > cashPart + 0.004) {
    return points > 0
      ? "Other people's shares can't be more than the part you paid from the account (the points part is yours)."
      : "Other people's shares can't be more than the bill.";
  }
  return { mine: round2(gross - others), others, cashPart, mineFromCash: round2(cashPart - others) };
}

export type SettlePlan = {
  received: number; // money in (negative = you paid them back)
  diff: number; // owed − received: > 0 still owed, < 0 overpaid
  letGo: number; // becomes your spending
  extraIncome: number; // becomes income
  remaining: number; // still owed after this (negative = you owe them)
};

/**
 * What a settle-up does. resolve = "keep" leaves any difference on the person; "close" brings them to zero.
 * received is negative only when you owed them (they had paid extra) and you paid them back.
 */
export function planSettle(owed: number, received: number, resolve: "keep" | "close"): SettlePlan | string {
  if (!Number.isFinite(received)) return "Enter the amount you received.";
  if (received < 0 && owed >= 0) return "Enter the amount you received.";
  if (received > 0 && owed < 0) return "You owe them, so enter what you paid back.";
  const diff = round2(owed - received);
  const close = resolve === "close" && Math.abs(diff) >= 0.005;
  if (Math.abs(received) < 0.005 && !close) return owed < 0 ? "Enter what you paid back." : "Enter the amount you received, or choose to let the rest go.";
  return {
    received: round2(received),
    diff,
    letGo: close && diff > 0 ? diff : 0,
    extraIncome: close && diff < 0 ? -diff : 0,
    remaining: close ? 0 : diff,
  };
}

/**
 * One line of what someone still owes: a bill (+), or money they already sent toward it (−). detail: what they had, on a scanned bill.
 * by: who paid (null = nobody, e.g. a rest you let go). after: what they owed once this was counted.
 */
export type OpenLine = { date: string; label: string; amount: number; by: "you" | "them" | null; after: number; detail?: string };

export type PersonBalance = {
  key: string;
  name: string; // first spelling used (so "Budi" stays "Budi" after a later "budi")
  balance: number; // > 0 they owe you, < 0 you owe them
  lastDate: string;
  count: number;
  lastCategoryId: number | null; // category of the latest bill you paid for them (default for "let go")
  lines: OpenLine[]; // everything since they were last settled, oldest first
  settled: OpenLine[]; // the round before that, which came out at zero
};

/** Balance per person in the "Owed to me" account(s). */
export function owedByPerson(entries: Entry[], receivableIds: number[]): PersonBalance[] {
  const ids = new Set(receivableIds);
  // The bill each IOU belongs to: the normal expense row sharing its link_id.
  const bills = new Map<string, Entry>();
  for (const e of entries) {
    if (!e.link_id || e.kind !== "normal" || e.is_income || (e.account_id !== null && ids.has(e.account_id))) continue;
    // A bill paid partly with points has two rows. Friends' parts were saved with the first one's note.
    if (e.id < (bills.get(e.link_id)?.id ?? Infinity)) bills.set(e.link_id, e);
  }

  const map = new Map<string, PersonBalance>();
  for (const e of entries) {
    if (e.account_id === null || !ids.has(e.account_id) || !e.counterparty) continue;
    const key = personKey(e.counterparty);
    const cur = map.get(key) ?? { key, name: cleanName(e.counterparty), balance: 0, lastDate: e.entry_date, count: 0, lastCategoryId: null, lines: [], settled: [] };
    const bill = e.link_id && e.kind === "transfer" && e.amount > 0 ? bills.get(e.link_id) : undefined;
    cur.balance = round2(cur.balance + e.amount);
    cur.count += 1;
    if (e.entry_date >= cur.lastDate) cur.lastDate = e.entry_date;
    if (bill) cur.lastCategoryId = bill.category_id;
    const label = e.kind !== "transfer" ? e.item : bill ? bill.item : e.amount > 0 && e.item.startsWith("Paid for ") ? e.item.split(" · ").slice(1).join(" · ") || e.item : e.amount > 0 ? "You paid back" : "Paid back";
    const by = e.kind === "transfer" ? (e.amount > 0 ? "you" : "them") : e.is_income || e.amount > 0 || e.item.startsWith("Let go · ") ? null : "them";
    cur.lines.push({ date: e.entry_date, label, amount: e.amount, by, after: cur.balance, ...(bill && e.note && e.note !== bill.note ? { detail: e.note } : {}) });
    if (Math.abs(cur.balance) < 0.005) {
      cur.settled = cur.lines; // settled: start again
      cur.lines = [];
    }
    map.set(key, cur);
  }
  return [...map.values()].sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
}

type Money = (n: number) => string;
const signed = (n: number, fmt: Money) => (n < 0 ? `-${fmt(-n)}` : fmt(n));
const payLine = (payTo?: string) => (payTo?.trim() ? `\n\nTransfer: ${payTo.trim()}` : "");

/**
 * The message to send to the group after splitting a bill. Kept language-neutral so it reads fine in Indonesian and English.
 * On a scanned bill it also says what everyone had.
 */
export function billMessage(o: { item: string; date: string; gross: number; shares: Share[]; payTo?: string; fmt: Money; day: (iso: string) => string }): string {
  const line = (s: Share) => `${s.name}: ${o.fmt(s.amount)}${s.note ? `\n   ${s.note}` : ""}`;
  return `Split bill · ${o.item} (${o.day(o.date)})\nTotal: ${o.fmt(o.gross)}\n\n${o.shares.map(line).join("\n")}${payLine(o.payTo)}`;
}

/** The message to send one person: what they owe and for what. */
export function reminderMessage(o: { name: string; balance: number; lines: OpenLine[]; payTo?: string; fmt: Money; day: (iso: string) => string }): string {
  return `${o.name}: ${o.fmt(o.balance)}\n\n${o.lines.map((l) => `• ${l.label} (${o.day(l.date)}): ${signed(l.amount, o.fmt)}${l.detail ? `\n   ${l.detail}` : ""}`).join("\n")}${payLine(o.payTo)}`;
}
