// Turns the lines read from a photo of a bill into items, extras and a total. Plain rules, no AI, tested in bill.test.ts.
//
// Digits get misread (a slashed 0 looks like an 8) and whole lines get missed, so nothing is taken at face value: quantity x
// price has to be the amount, and the items plus tax, service and discounts have to be the total. A misread price is corrected
// only when the bill leaves one possible answer, and `was` keeps what was read so it can be shown. Otherwise `off` says how
// much is missing. A total that isn't printed on the bill is never passed off as sure.
//
// billline.ts reads one line, billcheck.ts makes the numbers agree, and this file puts the bill together.
import { add, costOf, reconcile, same, values, type Fixed, type Found, type Num, type Price, type Subtotal, type Sums } from "./billcheck.ts";
import {
  amounts, besides, CHARGE, CUT, figures, findDate, GENERIC, hasAny, HAS_DATE, HEADER, labelOf, letters, list, NOISE, piece, SUM, textOf, tidy, TITLES, wordsOf,
  type Label, type Piece, type Row,
} from "./billline.ts";

export type { Cell, Row } from "./billline.ts";

export type BillItem = {
  name: string;
  qty: number;
  amount: number; // for the whole line, after its own discount
  sure: boolean; // false = worth checking
  was?: number; // what was read, when it was corrected
  rows: number[]; // the lines it came from, to show that part of the photo
};
export type Bill = {
  merchant: string;
  date: string | null; // YYYY-MM-DD
  items: BillItem[];
  extra: number; // tax, service and fees minus discounts: total − items
  total: number;
  totalSure: boolean; // false = no total on the bill (the items were added up), or it could be another amount
  off: number; // what the items are short of the total (0 = the bill adds up)
  paidWith: string | null; // the line that says how it was paid
  breakdown?: { name: string; amount: number }[]; // the lines that make up `extra` as printed ("Ongkos kirim" 9.000, "Voucher" −15.000), only when they add up to it
};

/** It's a whole bill: the items, or the items with the fees and discounts under them, make the total. One amount that is the total proves nothing: a list from a bank can read like that. */
export const addsUp = (b: Bill) => b.totalSure && !b.off && (b.items.length > 1 || b.extra !== 0);

type Line = Piece & { i: number; row: Row; text: string; label: Label; percent: number | null; about: boolean; own: boolean; sure: number };

export function parseBill(rows: Row[], today: string): Bill {
  const texts = rows.map(textOf);
  const none: Bill = { merchant: "", date: findDate(texts, today), items: [], extra: 0, total: 0, totalSure: false, off: 0, paidWith: null };
  // Some cafés print "38" for 38.000 and nothing else: then bare numbers are money too.
  for (const bare of [false, true]) {
    const lines = linesOf(rows, texts, bare);
    const shop = shopAt(rows, lines);
    none.merchant ||= shop < 0 ? "" : tidy(texts[shop].replace(FROM, "")).slice(0, 80);
    const read = (lines: Line[]) => {
      const found = itemsOf(lines, shop);
      return found && finish(none, lines, found, bare);
    };
    const usual = read(lines);
    if (usual && usual.cost <= 0.3 && !(bare && usual.bill.items.length < 2 && !usual.bill.totalSure)) return usual.bill; // "semoga sehat 2026" isn't a bill
    // "Kartu Ucapan  15.000" isn't a way of paying when more items follow it, "Service Motor" isn't a tax, and some tills only
    // print "Makanan  25.000". Read as items, they have to make the bill add up.
    const lastItem = lines.findLastIndex((l) => l.amount && letters(l.full) && !l.label && !l.about);
    const product = (l: Line) => l.amount! > 0 && l.label !== "info" && (l.i < lastItem || l.label === "group" || (l.label === "discount" && besides(l.full).length > 0));
    const other = read(lines.map((l) => (product(l) ? { ...l, label: null } : l)));
    if (other && other.cost <= 0.3 && !other.bill.off && other.bill.totalSure) return other.bill;
    for (const other of bare || !usual ? [] : [-1, 1].flatMap((by) => shifted(rows, by) ?? [])) {
      const moved = linesOf(other, other.map(textOf), bare);
      const found = itemsOf(moved, shop);
      const b = found && finish(none, moved, found, bare);
      if (b && b.cost <= 0.3 && !b.bill.off && b.bill.totalSure) return b.bill;
    }
    const answer = usual && (!bare || usual.bill.items.length > 1) ? usual.bill : onlyTotal(none, lines);
    if (answer) return answer;
  }
  return none;
}

