// Makes the numbers of a bill agree: quantity x price, the items, the subtotal, tax and discounts, the total, what was paid.
// Used by bill.ts, tested in bill.test.ts.
import { alike, changes, CONFUSED } from "./billline.ts";

/** Prices are whole hundreds. A few stray rupiah at the end are zeros that were misread. */
const rounded = (n: number) => (n > 1000 && n % 100 ? [Math.floor(n / 100) * 100, Math.round(n / 1000) * 1000].filter((v) => alike(n, v)) : []);

/** A number as it was read. */
export type Num = { value: number; sure: number };
/** An amount on an item. priced: what quantity x price says it should be. or: another price on that line. unread: there was one, but it couldn't be read. Discounts are negative. */
export type Price = Num & { priced: number | null; or: number[]; unread?: boolean };
export type Found = { name: string; qty: number | null; unit: number | null; prices: Price[]; rows: number[]; maybe?: boolean }; // maybe: a line without a price that could be a dish
/** Tax, service, a fee or a discount (negative). percent: "PB1 10%". */
export type Extra = Num & { percent: number | null; or: number[] };
/** above: how many of the extras are printed above it. */
export type Subtotal = Num & { above: number };
/** What's printed under the items. other: lines whose label couldn't be read. */
export type Sums = { subtotals: Subtotal[]; total: Num | null; paid: Num | null; extras: Extra[]; other: Num[] };
/** cost: how much had to be assumed. check: items worth a second look. totalSure: false when the total could be another amount. */
export type Fixed = { cost: number; amounts: number[]; total: number; extra: number; off: number; check: number[]; totalSure: boolean };

export const add = (list: number[]) => list.reduce((s, x) => s + x, 0);
export const values = (list: Num[]) => list.map((n) => n.value);
export const costOf = (i: Found) => add(values(i.prices));
export const same = (a: number, b: number) => Math.abs(a - b) < 1;

const NO_WAY = 3;
const LOST = 1.3; // a line that wasn't read at all: about as likely as a misread digit the reader was sure of
/** How hard it is to believe that a number was really `value`: 0 = that's what was read, about 1 = one misread digit. */
function doubt(n: Num, value: number): number {
  if (same(n.value, value)) return 0;
  const weight = n.sure < 0.8 ? 0.6 : n.sure < 0.9 ? 0.8 : n.sure < 0.98 ? 1 : 1.2; // easier when the reader wasn't sure itself
  const [read, real] = [String(n.value), String(value)];
  if (n.value > 0 && real.length === read.length + 1 && real.endsWith(read)) return weight * 1.3; // the first digit is gone
  if (n.value > 0 && value === n.value * 1000) return weight; // or the ".000"
  const c = changes(n.value, value);
  const usual = c?.every((d) => CONFUSED.has(d));
  if (c?.length === 1) return usual ? weight : weight * 1.3;
  if (c?.length !== 2 || !usual || !(n.value % 100) || value % 100) return NO_WAY;
  return Math.floor(n.value / 1000) === Math.floor(value / 1000) ? weight * 1.1 : weight * 1.6; // stray digits where zeros should be
}

/** What tax, service or a discount could be, if the items cost `sum`. A printed percentage tells exactly. firm = that fits. */
function extraOptions(e: Extra, sum: number, all: Extra[]): { value: number; cost: number; firm: boolean }[] {
  const others = add(values(all.filter((x) => x !== e)));
  const before = add(values(all.slice(0, all.indexOf(e))));
  const less = add(values(all.filter((x) => x !== e && x.value < 0)));
  const bases = [sum, sum + before, sum + less, sum + others, sum / (1 + (e.percent ?? 0) / 100)];
  const expected = e.percent === null ? [] : bases.map((base) => Math.sign(e.value) * Math.round((base * e.percent!) / 100));
  const printed = [e.value, ...e.or];
  const right = printed.find((v) => expected.some((x) => Math.abs(x - v) <= 1));
  if (right !== undefined) return [{ value: right, cost: 0, firm: true }];
  const strange = expected.length && e.value > 0 ? 0.2 : 0; // discounts often have a maximum
  return [...printed.map((value, i) => ({ value, cost: strange + (i ? 0.1 : 0), firm: false })), ...[...new Set(expected)].map((value) => ({ value, cost: doubt(e, value) * 0.5, firm: true })).filter((o) => o.cost < NO_WAY * 0.5)];
}

