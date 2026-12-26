// Puts the list from your bank next to your entries: what's logged already, what isn't, and what only you have.
// Plain rules, tested in bankmatch.test.ts.
import type { BankRow } from "./banklist.ts";
import { slip } from "./gap.ts";
import { parseQuick, type ItemMemory } from "./quickadd.ts";
import type { Account, Category, Entry } from "./types.ts";

export type Seen = Pick<BankRow, "date" | "time" | "amount" | "sure" | "name" | "text">;
/** Something that went through an account according to your entries. A split bill is one payment, friends' parts included. */
export type Movement = { entry: Entry; amount: number };
/** logged. close: logged, but with another amount. new. start: on the day of your starting balance. before: from before that. */
export type RowState = "logged" | "close" | "new" | "start" | "before";
export type RowMatch = { state: RowState; with: Movement[] };
export type BankNames = Map<string, { item: string; category_id: number | null }>;

const ONE_SIDED = /^(?:Starting balance|Balance adjustment) · /;
const INTEREST = /\b(?:bunga|interest)\b/i;
const eq = (a: number, b: number) => Math.abs(a - b) < 0.005;
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

export function movements(entries: Entry[], accountId: number): Movement[] {
  const bills = new Map<string, Movement>();
  const out: Movement[] = [];
  const mine = entries.filter((e) => e.account_id === accountId && !ONE_SIDED.test(e.item));
  for (const e of mine) {
    if (e.kind !== "normal" || e.is_income || e.counterparty || !e.link_id || bills.has(e.link_id)) continue;
    bills.set(e.link_id, { entry: e, amount: 0 });
  }
  for (const e of mine) {
    const bill = e.link_id ? bills.get(e.link_id) : undefined;
    const part = bill && (e === bill.entry || (e.kind === "transfer" && e.counterparty)); // not the top-up that was saved with it
    if (!part) out.push({ entry: e, amount: e.amount });
    else {
      bill.amount = Math.round((bill.amount + e.amount) * 100) / 100;
      if (e === bill.entry) out.push(bill);
    }
  }
  return out.filter((m) => m.amount);
}

const wordsIn = (s: string) => s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3);
/** How the bank spells a shop, without the number of the till. */
export const bankKey = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, " ").trim();

function similar(r: Seen, e: Entry, names?: BankNames): boolean {
  if (names?.get(bankKey(r.name))?.item.toLowerCase() === e.item.toLowerCase()) return true;
  const said = wordsIn(`${r.name} ${r.text}`);
  return wordsIn(e.item).some((w) => said.includes(w));
}

/** Two or three of these that add up to it. */
function addingUp<T>(list: T[], amountOf: (x: T) => number, total: number): T[] | null {
  if (list.length > 8) return null; // something would always add up
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const two = amountOf(list[i]) + amountOf(list[j]);
      if (eq(two, total)) return [list[i], list[j]];
      for (let k = j + 1; k < list.length; k++) if (eq(two + amountOf(list[k]), total)) return [list[i], list[j], list[k]];
    }
  return null;
}

