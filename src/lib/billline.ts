// What one printed line of a bill says: its numbers, whether it's a dish or a total, and the name, quantity and price on it.
// Plain rules, no AI. Used by bill.ts, tested in bill.test.ts.

/** One piece of text. x0 and x1: where it starts and ends across the bill (0 = left edge, 1 = right edge). */
export type Cell = { text: string; x0: number; x1: number; sure: number; tint?: Tint };
export type Tint = "green" | "red";
/** One printed line, left to right. h = height of the text. */
export type Row = { cells: Cell[]; h: number };

// ---------- numbers ----------

/** A number on a line. money: printed like an amount ("70.000", "35K", "Rp 500", "44000"). Others can be a quantity, a small amount or part of a name. */
export type Figure = { value: number; money: boolean; weight: number | null; start: number; end: number }; // weight: the same digits as kilos (1,250)

const DIGIT = "[\\dOQDIL|SBZEGAT]"; // digits, and letters they're mistaken for
const LOOKALIKE: Record<string, string> = { O: "0", Q: "0", D: "0", e: "0", I: "1", L: "1", "|": "1", S: "5", B: "8", Z: "2", E: "6", G: "6", A: "4", T: "7" };
const SIGN = "[-−–+(]";
const GROUPED = `${DIGIT}{1,3}(?:[.,]\\s?${DIGIT}{3})*[.,]\\s?${DIGIT}{3,4}(?:[.,]\\s?${DIGIT}{1,2})?`;
const PREFIX = `(?:(?:rp|idr)\\b\\.?\\s*|[fpkb]p\\b\\.?\\s?|(?:rp|idr|[a-z]{2})(?=${DIGIT}*\\d)\\.?)?`;
const NOT_AFTER = "(?![\\w%:]|/\\d|[.,]\\s?\\w|-\\w|\\s?%)";
const MONEY = new RegExp(`(?<![\\w.,#/-])(${SIGN}\\s?)?${PREFIX}(${SIGN}\\s?)?(?:(${GROUPED})|(\\d{1,4}(?:[.,]\\d{1,2})?)\\s?(?:k|rb|ribu)|(?<=rp\\.?\\s*|idr\\.?\\s*)(\\d{1,8}))(\\)|-)?${NOT_AFTER}`, "gi");
const BARE = new RegExp(`(?<![\\w.,:#/%-])(${SIGN}\\s?)?(\\d+(?:[.,]\\d{1,3})?)\\)?${NOT_AFTER}`, "g");

/** Every number in a line of text that stands on its own: no dates, times, percentages or phone numbers. */
export function figures(text: string): Figure[] {
  const out: Figure[] = [];
  const signed = (n: number, sign: string) => (n && (/[-−–]/.test(sign) || (sign.includes("(") && !sign.includes("+"))) ? -n : n); // (4,900) is minus, (+2.000) isn't
  for (const m of text.matchAll(MONEY)) {
    const [, s1, s2, grouped, thousands, bare, s3] = m;
    let value: number, weight: number | null = null, money = true;
    if (thousands) value = Math.round(Number(thousands.replace(",", ".")) * 1000);
    else if (bare) value = Number(bare);
    else {
      if (!/\d/.test(grouped) || (grouped.match(/[^\d.,\sOoIl|]/g) ?? []).length > 1) continue; // a word
      const parts = grouped.replace(/\s/g, "").replace(/[^\d.,]/g, (c) => LOOKALIKE[c] ?? LOOKALIKE[c.toUpperCase()] ?? "").split(/[.,]/);
      if (parts.length === 2) weight = Number(parts.join("."));
      if (parts[0] === "0" && weight !== null) money = false; // 0,452 kg
      else if (parts[0].startsWith("0")) continue; // 01.234: a number, not money
      if (parts.length > 2 && parts.at(-1)!.length < 3) parts.pop(); // cents
      parts.push(parts.pop()!.slice(0, 3)); // a 4th digit is the edge of the paper
      value = money ? Number(parts.join("")) : weight!;
    }
    out.push({ value: signed(value, [s1, s2, s3].join("")), money, weight, start: m.index, end: m.index + m[0].length });
  }
  for (const m of text.matchAll(BARE)) {
    const [start, end] = [m.index, m.index + m[0].length];
    if (/^0\d|^\d{9}/.test(m[2]) || out.some((f) => start < f.end && end > f.start)) continue; // a phone number or a barcode
    const [value, whole] = [Number(m[2].replace(",", ".")), /^\d+$/.test(m[2])];
    out.push({ value: signed(value, m[1] ?? ""), money: whole && value >= 1000 && value < 1e7 && value % 100 === 0, weight: whole ? null : value, start, end });
  }
  return out.sort((a, b) => a.start - b.start);
}
export const amounts = (text: string) => figures(text).filter((f) => f.money);