/**
 * Picks every amount so that the bill adds up.
 *
 * There are two sums to go by: items = subtotal, and items + tax and service − discounts = total. When they don't hold,
 * something was misread: a dish, but just as easily the subtotal or the tax. Or a line wasn't read at all. So every
 * explanation is scored by what it needs to have gone wrong, and one is only used when it clearly beats the others.
 * Otherwise the bill is left as read.
 */
export function reconcile(items: Found[], { subtotals, total: printedTotal, paid, extras: under, other }: Sums): Fixed {
  const prices = items.flatMap((i) => i.prices);
  const itemOf = items.flatMap((it, i) => it.prices.map(() => i));
  const perItem = (picks: number[]) => items.map((_, i) => add(picks.filter((_, n) => itemOf[n] === i)));
  const printed = [printedTotal, paid].filter((n) => n !== null);
  const twice = printed.length > 1 && same(printed[0].value, printed[1].value); // the total and what was paid agree
  const taxed = under.some((e) => e.value % 100) || prices.every((p) => p.value % 100);

  type Rest = { cost: number; total: number; sure: boolean; adds: boolean }; // adds: exactly, with everything as printed
  /** If the items cost `sum` together: what else must have gone wrong, and what's the total? own: discounts already taken off the items. */
  const rest = (sum: number, own: number): Rest => {
    // Every way the lines under the items can be read
    let ways: { cost: number; picks: { value: number; firm: boolean }[] }[] = [{ cost: 0, picks: [] }];
    for (const e of under) ways = ways.flatMap((w) => extraOptions(e, sum, under).map((o) => ({ cost: w.cost + o.cost, picks: [...w.picks, o] }))).sort((a, b) => a.cost - b.cost).slice(0, 48);
    const totals: { total: number; cost: number; vague: boolean; adds: boolean }[] = []; // vague: a line is missing, or a tax isn't the percentage it says
    for (const w of ways) {
      const picked = w.picks.map((o) => o.value);
      const [more, less] = [add(picked.filter((v) => v > 0)), add(picked.filter((v) => v < 0))];
      const strange = under.some((e, i) => e.percent !== null && e.value > 0 && !w.picks[i].firm);
      // A subtotal can also be for a part of the bill (labour, parts), so one that fits nothing doesn't say much.
      const parts = subtotals.length > 1 && same(add(values(subtotals)), sum);
      const sub = subtotals.length && !parts ? Math.min(1.5, ...subtotals.flatMap((s) => [sum, sum + add(picked.slice(0, s.above)), ...(own ? [sum - own] : [])].map((v) => doubt(s, v)))) : 0;
      const ends = [{ to: sum + more + less, cost: 0 }];
      if (own && less) ends.push({ to: sum + more, cost: 0 }); // the discounts on the items, listed once more
      if (more) ends.push({ to: sum + less, cost: 0.5 }); // tax that's already in the prices
      for (const o of other) ends.push({ to: sum + more + less - o.value, cost: 0.3 }, { to: sum + more + less + o.value, cost: 0.3 }); // a discount or a fee
      if (other.length > 1) ends.push({ to: sum + more + less + add(values(other)), cost: 0.4 });
      for (const { to, cost } of ends)
        for (const total of new Set([...values(printed), to])) {
          // Lines that say something else were misread. What was paid may also just differ.
          const against = (printedTotal ? doubt(printedTotal, total) : 0) + (paid ? Math.min(doubt(paid, total), printedTotal ? 0.8 : NO_WAY) : 0);
          const gap = Math.abs(total - to);
          const misread = Math.min(NO_WAY, ...under.map((e, i) => (w.picks[i].firm ? NO_WAY : doubt(e, w.picks[i].value + total - to))));
          // A few rupiah of rounding is fine when there's a tax to round, and some tills round the tax to whole hundreds without saying so.
          // Or a line wasn't read: most likely the tax or service, less likely a fee or a discount, and never half the bill.
          const share = (total - to) / sum;
          const lost = share > 0.045 && share < 0.25 ? LOST : Math.abs(share) < 0.25 ? LOST + 0.4 : NO_WAY;
          const line = gap < 1 ? 0 : gap <= 2 ? (taxed ? 0 : 1) : gap < 100 && !(total % 100) && !(sum % 100) ? 0.4 : Math.min(misread, lost);
          totals.push({ total, adds: gap < 1 && !(sub + w.cost + cost) && (!printedTotal || same(printedTotal.value, total)), cost: sub + w.cost + cost + against + line, vague: strange || (gap > 2 && line === lost && misread > lost) });
        }
    }
    totals.sort((a, b) => a.cost - b.cost);
    // What's printed goes before what it should have been, unless that's a lot more likely.
    const onBill = totals.find((t) => printed.some((p) => same(p.value, t.total)));
    const best = onBill && onBill.cost - totals[0].cost < 0.5 ? onBill : totals[0];
    const rival = totals.find((t) => !same(t.total, best.total));
    return { cost: best.cost, total: best.total, adds: best.adds, sure: (!best.vague || twice) && (!rival || rival.cost - best.cost > 0.3) };
  };

  // Most bills only have prices in whole 500s, or whole 100s. One that isn't was probably misread.
  const step = [500, 100].find((n) => prices.filter((p) => !(p.value % n)).length * 3 >= prices.length * 2) ?? 1;
  const odd = (picks: number[], step: number) => picks.flatMap((v, n) => (v % step && prices[n].priced !== prices[n].value ? [itemOf[n]] : []));

  // What each amount could be: as read, another one on its line, or what quantity x price says.
  const options = prices.map((p) => {
    const out = [{ value: p.value, cost: 0 }];
    const option = (value: number, cost: number) => out.some((o) => o.value === value) || out.push({ value, cost });
    for (const v of p.or) option(v, 0.1);
    if (p.priced !== null && p.priced !== p.value) option(p.priced, 0.5);
    if (p.priced !== p.value) for (const v of rounded(Math.abs(p.value))) option(Math.sign(p.value) * v, 0.4);
    if (p.value < 0) option(0, 1); // a discount can also turn out to be for the whole bill
    return out;
  });
  // Every sum those can make (kept apart by discounts), with the fewest corrections.
  let reach = new Map<string, { cost: number; picks: number[] }>([["0|0", { cost: 0, picks: [] }]]);
  for (const o of options) {
    const next: typeof reach = new Map();
    for (const [key, r] of reach) {
      const [sum, own] = key.split("|").map(Number);
      for (const { value, cost } of o) {
        const k = `${sum + value}|${own + Math.min(value, 0)}`;
        if (r.cost + cost < (next.get(k)?.cost ?? Infinity)) next.set(k, { cost: r.cost + cost, picks: [...r.picks, value] });
      }
    }
    reach = next.size > 600 ? new Map([...next].sort((a, b) => a[1].cost - b[1].cost).slice(0, 600)) : next;
  }
  type Story = Rest & { picks: number[]; asked: number; changed: number; missing: number }; // asked: cost of what the lines themselves point out. changed: a price misread some other way. missing: what an unread line cost
  const stories: Story[] = [...reach].map(([key, r]) => {
    const [sum, own] = key.split("|").map(Number);
    const x = rest(sum, own);
    return { ...x, cost: r.cost + x.cost, picks: r.picks, asked: r.cost, changed: -1, missing: 0 };
  });

  // Or one amount was misread in a way its own line doesn't show. Where quantity x price looks better than the amount, start from that.
  const guess = prices.map((p) => {
    const better = p.value % 1000 && p.priced !== p.value ? [p.priced ?? 0, ...rounded(p.value)].find((v) => v > 0 && !(v % 1000)) : undefined;
    return better === undefined ? { value: p.value, cost: 0 } : { value: better, cost: 0.5 };
  });
  const read = guess.map((g) => g.value);
  const start = add(read);
  const own = add(read.filter((v) => v < 0));
  const asked = add(guess.map((g) => g.cost));
  const extra = add(values(under));
  const less = add(values(under).filter((v) => v < 0));
  /** What the items would have to cost for the subtotal or the total to be right. */
  const goals = [
    ...new Set([
      ...subtotals.flatMap((s) => [s.value, s.value + own, s.value - add(values(under.slice(0, s.above)))]),
      ...printed.flatMap((t) => [t.value - extra, t.value - (extra - less), t.value - less]),
    ]),
  ].filter((g) => g > 0.4 * start && !same(g, start)).map((goal) => ({ goal, ...rest(goal, own) }));
  for (const { goal, ...x } of goals) {
    if (goal - start >= 500) stories.push({ ...x, cost: asked + LOST + ((goal - start) % step ? 0.4 : 0) + x.cost, picks: read, asked, changed: -1, missing: goal - start });
    prices.forEach((p, n) => {
      const value = read[n] + goal - start;
      if ((p.priced !== null && p.priced === p.value) || (value > 1000 && value % 100)) return; // its own line agrees with it, or it's no price
      const cost = asked + (p.unread && value > 0 ? 0.2 : doubt(p, value) + (value % step ? 0.4 : 0)) + x.cost;
      stories.push({ ...x, cost, picks: read.map((v, i) => (i === n ? value : v)), asked, changed: n, missing: 0 });
    });
  }

  stories.sort((a, b) => a.cost - b.cost);
  const best = stories[0];
  const others = stories.filter((s) => s.missing !== best.missing || s.picks.some((v, i) => v !== best.picks[i]));
  const unread = prices.flatMap((p, n) => (p.unread ? [itemOf[n]] : []));
  const margin = (others[0]?.cost ?? Infinity) - best.cost;
  const assumed = best.cost - 0.6 * best.asked;
  // The more it assumes, the clearer it has to win.
  if (assumed < 2.5 && margin > 0.25 + 0.3 * Math.max(0, assumed - 1.3)) {
    const amounts = perItem(best.picks);
    // It won, but not by a full misread digit: another amount could still be the wrong one, so point at both.
    const close = margin < 0.9 ? [best, ...others.filter((s) => s.cost - best.cost < 0.9)].flatMap((s) => (s.changed >= 0 ? [itemOf[s.changed]] : [])) : [];
    const onBill = printed.some((p) => same(p.value, best.total));
    return { cost: best.cost, amounts, total: best.total, extra: best.total - add(amounts) - best.missing, off: best.missing, check: [...new Set([...close, ...unread, ...odd(best.picks, best.adds && best.changed < 0 && !best.asked ? 1 : best.cost > 0.3 ? step : Math.min(step, 100))])], totalSure: best.sure && onBill };
  }

  // No clear answer: leave it as read, and say how far off it is and which amounts could be to blame.
  // The items may well be right, and the subtotal or the tax wrong. That has to be a lot harder to believe before they're doubted.
  const says = [{ goal: start, ...rest(start, own) }, ...goals.map((g) => ({ ...g, cost: g.cost + 1 }))].sort((a, b) => a.cost - b.cost || Math.abs(a.goal - start) - Math.abs(b.goal - start))[0];
  const total = !printed.length || printed.some((p) => same(p.value, says.total)) ? says.total : printed[0].value;
  const off = Math.round((says.goal - start) * 100) / 100;
  const blamed = off ? stories.filter((s) => s.changed >= 0 && s.cost < best.cost + 1).map((s) => itemOf[s.changed]) : [];
  const hard = prices.flatMap((p, n) => (p.sure < 0.9 && p.priced !== p.value ? [itemOf[n]] : []));
  return { cost: best.cost, amounts: perItem(read), total, extra: total - says.goal, off, check: [...new Set([...blamed, ...hard, ...unread, ...odd(read, step)])], totalSure: false };
}