/** On curled paper the amounts can end up one line above or below their labels. Moves such a run back (by: −1 = they're too high). */
function shifted(rows: Row[], by: number): Row[][] {
  const out: Row[][] = [];
  const money = (r?: Row) => r !== undefined && amounts(r.cells.at(-1)!.text).length > 0;
  const alone = (r?: Row) => r !== undefined && r.cells.length === 1 && !letters(r.cells[0].text) && money(r);
  const bareLabel = (r?: Row) => r !== undefined && letters(r.cells.map((c) => c.text).join("")) > 2 && !money(r);
  rows.forEach((r, from) => {
    if (!(by < 0 ? alone(r) : bareLabel(r))) return;
    let to = from + 1;
    while (money(rows[to]) && !alone(rows[to])) to++;
    if (to === from + 1 || !(by < 0 ? bareLabel(rows[to]) : alone(rows[to]))) return;
    const empty = { ...r.cells[0], text: "" };
    out.push(
      rows.map((x, i) => {
        if (i < from || i > to) return x;
        const label = money(x) ? x.cells.slice(0, -1) : x.cells;
        const amount = rows[i + by];
        if (by < 0 ? i === from : i === to) return { ...x, cells: [empty] };
        return { ...x, cells: [...label, amount.cells.at(-1)!] };
      }),
    );
  });
  return out;
}

/** Petrol, parking, a card slip: no items, just a total. */
function onlyTotal(base: Bill, lines: Line[]): Bill | null {
  const paid = (l: Line) => l.label === "paid" || l.label === "cash";
  const amount = (l: Line) => l.firm && l.amount !== null && l.amount >= 1000;
  const total = lines.findLast((l) => l.label === "total" && amount(l));
  const line = total ?? lines.findLast((l) => paid(l) && amount(l));
  if (!line) return null;
  const how = lines.find(paid);
  return { ...base, items: [{ name: base.merchant || "Total", qty: 1, amount: line.amount!, sure: true, rows: [line.i] }], total: line.amount!, totalSure: Boolean(total && total.sure >= 0.9), paidWith: how ? how.text.replace(/\s+/g, " ").trim() : null };
}

const SUMS: Label[] = ["subtotal", "total", "extra", "rounding", "cash", "paid", "change"];
const isSum = (l: Line) => SUMS.includes(l.label);
const priced = (l: Piece) => l.amount !== null || l.unit !== null;
function linesOf(rows: Row[], texts: string[], bare: boolean): Line[] {
  // Where the column of amounts ends: a small number there is an amount too.
  const ends = rows.filter((_, i) => (bare ? figures(texts[i]).length : /[.,]\d{3}\W*$/.test(texts[i]) && amounts(texts[i]).length)).map((r) => r.cells.at(-1)!.x1).sort((a, b) => a - b);
  const edge = ends.length ? ends[Math.floor(ends.length / 2)] : null;
  const out: Line[] = rows.map((row, i) => {
    const text = texts[i];
    let label = labelOf(text);
    const atEdge = edge !== null && Math.abs(row.cells.at(-1)!.x1 - edge) < 0.04;
    const p = piece(text, bare, label === "rounding" ? 1 : label || atEdge ? 50 : null, label !== null);
    const [words, name] = [wordsOf(text), wordsOf(p.full)];
    if (label === "count") label = p.firm ? "total" : "info"; // "Total item: 8", or "Total 8 items  34.900"
    // A line with its own quantity and price is an item, whatever its name says ("Obat Kumur Total Care  1  28.500  28.500").
    if (p.exact && p.unit !== null && p.amount! > 0 && !hasAny(name.slice(0, 1), [...SUM, "jumlah", ...CUT])) label = null;
    // And so are "Paket Hemat A" and "Paket Diskon Ayam", unless something is taken off.
    if ((label === "gift" || (label === "discount" && !hasAny(name.slice(0, 1), CUT))) && !(p.amount! < 0) && besides(p.full).length) label = null;
    const percents = [...row.cells.map((c) => c.text).join("  ").matchAll(/(\d{1,3}(?:[.,]\s?\d{1,2})?)\s*%/g)].map((m) => Number(m[1].replace(/\s/g, "").replace(",", ".")));
    if (label === "extra" && !percents.length && !hasAny(name.slice(0, 1), list("ongkir pengiriman delivery shipping tip tips")) && !hasAny(name, ["fee", "fees"]) && name.some((w) => letters(w) > 1 && !hasAny([w], CHARGE))) label = null;
    const titles = words.filter((w) => TITLES.includes(w)).length;
    const title = titles > 1 && titles >= words.length * 0.6 && p.amount === null; // "Qty Item Almount"
    // Table, cashier, date…: not an item
    const details = hasAny(words, HEADER) || HAS_DATE.test(text) || /\b(?:no|lt)\b\.?\s*:?\s*\d|^\W*[a-z. ]{2,14}\s?:\s?\S/i.test(text);
    const chars = text.toLowerCase().replace(/[^a-z]/g, "");
    const line = chars.length > 9 && new Set(chars).size * 4 <= chars.length; // "=====" read as "seeesees"
    const about = title || line || NOISE.test(text) || (priced(p) && !bare ? hasAny(name.slice(0, 1), HEADER) || /\b(?:telp|tlp|phone|npwp|no|nomor|wa)\W*$/i.test(p.full) : details);
    return { ...p, i, row, text, label, about, percent: percents.length === 1 ? percents[0] : null, own: p.marked || p.lead !== null, sure: Math.min(...row.cells.map((c) => c.sure)) };
  });
  for (const l of out) {
    const next = out[l.i + 1];
    // A group order: who ordered sits above their dishes ("sarigymlover", "budi.santoso  Host"), next to a picture that may be read as a letter. Not part of a dish's name.
    const who = l.row.cells.length > 1 && l.row.cells[0].text.trim().length <= 2 ? textOf({ ...l.row, cells: l.row.cells.slice(1) }) : l.text;
    if (!priced(l) && HANDLE.test(who) && (/host\W*$/i.test(who) || (next && letters(next.full) > 2 && next.amount !== null))) l.about = true;
    // "Rp88.180" with "Sudah termasuk pajak" under it is the total, also when a "Paid" stamp was read next to it.
    if (next && TAX_IN.test(next.text) && l.amount !== null && l.amount > 0 && (!l.label || l.label === "paid") && !letters(l.full.replace(/\bpaid\b/i, ""))) l.label = "total";
  }
  return out;
}