/** Digits that get mistaken for each other on a printed bill. */
export const CONFUSED = new Set(["08", "09", "06", "03", "02", "05", "17", "14", "38", "56", "58", "68", "69", "89", "35", "39", "27", "28", "49", "13", "23", "12"]);

/** Which digits differ between two amounts, e.g. ["08"] for 70.800 and 70.000. null when they're not the same length. */
export function changes(a: number, b: number): string[] | null {
  const [x, y] = [String(Math.abs(a)), String(Math.abs(b))];
  if (x.length !== y.length || a * b <= 0) return null;
  return [...x].flatMap((d, i) => (d === y[i] ? [] : [[d, y[i]].sort().join("")]));
}
export function alike(a: number, b: number): boolean {
  const c = changes(a, b);
  return c !== null && c.length > 0 && c.length <= 2 && c.every((d) => CONFUSED.has(d));
}

// ---------- words ----------

/** Lower-case words, with the digits inside a word read as letters ("T0TAL"). */
export const wordsOf = (text: string) => text.toLowerCase().split(/[^a-z\d]+/).filter(Boolean).map((w) => (/[a-z].*[a-z]/.test(w) ? w.replace(/0/g, "o").replace(/1/g, "l").replace(/5/g, "s") : w));

// Only these may have a misread letter. The rest have look-alikes on a menu: bayar/bakar, biaya/biasa, kirim/krim, change/charge.
const FORGIVING = new Set("total subtotal diskon discount kembali kembalian service pembulatan rounding jumlah tagihan pembayaran layanan potongan voucher pengiriman".split(" "));
function like(word: string, want: string): boolean {
  if (word === want) return true;
  if (!FORGIVING.has(want) || Math.abs(word.length - want.length) > 1) return false;
  let i = 0;
  while (i < word.length && word[i] === want[i]) i++;
  const [a, b] = [word.slice(i), want.slice(i)];
  return a.slice(1) === b.slice(1) || a.slice(1) === b || a === b.slice(1);
}
export const list = (s: string) => s.split(" ");
export const hasAny = (words: string[], wanted: string[]) => words.some((w) => wanted.some((x) => like(w, x)));

