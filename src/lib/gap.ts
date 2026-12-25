// Why your bank shows another balance than your entries do. Looks for the one thing that explains the difference exactly.
// Plain rules, tested in gap.test.ts. gap = what the bank shows minus what your entries add up to.
import { awaitingOffice } from "./reimburse.ts";
import { owedByPerson, personKey } from "./split.ts";
import type { Account, Entry } from "./types.ts";

export type Fix =
  | { do: "delete"; id: number }
  | { do: "move"; id: number; to: number | null } // null: you pick the account
  | { do: "amount"; id: number; amount: number } // signed
  | { do: "add"; item: string; amount: number; category_id: number | null; moneyIn: boolean }
  | { do: "transfer"; from: number; to: number; amount: number }
  | { do: "open"; href: string };
export type Clue = { title: string; why: string; fix: Fix };

export type Check = { account_id: number; checked_at: string; apart: number };
/** apart: what was still unexplained then. */
export type LastCheck = { at: string; apart: number; how: "checked" | "corrected" | "started" };

const ONE_SIDED = /^(?:Starting balance|Balance adjustment) · /;

/** Per account, when its balance was last known to be right: you compared it, corrected it, or started with it. */
export function lastChecks(entries: Entry[], checks: Check[]): Map<number, LastCheck> {
  const out = new Map<number, LastCheck>();
  const keep = (id: number, c: LastCheck) => {
    if (c.at > (out.get(id)?.at ?? "")) out.set(id, c);
  };
  for (const e of entries) {
    if (e.kind !== "transfer" || e.account_id === null || !e.created_at || !ONE_SIDED.test(e.item)) continue;
    keep(e.account_id, { at: e.created_at, apart: 0, how: e.item.startsWith("Balance") ? "corrected" : "started" });
  }
  for (const c of checks) keep(c.account_id, { at: c.checked_at, apart: c.apart, how: "checked" });
  return out;
}

/** "checked yesterday", "Rp 25.000 apart 3 days ago", "not checked yet". on = the day of the check. */
export function checkedText(last: (LastCheck & { on: string }) | undefined, today: string, fmt: (n: number) => string, day: (iso: string) => string): string {
  if (!last || last.how === "started") return "not checked yet";
  const n = Math.round((Date.parse(today) - Date.parse(last.on)) / 86_400_000);
  const when = n <= 0 ? "today" : n === 1 ? "yesterday" : n < 14 ? `${n} days ago` : `on ${day(last.on)}`;
  return last.apart ? `${fmt(Math.abs(last.apart))} apart ${when}` : `checked ${when}`;
}

/** The accounts whose balance hasn't been compared with the bank in the last week. */
export const unchecked = (ids: number[], last: Map<number, LastCheck & { on: string }>, today: string) =>
  ids.filter((id) => {
    const c = last.get(id);
    return !c || c.how === "started" || c.apart !== 0 || Date.parse(today) - Date.parse(c.on) > 7 * 86_400_000;
  });

/** What a typing slip looks like: a zero too many or too few, or two digits next to each other swapped. */
export function slip(was: number, is: number): "zero" | "swap" | null {
  if (was <= 0 || is <= 0) return null;
  const [low, high] = was < is ? [was, is] : [is, was];
  if ([10, 100, 1000].some((x) => low * x === high)) return "zero";
  const [a, b] = [String(was), String(is)];
  const off = a.length === b.length ? [...a].flatMap((c, i) => (c === b[i] ? [] : [i])) : [];
  return off.length === 2 && off[1] === off[0] + 1 && a[off[0]] === b[off[1]] && a[off[1]] === b[off[0]] ? "swap" : null;
}

const FEES = [2_500, 6_500, 1_000, 1_500, 2_000]; // BI-FAST, an online transfer, topping up a wallet

export type GapInput = {
  account: Account;
  gap: number;
  since: string | null; // when this account was last right; anything typed in before that isn't the cause
  others: { id: number; gap: number }[]; // the other accounts you compared just now
  entries: Entry[];
  accounts: Account[];
  today: string;
  fmt: (n: number) => string;
  day: (iso: string) => string;
};