/** start: the day of this account's starting balance. rows: newest first, as banks show them. */
export function matchList(rows: Seen[], list: Movement[], start: string | null, today: string, names?: BankNames): { rows: RowMatch[]; only: Movement[] } {
  const out: RowMatch[] = rows.map(() => ({ state: "new", with: [] }));
  const free = new Set(list);
  const open = new Set(rows.keys());
  const take = (i: number, state: RowState, ms: Movement[]) => {
    out[i] = { state, with: ms };
    open.delete(i);
    for (const m of ms) free.delete(m);
  };
  // Without a day it's one of the newest: from the next day in the list until today.
  const daysTo = (i: number, m: Movement): number => {
    const { date } = rows[i];
    if (date) return daysApart(date, m.entry.entry_date);
    const from = rows.slice(i + 1).find((r) => r.date)?.date;
    return m.entry.entry_date <= today && (from ? m.entry.entry_date >= from : daysApart(today, m.entry.entry_date) <= 7) ? 1 : Infinity;
  };

  // Interest comes in every day and is logged once in a while, as one amount.
  const interest = list.filter((m) => m.amount > 0 && INTEREST.test(m.entry.item));
  const logged = interest.reduce((max, m) => (m.entry.entry_date > max ? m.entry.entry_date : max), "");
  for (const m of interest) free.delete(m);
  rows.forEach((r, i) => {
    if (r.amount > 0 && INTEREST.test(r.text || r.name) && (r.date ?? today) <= logged) take(i, "logged", []);
  });

  // 1. The same amount, on the same day or the next. The closest day goes first, then the name. A few days apart only counts
  // when it can hardly be another one: the name fits too, or it's an odd amount.
  const pairs: { i: number; m: Movement; cost: number }[] = [];
  for (const i of open)
    for (const m of free) {
      const same = eq(rows[i].amount, m.amount) || (!rows[i].sure && eq(rows[i].amount, -m.amount));
      const far = same ? daysTo(i, m) : Infinity;
      if (far > 3) continue;
      const fits = similar(rows[i], m.entry, names);
      if (far <= 1 || fits || m.amount % 500) pairs.push({ i, m, cost: far - (fits ? 0.6 : 0) });
    }
  for (const { i, m } of pairs.sort((a, b) => a.cost - b.cost)) if (open.has(i) && free.has(m)) take(i, "logged", [m]);

  // 2. One payment logged in parts, or a few payments logged as one.
  for (const i of [...open]) {
    const parts = addingUp([...free].filter((m) => m.amount * rows[i].amount > 0 && daysTo(i, m) <= 1), (m) => m.amount, rows[i].amount);
    if (parts) take(i, "logged", parts);
  }
  for (const m of [...free]) {
    const parts = addingUp([...open].filter((i) => m.amount * rows[i].amount > 0 && daysTo(i, m) <= 1), (i) => rows[i].amount, m.amount);
    for (const i of parts ?? []) take(i, "logged", [m]);
  }

  // 3. Logged with another amount: a typing slip, or rounded.
  for (const i of [...open]) {
    const r = rows[i];
    const m = [...free].find((m) => m.amount * r.amount > 0 && daysTo(i, m) <= 2 && (slip(Math.abs(m.amount), Math.abs(r.amount)) || (similar(r, m.entry, names) && Math.abs(m.amount - r.amount) <= 0.1 * Math.abs(r.amount))));
    if (m) take(i, "close", [m]);
  }

  for (const i of open) if (start && rows[i].date && rows[i].date! <= start) out[i].state = rows[i].date === start ? "start" : "before";
  // The oldest day can go on below the picture, and the newest above it, unless that's today.
  const days = rows.flatMap((r) => r.date ?? []).sort();
  const only = [...free].filter((m) => days.length && m.entry.entry_date > days[0] && (m.entry.entry_date < days.at(-1)! || days.at(-1) === today));
  return { rows: out, only };
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** Whether a text mentions an account. "Dana" and "blu" are ordinary words too, so short names have to stand on their own. */
function mentions(text: string, account: Account): boolean {
  const name = plain(account.name);
  return name.length > 4 ? plain(text).includes(name) : name.length > 1 && new RegExp(`(?<![a-z])${name}(?:account)?(?![a-z])`, "i").test(text);
}

/** Which of your accounts the list is from. */
export function pickAccount(rows: Seen[], head: string, entries: Entry[], accounts: Account[], usual: number | null, today: string, names?: BankNames): number | null {
  const score = (a: Account) => {
    const matched = matchList(rows, movements(entries, a.id), null, today, names).rows.filter((r) => r.state === "logged").length;
    return matched + (mentions(head, a) ? 3 + a.name.length / 100 : 0) + (a.id === usual ? 0.5 : 0);
  };
  const best = accounts.filter((a) => a.kind !== "receivable" && a.kind !== "points").map((a) => ({ a, n: score(a) })).sort((x, y) => y.n - x.n)[0];
  return best && best.n > 0 ? best.a.id : usual;
}

export type Suggestion = {
  item: string;
  category_id: number;
  sure: boolean; // false: check the category
  other: number | null; // it moved to or from this account of yours
  own: boolean; // your own name is in it, so it may have come from another account of yours
};

const MOVED = /\b(?:top ?up|isi|transfer|trsf|trf|kirim|terima|bi[- ]?fast|masuk|keluar|incoming|outgoing|tarik|withdraw)/i;
const BOUGHT = /\b(?:qris?|pembayaran|payment|purchase|merchant|belanja)\b/i;

/** What to call something that isn't logged yet, and where it goes. */
export function suggestRow(r: Seen, ctx: { account: Account; accounts: Account[]; categories: Category[]; memory: ItemMemory[]; names: BankNames; user: string; today: string }): Suggestion {
  const normal = ctx.categories.filter((c) => (c.kind ?? "normal") === "normal");
  const income = normal.find((c) => c.is_income)?.id ?? normal[0]?.id ?? 0;
  const spending = normal.find((c) => !c.is_income)?.id ?? income;
  if (r.amount > 0 && INTEREST.test(r.text)) return { item: `Interest ${ctx.account.name}`, category_id: income, sure: true, other: null, own: false };

  const moved = MOVED.test(r.text) && !BOUGHT.test(r.text);
  const other = moved ? ctx.accounts.find((a) => a.id !== ctx.account.id && a.kind !== "receivable" && a.kind !== "points" && mentions(r.text, a))?.id ?? null : null;
  const own = moved && other === null && ctx.user.length > 2 && new RegExp(`\\b${ctx.user}\\b`, "i").test(r.text);

  // The name you gave this shop before. Another branch of it counts too: "Kopi Kenangan Aeon", "Kopi Kenangan Kemang".
  const key = bankKey(r.name);
  const start = key.split(" ").slice(0, 2).join(" ");
  const known = ctx.names.get(key) ?? (start.includes(" ") && start.length > 7 ? [...ctx.names].find(([k]) => k === start || k.startsWith(`${start} `))?.[1] : undefined);
  if (known) return { item: known.item, category_id: normal.find((c) => c.id === known.category_id)?.id ?? (r.amount > 0 ? income : spending), sure: true, other, own };
  if (r.amount > 0) return { item: r.name, category_id: income, sure: false, other, own };
  const guess = parseQuick(r.name || "?", { today: ctx.today, accounts: [], categories: ctx.categories, memory: ctx.memory, people: [], defaultAccountId: null, wholeNumbersAreAmounts: false });
  const spends = guess?.categorySure && guess.direction === "Expense";
  return { item: ctx.memory.find((m) => m.key === r.name.toLowerCase())?.item ?? r.name, category_id: spends ? guess.category_id : spending, sure: Boolean(spends), other, own };
}

/** Something to add: one transaction, or all the interest of the period together. rows: which ones, by index. */
export type ListDraft = Suggestion & { rows: number[]; amount: number; date: string | null; state: "new" | "start" | "before" };

export function drafts(rows: Seen[], matches: RowMatch[], ctx: Parameters<typeof suggestRow>[1]): ListDraft[] {
  const out: ListDraft[] = [];
  rows.forEach((r, i) => {
    const { state } = matches[i];
    if (state === "logged" || state === "close") return;
    const isInterest = r.amount > 0 && INTEREST.test(r.text);
    const together = isInterest && out.find((d) => d.state === state && INTEREST.test(rows[d.rows[0]].text) && d.amount > 0);
    if (together) {
      together.rows.push(i);
      together.amount = Math.round((together.amount + r.amount) * 100) / 100;
      if (r.date && r.date > (together.date ?? "")) together.date = r.date;
    } else out.push({ ...suggestRow(r, ctx), rows: [i], amount: r.amount, date: r.date, state });
  });
  return out;
}

/**
 * The rows of two pictures of the same list. What's on both counts once; two equal ones on the same picture are really two.
 * At the edge of a picture the last line of a transaction is often cut off, and with it the day and the time.
 */
export function mergeRows<T extends Seen>(a: T[], b: T[]): T[] {
  const out = [...a];
  const free = new Set(a.keys());
  for (const r of b) {
    const same = [...free].find((i) => {
      const x = a[i];
      const [n, m] = [bankKey(x.name), bankKey(r.name)];
      if (x.amount !== r.amount || !(n.startsWith(m) || m.startsWith(n))) return false;
      return x.time && r.time ? x.time === r.time && x.date === r.date : !x.date || !r.date || daysApart(x.date, r.date) <= (x.time || r.time ? 3 : 0);
    });
    if (same === undefined) out.push(r);
    else {
      free.delete(same);
      if (r.time && !a[same].time) out[same] = r; // the complete one
    }
  }
  const at = (r: Seen) => `${r.date ?? "9999"} ${r.time ?? ""}`;
  return out.map((r, i) => ({ r, i })).sort((x, y) => (x.r.date && y.r.date ? at(y.r).localeCompare(at(x.r)) : 0) || x.i - y.i).map(({ r }) => r);
}