export const SUM = list("total subtotal tagihan ttl nett netto due");
const BACK = list("kembali kembalian change");
const VOID = list("void voided batal dibatalkan cancel canceled cancelled refund retur");
export const CUT = list("disc discount diskon potongan voucher voucer kupon coupon rebate");
const GIFT = list("promo cashback gratis free bebas hemat saved saving savings koin coin coins poin point points offer offers subsidi bogo"); // taken off, but only with a minus or under the items
const TAX = list("pb pb1 pbi pbl pbjt pajak ppn tax vat gst service serv svc servis layanan pelayanan");
const FEE = list("biaya ongkir ongkos pengiriman delivery shipping kemasan packaging packing admin asuransi donasi tip tips"); // only at the start: "air kemasan" is something to drink
// With any other word it's something you bought: "Room Service", "Servis AC", "Ongkos Jahit".
export const CHARGE = [...TAX, ...FEE, ...list("fee fees charge surcharge kirim antar penanganan pemesanan platform order small aplikasi app resto restaurant restoran hotel gov govt daerah pemerintah dan and box plastik kantong bag take away takeaway lain lainnya other incl inc include included including termasuk rp idr")];
const CASH = list("tunai cash uang");
const METHOD = list("debit debet kredit credit visa mastercard qris gopay ovo dana shopeepay linkaja edc card kartu transfer saldo bca mandiri bri bni cimb jenius seabank dp deposit sisa metode");
const PAID = [...METHOD, ...list("bayar dibayar pembayaran payment paid")];
const COUNT = list("item items qty pcs menu produk barang porsi");
const GROUP = list("makanan minuman food foods beverage beverages drink drinks snack snacks dessert desserts");
export const HEADER = list("spbu volume pompa nozzle nopol mekanik crew meja table kasir ksr kapster operator cashier server waiter waitress pax guest tamu order bill receipt struk nota invoice tgl tanggal date time jam npwp telp tlp phone whatsapp jl jln jalan ruko lantai member customer pelanggan collected served terminal shift trx transaksi pesanan rincian ringkasan detail waktu");
export const TITLES = list("no qty item items amount harga price jumlah jml total subtotal nama menu description deskripsi keterangan barang produk layanan satuan unit berat pcs disc diskon"); // column titles
export const NOISE = /^(?:\W*(?:dine[ -]?in|take ?away|lunas|reprint|copy|paid|makan di tempat|bungkus|delivery)\W*)+$/i;
export const GENERIC = /^(?:detail|rincian|struk|receipt|invoice|nota|bill|welcome|selamat|terima kasih|order|pesanan|riwayat)\b/i;

/** What a discount line says besides that it's a discount: "Disc Sabun Colek" → sabun, colek. */
export const besides = (text: string) => wordsOf(text).filter((w) => letters(w) > 2 && !hasAny([w], [...CUT, ...VOID, ...GIFT, ...FEE, "member", "item", "beli", "buy", "get"]));

/** group: the total of the food or the drinks only. count: "Total item: 8". gift: off with a minus, otherwise a name ("Promo Ayam"). info: nothing to add up. */
export type Label = "subtotal" | "total" | "group" | "count" | "extra" | "rounding" | "discount" | "void" | "gift" | "cash" | "paid" | "change" | "info" | null;