const FEE_WORDS = [...CHARGE, ...CUT, ...list("pengemasan handling")];
const HANDLE = /^\W{0,3}(?=[a-z0-9._]*(?:[._\d]|[a-z]{8}))[a-z][a-z0-9._]{2,29}(?:\s*\W?\s*Host)?\W{0,3}$/; // a username: lower case, no spaces
const TAX_IN = /^\W*(?:sudah\s+)?termasuk\s+(?:pajak|ppn|pb1)|^\W*(?:incl(?:\.|udes|uding)?|including)\s+(?:tax|vat)/i;

type Pending = { text: string; rows: number[]; qty: number | null; own: boolean }; // a name still waiting for its price
type List = { items: Found[]; early: Line[]; end: number }; // early: discounts among the items that are for the whole bill. end: where the totals start
const BULLET = /^\s*[-+*>•·(]/;
const NOTE = /\b(?:level|pedas|less|tanpa|jangan|extra|ekstra|tambah|hot|iced?|dingin|panas|large|regular|normal|medium|sugar|dipisah|catatan|notes?)\b|^\W*no\s+[a-z]/i;

function itemsOf(lines: Line[], shop: number): List | null {
  const numbersOnly = (l: Line) => priced(l) && !letters(l.full); // they belong to a name above
  const next = (l: Line) => lines.slice(l.i + 1).find((n) => priced(n) || !n.label || isSum(n)); // "Diskon 25%" without an amount doesn't count

  // 1. Where the items start: the first price that isn't about the bill itself.
  const first = lines.findIndex((l) => priced(l) && l.firm && !l.about && !l.label && (l.amount ?? 1) > 0);
  if (first < 0) return null;
  // A name can sit on the lines above its price, with a note in between. Lines right under the shop's own details may be that; the shop's name isn't.
  const above = (i: number) => (i > 0 && (i - 1 !== shop || i === first) && !lines[i - 1].about && !lines[i - 1].label ? lines[i - 1] : null);
  const starts = (l: Line | null) => l !== null && letters(l.full) > 0 && l.own; // "Paket A x2", "2 Kopi": the start of an item
  let top = first;
  while (above(top) && !starts(lines[top]) && first - top < 2) top--;
  const underDetails = top > 0 && !above(top);
  let start = first;
  if (letters(lines[first].full)) start = underDetails && top < first && !lines[first].own && letters(lines[first - 1].text) >= 12 ? first - 1 : first;
  else if (underDetails || starts(lines[top])) start = top;
  else while (above(start) && (start === first || NOTE.test(lines[start].full)) && first - start < 3) start--;
  while (starts(above(start))) start--; // "2 Kopi" whose price wasn't read

  // 2. What is a number in front of a name? A quantity if most lines have one, unless they just count up (1. 2. 3.) or are menu codes (21, 34, 52).
  const named = lines.slice(first).filter((l) => l.amount && letters(l.full) && !l.label && !l.about);
  const most = (l: Line[]) => l.length > 0 && l.length * 2 >= named.length;
  // ShopeeFood puts "x 1" on a line of its own under each dish. Then a number in front of a name is a badge on the photo
  // that was read as text ("6"), and one at the end belongs to the name ("Paket Ceria 1").
  const listed = lines.slice(first).filter((l) => l.marked && l.qty !== null && l.amount === null && l.unit === null && !letters(l.full)).length;
  const explicit = listed > 0 && listed * 2 >= named.length;
  const badge = (l: Line) => explicit && l.row.cells.length > 2 && /^\W*[\da-z]{1,2}\W*$/i.test(l.row.cells[0].text) && letters(l.row.cells[1].text) > 1; // "6" or "G"
  const divides = (l: Line, n: number) => !l.amount || l.amount < 1000 || (l.amount / n) % 50 === 0;
  const led = named.filter((l) => l.lead !== null);
  const several = led.filter((l) => l.lead! > 1);
  const counting = led.length > 1 && (led.every((l) => l.dotted) || (led.length > 2 && led.every((l, i) => l.lead === i + 1) && !led.every((l) => divides(l, l.lead!))));
  const codes = several.length > 1 && several.length === led.length && several.filter((l) => divides(l, l.lead!)).length * 2 < several.length;
  const front = explicit || !most(led) ? "name" : counting || codes ? "number" : "quantity";
  const trailing = named.filter((l) => l.trail && l.qty === null);
  const back = !explicit && named.length > 1 && front !== "quantity" && most(trailing) && trailing.every((l) => divides(l, l.trail!)); // "Nasi Putih 3  18.000"
  const bulleted = most(named.filter((l) => BULLET.test(l.text)));
  const CODE = /^[A-Z]{1,2}\d{2,4}\s+(?=[a-z]{2})/i; // "A01 Bakmi Special"
  const coded = named.length > 1 && most(named.filter((l) => CODE.test(l.name)));
  const nameOf = (p: Piece) => (p.marked || front !== "name" ? p.name : p.full).replace(coded ? CODE : "", "");
  const nameOn = (l: Line) => (badge(l) ? nameOf(l).replace(/^\W*[\da-z]{1,2}\W*\s+/i, "") : nameOf(l));
  const qtyOf = (p: Piece) => p.qty ?? (front === "quantity" ? p.lead : null) ?? (back ? p.trail : null);
  // Where the names start, past any number in front of them.
  const nameAt = (l: Line) => {
    const [a, b] = l.row.cells;
    const digits = /^\W*\d+\s*[xX×]?[\s.)]*/.exec(a.text)?.[0].length ?? 0;
    if (b && a.text.trim().length < 3 && letters(b.text) > 1) return b.x0; // a column of quantities, whatever was read there
    if (front === "name" || !digits) return a.x0;
    return digits >= a.text.length && b ? b.x0 : a.x0 + ((a.x1 - a.x0) * digits) / a.text.length;
  };
  const edges = (named.length ? named : lines.slice(start, start + 6)).map(nameAt).sort((a, b) => a - b);
  const nameEdge = edges[Math.floor((edges.length - 1) / 2)];
  const indented = (l: Line) => l.row.cells[0].x0 - nameEdge > 0.025;
  const under = (l: Line) => indented(l) || (BULLET.test(l.text) && !bulleted);
  // How far the names run. One that would have run further goes on underneath: "Sapi Lada Hitam Hot  98.000 / Plate (M)".
  const nameEnd = (l: Line) => {
    const c = l.row.cells.find((c) => letters(c.text) > 1) ?? l.row.cells[0];
    return c.x0 + (c.x1 - c.x0) * Math.min(1, (l.text.indexOf(l.full) + l.full.length) / c.text.length);
  };
  const widest = Math.max(0, ...named.map(nameEnd));
  // How wide one letter is printed. Under a dish in an app, the choices are in smaller letters ("Original"); the rest of a long name isn't.
  const pitch = (l: Line) => {
    const c = l.row.cells.find((c) => letters(c.text) > 1) ?? l.row.cells[0];
    return (c.x1 - c.x0) / Math.max(1, c.text.length);
  };
  const goesOn = (l: Line, last: Found) => {
    const before = lines[l.i - 1];
    if (l.own || under(l) || NOTE.test(l.full) || l.full.includes(",") || last.rows.at(-1) !== l.i - 1 || !letters(before.full) || pitch(l) < 0.92 * pitch(before)) return false;
    const c = l.row.cells[0];
    return nameEnd(before) + ((c.x1 - c.x0) * (l.full.split(" ")[0].length + 1)) / c.text.length > widest + 0.005;
  };

  /**
   * A line without a price. name: the price is on the next line. note: it says something about the item above ("Less sugar",
   * "- Level 3", what's in a set menu). maybe: could be that, or a dish whose price wasn't read.
   */
  const role = (l: Line, last: Found | undefined, waiting: boolean): "name" | "note" | "maybe" => {
    const n = next(l);
    const each = n && last && n.amount === null && last.unit === null && n.unit && costOf(last) % n.unit === 0; // the price each of the item above
    if (n && !n.label && numbersOnly(n) && !each) return waiting && NOTE.test(l.full) ? "note" : "name";
    if (last && (under(l) || NOTE.test(l.full) || (front === "quantity" && !l.own))) return "note";
    if (!n || n.label || n.own) return "maybe"; // its price isn't coming any more
    return last && !l.own && letters(l.full) < 12 ? "maybe" : "name";
  };

  // 3. The items, up to the first line about the whole bill.
  const items: Found[] = [];
  const early: Line[] = [];
  let pending: Pending | null = null;
  const addItem = (name: string, qty: number | null, rows: number[], price: Partial<Price>, unit: number | null = null, maybe = false) =>
    items.push({ name: tidy(name) || "Item", qty, unit, prices: [{ value: 0, sure: 1, priced: null, or: [], ...price }], rows, ...(maybe ? { maybe } : {}) });
  const unread = { unread: true, sure: 0 };
  /** Its price never came. */
  const letGo = (p: Pending | null) => {
    if (p?.own) addItem(p.text, p.qty, p.rows, unread, null, true);
    return null;
  };
  let i = start;
  for (; i < lines.length; i++) {
    const l = lines[i];
    const last = items.findLast((x) => !x.maybe);
    if (l.about && last && /rincian|pembayaran|payment/i.test(l.text)) break; // "Rincian pembayaran"
    if (l.about || l.label === "info" || l.label === "group") continue;
    if (isSum(l) && !(l.label === "extra" && l.percent === null && l.own && front === "quantity")) {
      if (last && (l.amount !== null || (lines[i + 1]?.amount != null && !letters(lines[i + 1].full)))) break;
      continue;
    }
    if (l.label && !priced(l)) continue;
    if (last && l.amount !== null && ((l.label && l.label !== "extra") || l.amount < 0)) {
      const to = discounted(l, last);
      if (to === "end") break;
      if (to) {
        // "HEMAT 10.000" without a minus: may be off the price already
        to.prices.push({ priced: null, sure: l.sure, ...(l.label === "gift" && l.amount > 0 ? { value: 0, or: [-l.amount] } : { value: -Math.abs(l.amount), or: [] }) });
        to.rows.push(i);
      } else early.push(l);
      continue;
    }
    if (l.amount !== null && l.amount < 0) continue;
    // Tax without a name we know: "SC 5%  5.500"
    if (last && l.percent && l.amount && [0, 0.05, 0.1].some((s) => Math.abs((add(items.map(costOf)) * (1 + s) * l.percent!) / 100 - l.amount!) <= 2)) break;

    const [name, qty] = [nameOn(l), qtyOf(l)];
    const amount = l.amount ?? (l.unit !== null ? l.priced ?? l.unit * (qty ?? pending?.qty ?? 1) : null);
    if (!letters(name)) {
      // Only numbers: they belong to the name above them.
      if (pending && amount) {
        addItem(pending.text, qty ?? pending.qty, [...pending.rows, i], { value: amount, priced: worth(l, qty ?? pending.qty), or: [...l.or], sure: l.sure }, l.unit);
        pending = null;
      } else if (pending && qty) pending.qty ??= qty;
      else if (last && amount) {
        last.rows.push(i);
        const p = last.prices[0];
        const unit = l.unit ?? (l.qty && l.qty * amount === p.value ? amount : null);
        if (unit !== null) {
          // The price each of the item above
          last.unit ??= unit;
          last.qty = l.qty ?? last.qty;
          if (last.qty !== null) p.priced ??= Math.round(last.unit * last.qty);
        } else if (last.rows.length === 2) {
          // A second price: one of them is crossed out, and that's the higher one
          p.or.push(Math.max(p.value, amount));
          p.value = Math.min(p.value, amount);
        }
      } else if (last && qty) last.qty ??= qty;
    } else if (!priced(l)) {
      const seen = unreadPrice(l);
      const is = seen ? null : role(l, last, pending !== null);
      if (last && !pending && !seen && is !== "name" && goesOn(l, last)) {
        last.name += ` ${tidy(name)}`;
        last.rows.push(i);
        continue;
      }
      if (seen || is === "maybe") pending = letGo(pending);
      if (seen) addItem(nameOf(seen), qtyOf(seen), [i], unread);
      else if (is === "maybe") addItem(name, qty, [i], unread, null, true);
      else if (is === "name") {
        if (pending && l.own && (pending.own || l.marked)) pending = letGo(pending);
        const start: Pending = pending ?? { text: "", rows: [], qty: null, own: l.own };
        pending = { ...start, text: `${start.text} ${name}`.trim(), rows: [...start.rows, i], qty: start.qty ?? qty };
      }
    } else if (amount) {
      // With a quantity of its own it's a dish, and so it is when it isn't clearly under the one above: two dishes can't be split apart later.
      const counted = l.own || /\s\s\d{1,3}\s\s/.test(l.text);
      const beneath = last && under(l) && (BULLET.test(l.text) || nameAt(l) - nameAt(lines[last.rows[0]]) > 0.02);
      if (last && !pending && !counted && (beneath || /\+\s?(?:rp\W*)?\d/i.test(l.text))) {
        // "+ Oat milk 5.000" goes with the item above. It may be in its price already.
        last.name += ` + ${tidy(name)}`;
        last.prices.push({ value: amount, priced: l.unit !== null && last.qty !== null ? l.unit * last.qty : null, or: [0], sure: l.sure });
        last.rows.push(i);
        continue;
      }
      if (pending?.own && l.own) pending = letGo(pending);
      const text = back && l.trail ? name.replace(/\s+\d{1,2}$/, "") : name;
      const n = qty ?? pending?.qty ?? null;
      addItem(pending ? `${pending.text} ${text}` : text, n, [...(pending?.rows ?? []), i], { value: amount, priced: worth(l, n), or: [...l.or], sure: l.sure }, l.unit);
      pending = null;
    }
  }
  letGo(pending);
  return items.some((x) => !x.maybe) ? { items, early, end: i } : null;

  /** What quantity x price comes to. */
  function worth(l: Line, qty: number | null): number | null {
    return l.priced ?? (l.unit !== null && qty !== null ? Math.round(l.unit * qty) : null);
  }
  /** "1 Penyetan Empal   3#.0?0": there is a price, but it can't be read. Gives back the rest of the line. */
  function unreadPrice(l: Line): Piece | null {
    const text = l.row.cells.at(-1)!.text.trim();
    if (l.row.cells.length < 2 || l.qty !== null || letters(text) > 2 || !/\d.*[.,\W]|[.,\W].*\d/.test(text)) return null;
    const p = piece(textOf({ ...l.row, cells: l.row.cells.slice(0, -1) }), false, null, false);
    return letters(p.full) > 2 ? p : null;
  }
  /** Which item a discount is for: the one it names, or the one above it. null = the whole bill, "end" = that, and the list is over. */
  function discounted(l: Line, last: Found): Found | null | "end" {
    const size = Math.abs(l.amount!);
    const words = besides(l.full);
    const it = words.length ? items.findLast((x) => words.every((w) => wordsOf(x.name).includes(w)) && costOf(x) >= size) : undefined;
    if (it) return it;
    const after = lines.slice(l.i + 1).find((n) => n.amount !== null && (!n.label || isSum(n)));
    const more = Boolean(after && !isSum(after)); // more items follow
    const isShare = (of: number) => l.percent !== null && Math.abs((of * l.percent) / 100 - size) <= 1;
    const whole = !isShare(costOf(last)) && isShare(add(items.map(costOf)));
    if (!whole && size <= costOf(last) && (more || indented(l) || isShare(costOf(last)) || (after?.label === "subtotal" && l.percent === null))) return last;
    return more ? null : "end";
  }
}