/** The likely causes, best first. Empty when nothing fits exactly: a forgotten purchase leaves no trace. */
export function findClues({ account, gap, since, others, entries, accounts, today, fmt, day }: GapInput): Clue[] {
  if (Math.abs(gap) < 0.005) return [];
  const [more, off] = [gap > 0, Math.abs(gap)];
  const eq = (a: number, b: number) => Math.abs(a - b) < 0.005;
  const nameOf = (id: number) => accounts.find((a) => a.id === id)?.name ?? "another account";
  const own = accounts.filter((a) => a.kind !== "receivable").map((a) => a.id);
  const fresh = entries.filter((e) => e.amount && e.account_id !== null && own.includes(e.account_id) && !ONE_SIDED.test(e.item) && (!since || !e.created_at || e.created_at > since));
  const here = fresh.filter((e) => e.account_id === account.id);
  const title = (e: Entry) => `${e.item.replace(/^Transfer · /, "").trim()}, ${day(e.entry_date)}, ${fmt(Math.abs(e.amount))}`;
  const alone = (e: Entry) => !e.link_id && !e.counterparty && !e.reimbursed_by; // nothing was saved together with it
  const open = (e: Entry): Fix => ({ do: "open", href: `/entries?${new URLSearchParams({ q: e.item, account: String(e.account_id) })}` });

  const found: (Clue & { rank: number; id?: number })[] = [];
  const say = (rank: number, clue: Clue, id?: number) => void ((id === undefined || !found.some((f) => f.id === id)) && found.push({ ...clue, rank, id }));

  // 1. Another account is off by the same amount, the other way round.
  const pair = others.find((o) => o.id !== account.id && eq(o.gap, -gap));
  if (pair) {
    const why = `${nameOf(pair.id)} is ${more ? "short by" : "over by"} exactly this, so ${more ? "it was probably paid from there" : `${account.name} probably paid for it`}.`;
    for (const e of here) if (eq(e.amount, -gap)) say(100, { title: title(e), why, fix: alone(e) ? { do: "move", id: e.id, to: pair.id } : open(e) }, e.id);
    for (const e of fresh) if (e.account_id === pair.id && eq(e.amount, gap)) say(100, { title: title(e), why, fix: alone(e) ? { do: "move", id: e.id, to: account.id } : open(e) }, e.id);
    if (!found.length) {
      const [from, to] = more ? [pair.id, account.id] : [account.id, pair.id];
      say(100, { title: `${nameOf(from)} → ${nameOf(to)}, ${fmt(off)}`, why: `${nameOf(from)} has exactly this much less, and ${nameOf(to)} this much more. Did you move it?`, fix: { do: "transfer", from, to, amount: off } });
    }
    return found.slice(0, 4).map(({ title, why, fix }) => ({ title, why, fix }));
  }

  // 2. One entry is exactly the difference: it's in here twice, or it belongs somewhere else.
  const exact = here.filter((e) => eq(e.amount, -gap));
  const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
  const twins = exact.flatMap((e) => {
    const first = entries.find((x) => x.id < e.id && x.account_id === e.account_id && x.kind === e.kind && eq(x.amount, e.amount) && personKey(x.item) === personKey(e.item) && days(x.entry_date, e.entry_date) <= 2);
    return first ? [{ e, first }] : [];
  });
  for (const { e, first } of twins) say(90, { title: title(e), why: `It's in here twice${first.entry_date === e.entry_date ? " on the same day" : `, also on ${day(first.entry_date)}`}.`, fix: alone(e) ? { do: "delete", id: e.id } : open(e) }, e.id);
  for (const e of exact) {
    if (twins.some((t) => t.e === e || t.first === e)) continue;
    const why = e.kind === "transfer" ? "Did this go through?" : e.amount < 0 ? "Paid some other way, or not at all?" : "Did it arrive somewhere else?";
    say(70, { title: title(e), why: `Exactly the difference. ${why}`, fix: alone(e) && e.kind === "normal" ? { do: "move", id: e.id, to: null } : open(e) }, e.id);
  }
  for (const e of fresh) if (e.account_id !== account.id && e.kind === "normal" && eq(e.amount, gap)) say(60, { title: title(e), why: `Logged on ${nameOf(e.account_id!)}, and it's exactly the difference. Was it ${account.name}?`, fix: alone(e) ? { do: "move", id: e.id, to: account.id } : open(e) }, e.id);

  // 3. One amount was typed wrong.
  const slips = here.filter((e) => e.kind === "normal" && (e.amount + gap) * e.amount > 0).map((e) => ({ e, how: slip(Math.abs(e.amount), Math.abs(e.amount + gap)) }));
  for (const how of ["zero", "swap"] as const) {
    const fit = slips.filter((s) => s.how === how);
    if (fit.length > 2) continue; // it fits by chance
    for (const { e } of fit) say(how === "zero" ? 80 : 55, { title: title(e), why: `${how === "zero" ? "A zero too many or too few" : "Two digits swapped"}? With ${fmt(Math.abs(e.amount + gap))} it adds up.`, fix: alone(e) ? { do: "amount", id: e.id, amount: e.amount + gap } : open(e) }, e.id);
  }
  for (const e of here) {
    if (e.kind !== "normal" || !alone(e) || !/\brecurring\b/.test(e.note ?? "") || off > 0.3 * Math.abs(e.amount)) continue;
    say(50, { title: title(e), why: `Added by itself with the usual amount. Was it ${fmt(Math.abs(e.amount + gap))} this time?`, fix: { do: "amount", id: e.id, amount: e.amount + gap } }, e.id);
  }

  // 4. Someone paid you back.
  if (more) {
    for (const p of owedByPerson(entries, accounts.filter((a) => a.kind === "receivable").map((a) => a.id))) if (eq(p.balance, off)) say(75, { title: `Did ${p.name} pay you back?`, why: `${p.name} owes you exactly this. Record it under Owed to me.`, fix: { do: "open", href: "/owed" } });
    const office = awaitingOffice(entries);
    if (office.items.some((e) => eq(-e.amount, off)) || (office.total > 0 && off >= office.total && off <= 2 * office.total)) say(65, { title: "Did the office pay?", why: `It still owes you ${fmt(office.total)}, plus any allowance. Record it under Owed to me.`, fix: { do: "open", href: "/owed" } });
  }

  // 5. Something you always pay the same for, and haven't logged since.
  const past = new Map<string, Entry[]>();
  for (const e of entries) if (e.kind === "normal" && !e.counterparty && e.amount * gap > 0) past.set(personKey(e.item), [...(past.get(personKey(e.item)) ?? []), e]);
  for (const list of past.values()) {
    const last = list.at(-1)!;
    if (list.length < 3 || !list.slice(-3).every((e) => eq(e.amount, gap)) || list.some((e) => fresh.includes(e))) continue;
    say(58, { title: `${last.item}, ${fmt(off)}`, why: `You've had this ${list.length} times, last on ${day(last.entry_date)}, and not since the last check.`, fix: { do: "add", item: last.item, amount: off, category_id: last.category_id, moneyIn: more } });
  }

  // 6. What banks add and take by themselves.
  if (!more) {
    const moved = here.filter((e) => e.kind === "transfer" && !e.counterparty && e.amount < 0).length;
    const fee = FEES.find((f) => off % f === 0 && off / f <= moved);
    if (fee) say(52, { title: `Transfer fees, ${fmt(off)}`, why: `You moved money out ${moved === 1 ? "once" : `${moved} times`} since then, and ${off / fee === 1 ? "one" : off / fee} × ${fmt(fee)} is exactly the difference.`, fix: { do: "add", item: "Transfer fee", amount: off, category_id: null, moneyIn: false } });
  } else if (since && ["bank", "savings"].includes(account.kind)) {
    const balance = entries.reduce((s, e) => s + (e.account_id === account.id ? e.amount : 0), 0);
    if (off <= (balance * 0.06 * Math.max(1, days(today, since.slice(0, 10)))) / 365) say(45, { title: `Interest, ${fmt(off)}`, why: "Small enough to be what the bank paid you on your balance.", fix: { do: "add", item: `Interest ${account.name}`, amount: off, category_id: null, moneyIn: true } });
  }

  return found.sort((a, b) => b.rank - a.rank).slice(0, 4).map(({ title, why, fix }) => ({ title, why, fix }));
}