/** What a line is about, if it isn't an item. */
export function labelOf(text: string): Label {
  let w = wordsOf(figures(text).reduceRight((t, f) => (f.money ? `${t.slice(0, f.start)} ${t.slice(f.end)}` : t), text)).filter((x) => /[a-z]/.test(x));
  if (w.length > 3 && w.every((x) => x.length === 1)) w = [w.join("")]; // "T O T A L"
  w = w.flatMap((x) => /^(harga|total|grand|service|jumlah|diskon)(jual|total|bayar|belanja|charge|harga|pembayaran|tagihan|member)$/.exec(x)?.slice(1) ?? x); // "HARGAJUAL"
  if (w.length > 1 && FORGIVING.has(w.join(""))) w = [w.join("")]; // "Juml ah"
  const has = (l: string[]) => hasAny(w, l);
  const starts = (l: string[]) => hasAny(w.slice(0, 1), l);
  if (has(BACK)) return "change";
  if (w.includes("dpp") || (w.includes("saldo") && has(["awal", "akhir", "sisa"]))) return "info"; // what the tax was worked out from, what's left on a card
  const at = starts(["jumlah", "jml"]) || (starts(["harga", "price"]) && (w.length <= 2 || has(SUM))) ? 0 : w.findIndex((x) => hasAny([x], SUM));
  if (at > 0 && hasAny(w.slice(0, at), METHOD)) return "paid"; // "Sisa tagihan"
  if (at >= 0 && !hasAny(w.slice(0, at), [...CUT, ...TAX, ...FEE])) {
    // What comes right after it tells what it's the total of.
    const of = w.slice(at + 1).filter((x) => !list("harga biaya semua pesanan belanja untuk order bill amount").includes(x)).slice(0, 1);
    const sub = like(w[at], "subtotal") || w[at - 1] === "sub" || (at === 1 && w[0] === "s");
    if (hasAny(of, GROUP)) return "group";
    if (hasAny(of, COUNT)) return sub ? "subtotal" : "count"; // "Subtotal (3 menu)" is still a subtotal, also with no total under it
    if (hasAny(of, GIFT)) return "info"; // "Total Hemat", "Total Poin"
    if (hasAny(of, CUT)) return "discount";
    if (hasAny(of, [...TAX, ...FEE])) return "extra";
    if (hasAny(of, CASH)) return "cash";
    if (hasAny(of, METHOD)) return "paid";
    return sub || (["harga", "price"].includes(w[at]) && !has(["total"])) || hasAny(of, ["sebelum", "before"]) ? "subtotal" : "total";
  }
  if (has(VOID)) return "void";
  if (has(CUT)) return "discount";
  if (starts(["anda", "kamu", "you"]) && has(GIFT)) return "info"; // "Anda hemat 6.500"
  if (has(GIFT)) return "gift";
  if (w.length && w.every((x) => GROUP.includes(x))) return "group";
  if (has(TAX) || starts(FEE) || has(["fee", "fees", "charge", "surcharge"])) return "extra";
  if (has(["pembulatan", "rounding"])) return "rounding";
  if (w[0] === "uang" && w[1] === "muka") return "paid";
  if (starts(CASH)) return "cash";
  return starts(PAID) ? "paid" : null;
}

// ---------- dates and names ----------

export const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, agu: 8, ags: 8, agt: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, des: 12 };