/** The lines under the items (tax, service, discounts, the total, how it was paid), and then the numbers made to agree. */
function finish(blank: Bill, lines: Line[], { items: all, early, end }: List, bare: boolean): { bill: Bill; cost: number } {
  const base = { ...blank };
  const sums: Sums = { subtotals: [], total: null, paid: null, extras: [], other: [] };
  const lastTotal = lines.findLastIndex((l) => l.i >= end && l.label === "total" && l.amount !== null);
  const totals: Subtotal[] = [];
  const payments: (Num & { cash: boolean })[] = [];
  const points: Num[] = []; // "GoPay Coins  10.000" under the total: paid with points
  const parts: { name: string; amount: number }[] = []; // the lines under the items, as printed
  let back: Num | null = null;
  let waiting: Label = null; // a label with its amount on the next line
  let waitingName = "";
  for (const l of [...early, ...lines.slice(end)]) {
    const label = l.label ?? (letters(l.full) ? null : waiting);
    // "Diskon Group Order ⓘ" is read as "… Order 1", or "Biaya Layanan ⓘ" as "… Layanani". "Biaya Transaksi" keeps its i.
    const own = tidy(l.full).replace(/(?<=\S\s+\S+)\s+[1iIl|!ⓘ①]$/, "").replace(/(?<=\s)([a-z]{3,})[1iIl|]$/i, (w, word: string) => (hasAny([word.toLowerCase()], FEE_WORDS) ? word : w));
    const name = own || waitingName;
    waiting = l.amount === null ? l.label : null;
    waitingName = l.amount === null ? tidy(l.full) : "";
    // "Dibayar pakai" on its own says nothing yet: the line under it names GoPay.
    if (label === "cash" || label === "paid") base.paidWith = base.paidWith && !BARE_PAID.test(base.paidWith) ? base.paidWith : l.text.replace(/\s+/g, " ").trim();
    if (l.amount === null || label === "info" || label === "group") continue;
    const n = { value: l.amount, sure: l.sure };
    if (label === "change") back = n;
    else if (label === "cash" || label === "paid") payments.push({ ...n, cash: label === "cash" });
    else if (lastTotal >= 0 && l.i > lastTotal) {
      if (label === "gift" && n.value > 0) points.push(n);
      continue; // some bills repeat the tax after the total
    } else if (label === "total") totals.push({ ...n, above: sums.extras.length });
    else if (label === "subtotal") sums.subtotals.push({ ...n, above: sums.extras.length });
    else if (label || l.percent !== null || n.value < 0) {
      const minus = label === "discount" || label === "void" || label === "gift";
      const included = /\b(?:incl?|included|includes|termasuk)\b/i.test(l.text) ? [0] : [];
      sums.extras.push({ ...n, value: minus ? -Math.abs(n.value) : n.value, percent: l.percent, or: [...l.or.map((v) => (minus ? -v : v)), ...included] });
      parts.push({ name, amount: minus ? -Math.abs(n.value) : n.value });
    } else if (l.i < lastTotal) {
      sums.other.push(n);
      parts.push({ name, amount: n.value });
    }
  }
  // The last total counts; one before it is a subtotal. Unless the last one is the cash that was handed over.
  let total = totals.pop() ?? null;
  if (total && back && totals.length && same(total.value - back.value, totals.at(-1)!.value)) {
    payments.push({ ...total, cash: true });
    total = totals.pop()!;
  }
  // "158,00" under 158.000 worth of food: the end is cut off.
  const cost = add(all.map(costOf));
  const whole = (n: Num | null) => (n && !bare && n.value < 1000 && cost > 5000 ? (n.value * 1000 > cost / 3 && n.value * 1000 < cost * 3 ? { ...n, value: Math.floor(n.value) * 1000 } : null) : n);
  sums.total = total = total && whole(total) && { ...total, value: whole(total)!.value };
  sums.subtotals.push(...totals);
  // What was paid: one of the payments, all of them together, or the cash minus the change.
  const given = { value: add(values(payments)), sure: Math.min(1, ...payments.map((p) => p.sure)) };
  const change = back ?? { value: 0, sure: 1 };
  const paid = [...payments, given].flatMap((p) => [p, { value: p.value - change.value, sure: Math.min(p.sure, change.sure) }]);
  const likely = payments.length && (change.value || !total || payments.some((p) => !p.cash)) ? { value: given.value - change.value, sure: Math.min(given.sure, change.sure) } : null;
  const withPoints = { value: given.value + add(values(points)), sure: Math.min(given.sure, ...points.map((p) => p.sure)) }; // part in GoPay, part in coins
  sums.paid = paid.find((p) => p.value > 0 && total && same(p.value, total.value)) ?? (points.length && total && same(withPoints.value, total.value) ? withPoints : null) ?? (likely && likely.value > 0 ? likely : null);

  let items = all.filter((x) => !x.maybe);
  let fixed = reconcile(items, sums);
  const instead = (other: Found[], better: (f: Fixed) => boolean) => {
    const f = reconcile(other, sums);
    if (better(f)) [items, fixed] = [other, f];
  };
  // A last "item" that costs as much as all the others together is a subtotal whose label couldn't be read.
  if (fixed.cost > 0.3 && items.length > 2 && costOf(items.at(-1)!) === add(items.slice(0, -1).map(costOf))) {
    const last = items.at(-1)!;
    sums.subtotals.push({ value: costOf(last), sure: Math.min(...last.prices.map((p) => p.sure)), above: 0 });
    instead(items.slice(0, -1), (f) => f.cost < fixed.cost);
  }
  // Short, and there's a line without a price: that's probably the dish that's missing.
  const maybe = all.length - items.length;
  if (fixed.off > 0 && all.some((x) => x.maybe) && maybe <= 3) instead(all, () => true);
  // Quantities and prices each, without an amount: "2 Kopi  18.000" is 36.000.
  if (fixed.cost > 0.3 && items.some((x) => x.qty! > 1 && x.unit === null))
    instead(items.map((x) => (x.unit === null && x.qty !== null && x.prices.length === 1 ? { ...x, unit: x.prices[0].value, prices: [{ ...x.prices[0], value: x.prices[0].value * x.qty, priced: x.prices[0].value * x.qty }] } : x)), (f) => f.cost < 0.2 && !f.off);

  const biggest = Math.max(fixed.total, ...fixed.amounts);
  const scale = bare && biggest < 2000 && (biggest < 500 || fixed.amounts.some((v) => v % 100)) ? 1000 : 1;
  const money = (n: number) => Math.round(n * scale * 100) / 100;
  const out: BillItem[] = [];
  items.forEach((it, n) => {
    const amount = fixed.amounts[n];
    let qty = it.qty && Number.isInteger(it.qty) ? it.qty : 1;
    // A misread quantity: 8 × 6.000 can't be 18.000.
    if (it.unit && it.prices.length === 1 && amount && qty * it.unit !== amount && amount % it.unit === 0 && amount / it.unit < 100) qty = amount / it.unit;
    if (!amount && !it.prices[0].unread) {
      // Cancelled, or free. Buy one get one belongs with the one that was paid for.
      const twin = lines[it.rows.at(-1)!].label === "void" ? undefined : out.findLast((o) => o.name === it.name);
      if (twin) Object.assign(twin, { qty: twin.qty + qty, rows: [...twin.rows, ...it.rows] });
      return;
    }
    // Choosing between two printed prices isn't a correction.
    const printed = it.prices.reduce<number[]>((sums, p) => [...new Set(sums.flatMap((s) => [p.value, ...p.or].map((v) => s + v)))].slice(0, 64), [0]);
    const corrected = !it.prices[0].unread && !printed.some((v) => same(v, amount));
    out.push({ name: it.name, qty, amount: money(amount), sure: !fixed.check.includes(n), ...(corrected ? { was: money(costOf(it)) } : {}), rows: it.rows });
  });
  // The fees and discounts one by one, but only as printed: when one of them had to be read differently, just the sum is shown.
  const shown = parts.length > 0 && same(add(parts.map((p) => p.amount)), fixed.extra);
  const breakdown = shown ? { breakdown: parts.map((p) => ({ name: p.name || (p.amount < 0 ? "Discount" : "Fee"), amount: money(p.amount) })) } : {};
  return { bill: { ...base, items: out, extra: money(fixed.extra), total: money(fixed.total), totalSure: fixed.totalSure, off: money(fixed.off), ...breakdown }, cost: fixed.cost };
}

