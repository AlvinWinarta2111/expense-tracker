// Who had what on a scanned bill. Pure helpers, tested in claims.test.ts.
//
// One tap gives one portion: "2 Nasi Goreng" for Budi and Sari is a tap each. Once every portion is taken, the next
// person to get it shares it with the others. What people pay (tax, service and discount included) is worked out by
// the same "by order" rules as a split you type in yourself: see divideBill in split.ts.
import type { BillItem } from "./bill.ts";
import type { SplitState } from "./split.ts";

export const ME = "me";
export type Person = { id: string; name: string }; // ME = you

/** Who has an item. null = nobody yet, "all" = everyone shares it. even = shared equally, whatever the number of portions. */
export type Claim = null | "all" | { who: Record<string, number>; even?: boolean };

const sum = (who: Record<string, number>) => Object.values(who).reduce((s, n) => s + n, 0);
const without = (who: Record<string, number>, id: string) => Object.fromEntries(Object.entries(who).filter(([k]) => k !== id));

/** Portions nobody has yet. */
export function left(claim: Claim, qty: number): number {
  if (!claim) return qty;
  const n = claim === "all" || claim.even ? 0 : qty - sum(claim.who);
  return n > 0.001 ? n : 0; // thirds don't add up exactly
}

/** What part of an item is for this person, from 0 to 1. */
export function part(claim: Claim, id: string, qty: number, people: Person[]): number {
  if (!claim) return 0;
  if (claim === "all") return people.some((p) => p.id === id) ? 1 / people.length : 0;
  if (!claim.who[id]) return 0;
  return claim.even ? 1 / Object.keys(claim.who).length : claim.who[id] / Math.max(sum(claim.who), qty);
}

/** One portion more for this person. When none are left, they share it with whoever has it. */
export function give(claim: Claim, id: string, qty: number): Claim {
  if (claim === "all") return claim;
  if (!claim) return { who: { [id]: 1 } };
  if (claim.even || (left(claim, qty) === 0 && claim.who[id])) return claim.who[id] ? claim : { ...claim, who: { ...claim.who, [id]: 1 } };
  return { ...claim, who: { ...claim.who, [id]: (claim.who[id] ?? 0) + Math.min(1, left(claim, qty) || 1) } };
}

/** Takes someone off an item. */
export function take(claim: Claim, id: string, people: Person[]): Claim {
  if (!claim) return null;
  const who = claim === "all" ? Object.fromEntries(people.filter((p) => p.id !== id).map((p) => [p.id, 1])) : without(claim.who, id);
  return Object.keys(who).length ? { who, even: claim === "all" || claim.even } : null;
}

/** Is this person's next tap a "no, not theirs"? Yes when they have it and there's nothing left to take. */
export const has = (claim: Claim, id: string, qty: number) => claim === "all" || Boolean(claim?.who[id] && left(claim, qty) === 0);

/** A tap: a portion more, or off again. */
export const tap = (claim: Claim, id: string, qty: number, people: Person[]): Claim => (has(claim, id, qty) ? take(claim, id, people) : give(claim, id, qty));

/** Everything nobody has yet goes to one person, or is shared by everyone. */
export function giveRest(claim: Claim, to: string, qty: number, people: Person[]): Claim {
  const rest = left(claim, qty);
  if (!rest || claim === "all") return claim;
  if (to === "all") return claim ? { who: Object.fromEntries(people.map((p) => [p.id, (claim.who[p.id] ?? 0) + rest / people.length])) } : "all";
  return { who: { ...claim?.who, [to]: (claim?.who[to] ?? 0) + rest } };
}

/** Someone leaves the table: their items go back to nobody. */
export const forget = (claim: Claim, id: string, people: Person[]): Claim => (claim === "all" || !claim?.who[id] ? claim : take(claim, id, people));

type Item = Pick<BillItem, "name" | "qty" | "amount">;
/** Weighed goods and odd quantities count as one portion. */
export const portions = (i: Item) => (Number.isInteger(i.qty) && i.qty > 0 && i.qty <= 50 ? i.qty : 1);

/** What everyone ordered at menu price, and what's still nobody's. */
export function tally(items: Item[], claims: Claim[], people: Person[]): { of: Record<string, number>; left: { count: number; amount: number } } {
  const of: Record<string, number> = Object.fromEntries(people.map((p) => [p.id, 0]));
  const rest = { count: 0, amount: 0 };
  items.forEach((it, i) => {
    const qty = portions(it);
    for (const p of people) of[p.id] += it.amount * part(claims[i], p.id, qty, people);
    const n = left(claims[i], qty);
    if (n) {
      rest.count++;
      rest.amount += (it.amount * n) / qty;
    }
  });
  return { of, left: rest };
}

/** The same split as the form's "By order". People without items are left out. */
export function toSplit(items: Item[], claims: Claim[], people: Person[]): SplitState {
  const { of } = tally(items, claims, people);
  const had = whoHad(items, claims, people);
  const value = (id: string) => String(Math.round(of[id] ?? 0));
  return { mode: "order", included: true, mine: of[ME] ? value(ME) : "", friends: people.filter((p) => p.id !== ME && of[p.id] > 0).map((p) => ({ name: p.name, value: value(p.id), note: had[p.id] })) };
}

/** What each friend had, by their id, for the message: "Ocha ×2, Edamame (1/4)". */
export function whoHad(items: Item[], claims: Claim[], people: Person[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of people) {
    if (p.id === ME) continue;
    const had = items.flatMap((it, i) => {
      const qty = portions(it);
      const n = part(claims[i], p.id, qty, people) * qty;
      if (!n) return [];
      if (Math.abs(n - Math.round(n)) < 0.001) return [n < 1.5 ? it.name : `${it.name} ×${Math.round(n)}`];
      return [`${it.name} (${fraction(n / qty)})`];
    });
    if (had.length) out[p.id] = had.join(", ").slice(0, 500);
  }
  return out;
}

/** 0.25 → "1/4" */
function fraction(x: number): string {
  for (let d = 2; d <= 24; d++) if (Math.abs(x * d - Math.round(x * d)) < 0.001) return `${Math.round(x * d)}/${d}`;
  return `${Math.round(x * 100)}%`;
}