/** The date on the bill, if it's believable: not in the future and at most a year ago. */
export function findDate(texts: string[], today: string): string | null {
  const ok = (y: number, m: number, d: number) => {
    const t = new Date(Date.UTC(y < 100 ? y + 2000 : y, m - 1, d));
    const s = t.toISOString().slice(0, 10);
    return t.getUTCMonth() === m - 1 && t.getUTCDate() === d && s <= today && Date.parse(today) - t.getTime() < 366 * 86_400_000 ? s : null;
  };
  for (const line of texts) {
    const text = line.replace(/(20\d{2})(\d{2}[:.]\d{2})/g, "$1 $2"); // "21-12-202619:02"
    let m = /(?<!\d)(\d{1,2})\s?[-/.]\s?(\d{1,2})(?:\s?[-/.]\s?(?=\d{2,4})|\s{1,2}(?=\d{4}))(\d{4}|\d{2})(?!\d)/.exec(text);
    let date = m && (ok(Number(m[3]), Number(m[2]), Number(m[1])) ?? ok(Number(m[3]), Number(m[1]), Number(m[2])));
    if (!date && (m = /(?<!\d)(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(text))) date = ok(Number(m[1]), Number(m[2]), Number(m[3]));
    if (!date && (m = /(?<!\d)(\d{1,2})[\s.-]*([a-z]{3})[a-z]*[\s.,'-]*(\d{4}|\d{2})(?!\d)/i.exec(text)) && MONTHS[m[2].toLowerCase()]) date = ok(Number(m[3]), MONTHS[m[2].toLowerCase()], Number(m[1]));
    if (!date && (m = /\b([a-z]{3})[a-z]*\.?\s*(\d{1,2})(?:st|nd|rd|th)?[\s,]+(\d{4})(?!\d)/i.exec(text)) && MONTHS[m[1].toLowerCase()]) date = ok(Number(m[3]), MONTHS[m[1].toLowerCase()], Number(m[2])); // "Jul 22, 2026"
    if (date) return date;
  }
  return null;
}
export const HAS_DATE = /\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}[\s-]+(?:jan|feb|mar|apr|may|mei|jun|jul|aug|agu|ags|agt|sep|oct|okt|nov|dec|des)[a-z]*[\s-]+\d{2,4}|^\W*\d{1,2}[:.]\d{2}\b|\b\d{1,2}[:.]\d{2}(?::\d{2})?\s*(?:am|pm|wib)?$/i;

/** ALL CAPS becomes Title Case; anything else stays as printed. Product codes and dates in front go: "1001-Choco Bun", "12/09 Laundry". */
export function tidy(text: string): string {
  const s = text
    .replace(/\s+/g, " ")
    .replace(/^\W*(?:\d{4,}\s?[-.:]?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s?(?=\D*[a-z]{3})/i, "")
    // "G0reng", "CAPPUCC1NO", "Nas1"
    .replace(/(?<=[a-z]{2})[015](?=[a-z]{2})|(?<=\b[a-z])0(?=[a-z]{3})|(?<=\b[a-z]{3,})1\b/gi, (d) => (/[a-z]/.test(text) ? { 0: "o", 1: "i", 5: "s" } : { 0: "O", 1: "I", 5: "S" })[d]!)
    .replace(/(?<=\d%)(?=[a-z])/gi, " ") // "45%Off - Egg n Cheese Combo"
    .replace(/^[\s.,:;*+\-–•·=|_'"`~×¦<>‹›«»]+|[\s.,:;*+\-–•·=|_'"`~×¦<>‹›«»]+$/g, ""); // "‹" and "›" are arrows in an app
  return /[a-z]/.test(s) ? s : s.toLowerCase().replace(/(^|[\s(&/-])([a-z])/g, (_, a, b) => a + b.toUpperCase());
}
export const letters = (s: string) => s.replace(/[^a-z]/gi, "").length;

// ---------- reading one line ----------

/** The text of a line, with two spaces between columns and one way of writing times: "2x22.000", "x2" and "2X" all get " × ". */
export const textOf = (row: Row) =>
  row.cells
    .map((c, i) => (!i && /^[TIl|!i\]]$/.test(c.text) && letters(row.cells[1]?.text ?? "") > 2 ? "1" : c.text)) // a 1 in front of a name
    .map((t) => t.replace(/^(\W*(?:rp\W*)?\d{1,3}) (\d{3}(?:[.,]\d{2,3})*\W*)$/i, "$1.$2")) // "12 000": a dot that wasn't seen
    .join("  ")
    .replace(/(?<=(?<![\d.,])\d{1,2})\s+[x×](?=\d{1,2}(?:\s|$))/gi, " ¦ ×") // "Level 3  x2" isn't 3 × 2
    .replace(/(?<=\d)\s*[x×*](\s*)(?=(?:@\s?)?(?:rp\W?\s?)?\d)/gi, (_, gap) => (gap.length > 1 ? " ×  " : " × "))
    .replace(/(?<![\w.,])[x×]\s?(?=\d{1,3}(?!\d))/gi, "× ")
    .replace(/(\d)\s?[x×](?=\s|$)/gi, "$1 ×")
    .replace(/^(\W*\d{1,2})\s?[xX×](?=[A-Z][a-z])/, "$1 × ") // "1xPaket"
    .replace(/(?<=[a-z]{2})(?<!\b(?:mi|ma|bo|si|fle|lu|re?mi|rela))x(?=\d{1,2}(?:\s|$))/g, " × ") // "Nasi Goreng Jawax2"
    .replace(/^(\W*\d{1,3})([a-z]{2,8}\.?)(?=\s?×\s)/i, "$1 $2") // "1pcs × 25,000"
    .replace(/(\d[.,]\d{3})(?=[-−–]?(?:rp|idr)\.?\s?\d)/gi, "$1  ") // "Rp32.000Rp27.000": a crossed-out price right against the real one
    .replace(/(?<=^|\s)x[lI|](?=\s|$)/g, "× 1") // "x1" read as "xl"
    .replace(/(?<=[a-z]{2})(?=\d{1,3}[.,]\d{3}(?!\d))/gi, "  ") // "Kelapa Muda18.000"
    .replace(/(?<=\d)\s(?=[.,]\d{3}(?!\d))/g, "") // "24 .000"
    .replace(/(?<=\d)([.,])\s?[.,]+(?=\d{3}(?!\d))/g, "$1") // "1,.473,000"
    .replace(/([.,]\d{2,3}[)\s.,-]*)\s(?:[A-Z*#]|IDR|Rp\.?)$/, "$1") // "24.000 T": how it's taxed
    .replace(/(?<=\d)\s*\(\s*\d+(?:[.,]\d+)?\s*(?:%|items?|menu|pcs|produk|barang|porsi)\s*\)$/i, ""); // "24.000 (3 items)"

const PORTIONS = "porsi|prs|ptn|portions?|org|orang|pax|paket";
const PIECES = "pcs?|pck|packs?|pak|pkt|ea|cups?|btl|botol|bottles?|gls|gelas|bks|bungkus|box|bh|buah|lbr|lembar|set|unit|strip|tablet|tab|kapsul|caps?|tube|sachet|sct|dus|renteng|rtg|lusin|lsn|kaleng|klg|cans?|kotak|ktk|ekor|ekr|potong|ptg|slices?|butir|btr|ikat|rolls?|rim|jam|hari|malam|nights?|hours?|mangkok|piring|tusuk|loyang|scoops?|pasang|karton|ctn|krat|galon|batang|btg|biji|bj|kali";
const WEIGHED = "kgs?|gr?|gram|ons|lt?r?|liter|ml";
const UNITS = `^[)\\]\\s.,:;=|/–-]*(?:(${PORTIONS})\\b\\.?|(${PIECES})\\b\\.?|(${WEIGHED})\\b\\.?)?[\\s/]*([×@])?`;
const BETWEEN = new RegExp(`${UNITS}[\\s@([:=|]*$`, "i"); // what can stand between two numbers of one line
const AFTER = new RegExp(`${UNITS}[\\s.)\\]]*$`, "i"); // and after the last one
const ONLY_UNIT = new RegExp(`^\\W*(\\d{1,3})\\s*(?:${PORTIONS}|${PIECES}|${WEIGHED})\\b\\.?\\s*×[^a-z]*$`, "i");
const LEAD = /^(?:[\W_]*?(×)\s)?[\W_]*(\d{1,3})(?:\s?(×)|([.)])(?!\d)|(?=\s)|(?=[A-Z][a-z]))\s*(?:(?:pcs?|porsi|prs|ptn|portions?|ea|bh|buah|lbr|lembar|rim|btl|bks|dus|pck|klg|ktk|sct|rtg|lsn|ekr|ptg)\b\.?\s+(?=\S))?(\S.*)$/i;

/** A number at the end of a line. by: right after a times sign. at: right after @. column: it stands apart. */
type Tail = Figure & { counted: boolean; weighed: boolean; times: boolean; by: boolean; at: boolean; column: boolean };
export type Piece = {
  full: string; // the name with everything in front of it
  name: string; // without the number in front
  lead: number | null; // that number: a quantity, the number of the line, or a menu code
  dotted: boolean; // "1." or "1)"
  trail: number | null; // a number the name ends with: could be a quantity too
  qty: number | null;
  unit: number | null; // price each
  amount: number | null;
  priced: number | null; // what quantity x price says the amount should be
  or: number[]; // another price on the same line: one of them is crossed out
  marked: boolean; // the quantity has a times sign
  firm: boolean; // surely an amount of money
  exact: boolean; // quantity, price and amount agree
};

function named(left: string): Pick<Piece, "full" | "name" | "lead" | "dotted" | "trail" | "marked" | "qty"> {
  // "1 DUS × 1:2,300": a quantity and a price that couldn't be read, no name
  const only = ONLY_UNIT.exec(left);
  if (only) return { full: "", name: "", lead: null, dotted: false, trail: null, marked: true, qty: Number(only[1]) };
  const full = left.replace(/[\s×@([:=|¦]+$/, "").trim();
  const m = LEAD.exec(full);
  const lead = m && letters(m[5]) > 1 ? Number(m[2]) : null;
  const name = lead === null ? full : m![5];
  const trail = /(?<!\b(?:isi|level|lvl|lv|no|paket|tipe|type|size)\.?)\s(\d{1,2})$/i.exec(name)?.[1];
  const marked = lead !== null && Boolean(m![1] || m![3]);
  return { full, name, lead, dotted: lead !== null && Boolean(m![4]), trail: trail ? Number(trail) : null, marked, qty: marked ? lead : null };
}

/** The quantity a number could stand for. */
function count(t: Tail): number | null {
  const n = !t.money ? Math.abs(t.value) : t.weight !== null && (t.times || t.weighed) ? t.weight : null;
  return n !== null && n < 1000 ? n : null;
}

/**
 * Splits a line into name, quantity, price each and amount. The order differs from bill to bill, so what multiplies to the
 * amount decides; only when nothing does, the position counts. all: bare numbers are money here ("38" for 38.000).
 * least: the smallest bare number that counts as an amount (null = none does).
 */
export function piece(text: string, all: boolean, least: number | null, apart: boolean): Piece {
  const tail: Tail[] = [];
  let end = text.length;
  for (const f of figures(text).reverse()) {
    const gap = (tail.length ? BETWEEN : AFTER).exec(text.slice(f.end, end));
    if (!gap || tail.length > 5) break; // no till prints more than that
    const before = text.slice(0, f.start);
    const column = /(?:^|\s\s)$/.test(before);
    // "Nasi Putih 4 porsi" is four of them. "Gyoza 5 pcs" is one, unless the 5 stands apart or is multiplied.
    const counted = Boolean(gap[1] || (gap[2] && (column || gap[4]))) || text[f.end - 1] === ")";
    tail.unshift({ ...f, counted, weighed: Boolean(gap[3]), times: Boolean(gap[4]), by: /×\s*$/.test(before), at: /@\s*$/.test(before), column });
    end = f.start;
  }
  const cut = (at: number, p: Partial<Piece>): Piece => {
    const n = named(text.slice(0, at));
    return { unit: null, amount: null, priced: null, or: [], firm: false, exact: false, ...n, ...p, marked: n.marked || Boolean(p.marked), qty: p.qty ?? n.qty };
  };
  const last = tail.at(-1);
  if (!last) return cut(text.length, {});

  // 1. Quantity x price (− discount) = amount, in whatever order.
  const rest = tail.slice(0, -1);
  let fit: { n: Tail; u: Tail; d: Tail | null; q: number } | null = null;
  for (const n of rest)
    for (const u of rest)
      for (const d of [null, ...rest]) {
        const q = count(n);
        if (!q || n === u || n === d || u === d) continue;
        const slack = Number.isInteger(q) ? 1 : 1 + Math.abs(u.value) * 0.0006; // weights are rounded
        if (Math.abs(q * Math.abs(u.value) - Math.abs(d?.value ?? 0) - Math.abs(last.value)) > slack) continue;
        if (!fit || (fit.d && !d) || (!fit.d === !d && q < fit.q)) fit = { n, u, d, q };
      }
  if (fit) {
    const whole = Number.isInteger(fit.q) && !fit.n.weighed;
    const from = Math.min(fit.n.start, fit.u.start, fit.d?.start ?? Infinity);
    // "Kerapu 8 ons 25.000 200.000" is one fish: the weight stays in its name.
    return cut(fit.n.weighed && Number.isInteger(fit.q) && letters(text.slice(0, from)) ? fit.u.start : from, { qty: whole ? fit.q : 1, unit: whole ? Math.abs(fit.u.value) : null, amount: last.value, priced: last.value, marked: fit.n.times || fit.n.by, firm: true, exact: true });
  }

  const front = named(text.slice(0, tail[0].start)).lead;
  const each = front && rest.find((u) => !u.money && Math.abs(u.value) >= 50 && Math.abs(front * Math.abs(u.value) - Math.abs(last.value)) <= 1);
  if (each) return cut(tail[0].start, { qty: front, unit: Math.abs(each.value), amount: last.value, priced: last.value, firm: true, exact: true });

  // 2. "2 × 35.000 70.800" or "28.000 × 2"
  const t = tail.findIndex((x, i) => x.times && tail[i + 1]);
  if (t >= 0) {
    const [x, y] = tail.slice(t, t + 2);
    const [n, u] = count(x) === null || (x.money && !y.money) ? [y, x] : [x, y];
    const q = count(n);
    if (q) {
      const [each, all] = [Math.abs(u.value), Math.round(q * Math.abs(u.value))];
      const p: Partial<Piece> = { qty: Number.isInteger(q) ? q : 1, marked: true, firm: u.money };
      // Without an amount after it, "2x      90.000" is two for 90.000, and "2 x 90.000" is 180.000. Usually.
      if (tail.length === t + 2) return cut(x.start, n === x && /\s\s$/.test(text.slice(0, y.start)) ? { ...p, amount: each, or: [all] } : { ...p, unit: each, priced: all, or: [each] });
      return cut(x.start, { ...p, unit: each, amount: last.value, priced: all });
    }
  }

  // 3. By position: [quantity] [price each] amount
  const small = !all && !last.money && !last.counted && !last.by && least !== null && (last.column || apart) && (!last.value || Math.abs(last.value) >= least);
  const isMoney = (x: Tail) => x.money || all || (small && x === last);
  const isCount = (x: Tail) => !x.money && !(small && x === last) && (x.by || x.counted || (x.column && !(all && x === last))) && Number.isInteger(x.value) && Math.abs(x.value) < 1000;
  let use = tail;
  while (use.length > 1 && !use[0].money && !isCount(use[0])) use = use.slice(1); // "Level 5  30.000": part of the name
  const n = use.findLast((x) => isCount(x) && Math.abs(x.value) < 100) ?? use.find(isCount);
  const prices = use.filter((x) => x !== n && isMoney(x));
  if (!n && !prices.length) return cut(text.length, {});
  const from = Math.min(n?.start ?? Infinity, prices[0]?.start ?? Infinity);
  const p: Partial<Piece> = { qty: n ? Math.abs(n.value) : null, marked: Boolean(n?.by), firm: prices.some((x) => x.money || all) };
  if (prices.length === 1) return cut(from, prices[0].at ? { ...p, unit: Math.abs(prices[0].value) } : { ...p, amount: prices[0].value });
  if (prices.length > 1) {
    const [u, a] = [prices[0].value, prices.at(-1)!.value];
    const lead = named(text.slice(0, from)).lead;
    const times = Math.round(a / u);
    const q = p.qty ?? (lead && lead * u === a ? lead : times >= 1 && times < 100 && times * u === a ? times : lead && alike(lead * u, a) ? lead : times >= 1 && times < 100 && alike(times * u, a) ? times : null);
    // "3 Es Teh  3.000  24.000": not eight of them, the price each was 8.000
    const printed = p.qty ?? lead;
    if (printed && printed * u !== a && a % u === 0 && !((a / printed) % 50) && alike(u, a / printed)) return cut(from, { ...p, qty: printed, unit: a / printed, amount: a, priced: a, exact: true });
    if (q && (q * u === a || alike(q * u, a) || a % u === 0)) return cut(from, { ...p, qty: q, unit: u, amount: a, priced: q * u, exact: q * u === a });
    return cut(from, { ...p, amount: Math.min(a, u), or: [Math.max(a, u)], priced: q ? q * Math.min(a, u) : null }); // the higher one is crossed out
  }
  return cut(from, p);
}