/** A line that only says it was paid, not with what: "Dibayar pakai", "Metode Pembayaran", "Paid with". */
const BARE_PAID = /^\W*(?:(?:di)?bayar(?:\s+(?:pakai|dengan|via|menggunakan|pake))?|metode\s+pembayaran|pembayaran|payment(?:\s+method)?|paid\s+(?:with|by|using|via))\W*$/i;

const FROM = /^\W*(?:(?:order(?:ed)?|pesanan|pesan|beli)\s+(?:from|dari)|(?:merchant|outlet|nama toko)\s*:)\s*/i; // "Order from  Nasi Bali Men Runtu"
const APPS = /\b(?:go-?food|gojek|shopee-?food|grab-?food)\b/i;
const FILE = /\.(?:pdf|jpe?g|png|webp|heic)$/i;
/** The line with the shop's name: the one that says so, or the biggest one near the top, or the first one that is a name. */
function shopAt(rows: Row[], lines: Line[]): number {
  const says = lines.findIndex((l) => l.i < 8 && FROM.test(l.text) && letters(l.text.replace(FROM, "")) > 2);
  if (says >= 0) return says;
  // GoFood's receipt: "Delivered on 2 November 2026 at 19:51 from", and the shop on the next line.
  const from = lines.findIndex((l) => /\b(?:from|dari)\W*$/i.test(l.text) && lines[l.i + 1] && letters(lines[l.i + 1].text) > 2 && !priced(lines[l.i + 1]) && !lines[l.i + 1].about);
  if (from >= 0) return from + 1;
  const typical = [...rows.map((r) => r.h)].sort((a, b) => a - b)[Math.floor(rows.length / 2)];
  // Near the top and starting on the left half: not a button on the right ("Tambah"), and not a line cut in half by the edge of the screen.
  const top = (l: Line) => l.i < 6 && letters(l.text) > 2 && l.row.cells[0].x0 < 0.5 && l.row.h >= 0.7 * typical;
  // Not the app ("Pesan makan di ShopeeFood…"), not the file a receipt was opened from, and not text that starts in lower case: the cut-off end of a banner.
  const word = (t: string) => /[a-z]{3,}/i.exec(t)?.[0] ?? "";
  const plain = (l: Line) => !priced(l) && !GENERIC.test(l.text.trim()) && !/\S\s*:\s*\S/.test(l.text) && !APPS.test(l.text) && !FILE.test(l.text.trim()) && !/^[a-z]/.test(word(l.text));
  let names = lines.filter((l) => top(l) && (/^\W*spbu\b/i.test(l.text) || (plain(l) && !l.about)));
  // "Kopi Senja Ruang Tamu": when nothing else can be the name, a word like tamu or meja further on doesn't rule a line out.
  const late = (l: Line) => !/\d/.test(l.text) && wordsOf(l.text).findIndex((w) => hasAny([w], HEADER)) >= 2 && wordsOf(l.text).filter((w) => TITLES.includes(w)).length < 2;
  if (!names.length) names = lines.filter((l) => top(l) && plain(l) && late(l));
  return (names.find((l) => l.row.h > typical * 1.25) ?? names[0])?.i ?? -1;
}
