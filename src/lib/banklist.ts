// Reads a screenshot of the list of transactions in a bank or e-wallet app. Every app lays it out differently, so this goes by
// what they have in common: the amounts stand right under each other, and what belongs to one transaction is closer together
// than it is to the next one. Plain rules, no AI, tested in banklist.test.ts.
import { findDate, letters, MONTHS, tidy, type Row, type Tint } from "./billline.ts";
import type { Box } from "./textlines.ts";

export type BankRow = {
  date: string | null; // YYYY-MM-DD
  time: string | null; // HH:MM
  amount: number; // negative = money out
  sure: boolean; // false: hard to read, or not clear whether it came in or went out
  name: string; // the shop or person
  text: string; // everything the bank says about it
  lines: number[]; // the lines of the picture it came from
};
export type BankList = {
  rows: BankRow[]; // newest first
  balance: number | null; // when the screen shows it above the list
  head: string; // the words above the list, to recognise the app
  likely: boolean; // it really is a list of transactions, and not a bill
};

/** A piece of text. x0 and x1: from where to where across the screen (0 = left, 1 = right). */
type Piece = { text: string; x0: number; x1: number; sure: number; tint?: Tint };
/** What's at the same height. y and h: how far down and how tall, in widths of the screen. */
type Line = { i: number; y: number; h: number; pieces: Piece[] };
type Money = { value: number; sign: -1 | 0 | 1; marked: boolean; plain: boolean; before: string };
/** An amount on the screen. others: what else is on its line. */
type Spot = Money & { line: Line; x0: number; x1: number; sure: number; tint?: Tint; others: Piece[] };

// ---------- amounts ----------

const PRICE = /(?:^|\s)([-−–+])?\s?((?:rp|idr)\b\.?|(?:rp|idr)(?=\d))?\s?([-−–+])?\s?(\d{1,3}(?:[.,]\s?\d{3})+|\d{1,7})([.,]\d{2})?\s?(db|cr|d|k)?$/i;

/** The amount at the end of a piece of text. marked: it's money for certain, with Rp, a sign, thousands, cents or DB/CR. plain: only digits. */
function amountAt(text: string): Money | null {
  const t = text.trim();
  const m = PRICE.exec(t);
  const value = m && Number(m[4].replace(/\D/g, ""));
  if (!m || !value) return null;
  const grouped = /[.,]/.test(m[4]);
  const mark = `${m[1] ?? ""}${m[3] ?? ""}`;
  const end = m[6] && (m[6].length > 1 || grouped) ? m[6][0].toLowerCase() : ""; // "38K" is a price
  const marked = grouped || Boolean((mark && value > 9) || m[2] || end || (m[5] && value > 59)); // "16.48" is a time, "−1" an icon
  const before = t.slice(0, m.index).trim();
  if (!marked && (before || m[5] || mark || value < 10)) return null; // "Laundry 88"
  return { value, sign: mark === "+" || end === "c" || end === "k" ? 1 : mark || end ? -1 : 0, marked, plain: !mark && !m[2] && !end, before };
}

function amountsOn(line: Line): Spot[] {
  const p = line.pieces;
  return p.flatMap((piece, k) => {
    if (!/\d/.test(piece.text)) return [];
    const from = k && /^[-−–+]?\s?(?:rp|idr)?\.?$/i.test(p[k - 1].text) ? k - 1 : k; // "Rp", a minus or DB can be a piece of its own
    const to = /^(?:db|cr|d|k)$/i.test(p[k + 1]?.text ?? "") ? k + 1 : k;
    const text = p.slice(from, to + 1).map((c) => c.text).join(" ");
    const a = amountAt(text);
    if (!a) return [];
    const [left, x1] = [p[from].x0, p[to].x1];
    const x0 = a.before ? left + ((x1 - left) * (a.before.length + 1)) / text.length : left;
    return [{ ...a, line, x0, x1, sure: piece.sure, tint: piece.tint, others: [...p.slice(0, from), ...(a.before ? [{ ...p[from], text: a.before, x1: x0 }] : []), ...p.slice(to + 1)] }];
  });
}

const BALANCE = /\b(?:saldo|balance|sisa)\b/i;
const ACCOUNT = /\b(?:saldo|balance|sisa|cash|tabungan|rekening|account|savings)\b/i;
const TOTAL = /\b(?:total|pengeluaran|pemasukan|expenses?|income|spending|spent|limit|poin|points?|mutasi|awal|akhir)\b|^\W*(?:uang |dana )?(?:masuk|keluar)\W*$/i;
const textOf = (pieces: Piece[]) => pieces.map((p) => p.text).join("  ").trim();
/** What the line says about an amount. */
const labelOf = (s: Spot) => s.before || (s.others.filter((p) => p.x1 <= s.x0 + 0.01 && letters(p.text) > 2).at(-1)?.text ?? "");
const isBalance = (s: Spot) => !s.sign && BALANCE.test(labelOf(s)) && !/\b(?:isi|top ?up)\b/i.test(labelOf(s)) && letters(labelOf(s).replace(BALANCE, "")) < 12;

const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;

/** The amounts of the transactions: the longest column of amounts, without the balances, and without the totals of a day or month. */
function column(all: Spot[], today: string): Spot[] {
  const real = (list: Spot[]) => {
    const bare = list.filter((s) => s.marked && s.plain).length > list.length / 3; // "468" is only an amount where the others are "68.500"
    const rest = list.filter((s) => !isBalance(s) && (s.marked || bare));
    for (const extra of [(s: Spot) => !s.sign && TOTAL.test(labelOf(s)), (s: Spot) => isHeading(textOf(s.others), today)]) {
      const kept = rest.filter((s) => !extra(s));
      if (kept.length >= rest.length / 2) rest.splice(0, rest.length, ...kept); // not when it's what every one of them says
    }
    return rest;
  };
  let best: Spot[] = [];
  let most = 0;
  for (const side of ["x1", "x0"] as const)
    for (const s of all.filter((s) => s.marked)) {
      const list = real(all.filter((o) => Math.abs(o[side] - s[side]) < 0.025 && (side === "x1" || !o.before)));
      const score = list.length + 0.2 * list.filter((o) => o.sign).length + (side === "x1" ? 0.5 : 0);
      if (score > most) [best, most] = [list, score];
    }
  // A second amount right under one with a sign is the balance after it.
  if (best.filter((s) => s.sign).length > 1) best = best.filter((s, k) => !(k && !s.sign && best[k - 1].sign && s.line.y - best[k - 1].line.y < 2.2 * best[k - 1].line.h && letters(undated(textOf(s.others))) < 2));
  return best;
}

/**
 * A statement with the balance in a column of its own: the last amount on each line is the balance after it. Money out and in
 * often only differ by the column they're in, but the balance going down or up tells which is which.
 */
function table(all: Spot[]): Spot[] | null {
  const lines = [...new Set(all.map((s) => s.line))].map((l) => all.filter((s) => s.line === l));
  const pairs = lines.flatMap((l) => (l.length > 1 && !l.at(-2)!.before && !isBalance(l.at(-1)!) ? [{ s: l.at(-2)!, after: l.at(-1)! }] : []));
  if (pairs.length < 2 || pairs.length < 0.6 * lines.length) return null;
  const steps = (older: number) => pairs.map(({ s, after }, k) => ([1, -1] as const).find((d) => pairs[k + older] && Math.abs(pairs[k + older].after.value + d * s.value - after.value) < 1) ?? 0);
  const fits = (list: number[]) => list.filter(Boolean).length;
  const [down, up] = [steps(-1), steps(1)]; // the oldest first, or the newest first
  const known = fits(down) >= fits(up) ? down : up;
  if (fits(known) < 0.6 * (pairs.length - 1)) return null; // a price and an amount, like on a bill
  // The oldest one has nothing before it: go by what it says, or by the column.
  const near = (s: Spot) => pairs.map((p, k) => ({ d: Math.abs(p.s.x1 - s.x1), sign: known[k] })).filter((p) => p.sign).sort((a, b) => a.d - b.d)[0]?.sign ?? 0;
  return pairs
    .filter(({ s }, k) => s.marked || known[k])
    .map(({ s, after }) => ({ ...s, sign: (s.sign || known[pairs.findIndex((p) => p.s === s)] || inOrOut(textOf(s.others)) || near(s)) as Spot["sign"], others: s.others.filter((p) => p.x0 < after.x0 - 0.01) }));
}

// ---------- days and times ----------

const WEEKDAY = /\b(?:senin|selasa|rabu|kamis|jum'?at|sabtu|minggu|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\b[\s,.]*/gi;
const TIME = /(?<![\d.,:/])([01]?\d|2[0-3])(?::([0-5]\d)(?::[0-5]\d)?(?!\d)(?:\s?(?:wib|wita|wit|am|pm)\b)?|\.([0-5]\d)(?:\.[0-5]\d)?\s?(?:wib|wita|wit|am|pm)\b)/i;
const DOTTED = /(?:^|[,·•|–-]\s?|\bini\s|\bkemarin\s|\btoday\s|\byesterday\s|\b20\d\d\s|\b[a-z]{3}\s)([01]\d|2[0-3])\.([0-5]\d)$/i; // "Kemarin, 16.48"
const DAY = /(?<![\d/.-])(\d{1,2})(?:\s?[/-]\s?(\d{1,2})(?![\d/-])|[\s-]+([a-z]{3})[a-z]*)(?!\s*\d{4})/i;
const CODED = /\b([0-3]\d)([01]\d)\/(?=ft|ws)/i; // "2412/FTSCY/WS95031"
const MONTH = /^\W*([a-z]{3})[a-z]*\W*20\d{2}\W*$/i;

function timeIn(texts: string[]): string | null {
  for (const said of texts) {
    const text = said.trim().replace(/\bO(?=\d[.:]\d\d\b)/g, "0");
    const m = TIME.exec(text) ?? DOTTED.exec(text);
    if (m) return `${m[1].padStart(2, "0")}:${m[2] ?? m[3]}`;
  }
  return null;
}

/** The day a text is about, also "Hari ini", "Kemarin", and "24 Des" or "24/12" without a year: the last time that day came around. */
function dayIn(text: string, today: string): string | null {
  const back = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
  if (/\b(?:hari ini|today)\b/i.test(text)) return today;
  if (/\b(?:kemarin|yesterday)\b/i.test(text)) return back(1);
  const full = findDate([text], today);
  if (full) return full;
  const m = DAY.exec(text) ?? CODED.exec(text);
  const month = m && (m[2] ? Number(m[2]) : MONTHS[m[3].toLowerCase()]);
  if (!m || !month || month > 12 || !Number(m[1]) || Number(m[1]) > 31) return null;
  const at = (y: number) => new Date(Date.UTC(y, month - 1, Number(m[1])));
  const y = Number(today.slice(0, 4));
  const d = at(y).toISOString().slice(0, 10) <= today ? at(y) : at(y - 1);
  return d.getUTCMonth() === month - 1 ? d.toISOString().slice(0, 10) : null;
}
const DATED = /(?<!\d)\d{1,2}\s?[-/.]\s?\d{1,2}\s?[-/.]\s?(?:20\d{2}|\d{2})(?!\d)|(?<![\d/.-])\d{1,2}[\s.-]*(?:jan|feb|mar|apr|may|mei|jun|jul|aug|agu|ags|agt|sep|oct|okt|nov|dec|des)[a-z]*(?:[\s.,'-]*20\d{2})?|(?<![\d/])\d{1,2}\/\d{1,2}(?![\d/])|\b(?:jan|feb|mar|apr|may|mei|jun|jul|aug|agu|ags|agt|sep|oct|okt|nov|dec|des)[a-z]*\s20\d{2}(?!\d)/gi;
/** Without the day and time. */
const undated = (text: string) =>
  text
    .replace(WEEKDAY, " ")
    .replace(/\b(?:hari ini|today|kemarin|yesterday)\b/gi, " ")
    .replace(DATED, " ")
    .replace(new RegExp(TIME, "gi"), " ")
    .replace(DOTTED, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,.·•|:;-]+|[\s,.·•|:;-]+$/g, "");

const PERIOD = /\b\d{1,2}(?:[\s/][a-z\d/]+(?:\s20\d\d)?)?\s?(?:[-–]|sampai|s\/d|to)\s?\d{1,2}[\s/][a-z\d]{2,}/i; // "1 - 26 Des 2026"
const TITLE = /^\W*(?:riwayat|mutasi|aktivitas|activity|history|transaction history|transaksi terakhir|recent transactions)\b/i;
/** A line that only names a day or a month. */
const isHeading = (text: string, today: string) => MONTH.test(text) || (dayIn(text, today) !== null && !timeIn([text]) && !/[a-z\d]/i.test(undated(text)) && !PERIOD.test(text));

// ---------- names ----------

const FAILED = /\b(?:gagal|failed|dibatalkan|batal|cancell?ed|ditolak|rejected|declined|expired|kedaluwarsa|kadaluarsa)\b/i;
const STATUS = /\b(?:berhasil|sukses|success(?:ful)?|selesai|completed?|paid|lunas|pending|pend|diproses|processing)\b/gi;
const CAME = /\b(?:masuk|terima|diterima|menerima|received?|incoming|dari|from|refund|pengembalian|cashback|bunga|interest|gaji|salary|payroll|setor(?:an)?|deposit|cr)\b/i;
const WENT = /\b(?:keluar|bayar|pembayaran|payment|purchase|beli|pembelian|kirim|ke|to|tarik(?:an)?|penarikan|withdrawal?|biaya|fee|admin|pajak|tax|top ?up|isi|outgoing|debit|db)\b/i;
const CLEARLY = /^\W*(?:(?:uang|dana|money|transfer|transaksi)\s)?(?:(masuk|in|incoming|kredit|credit)|(keluar|out|outgoing|debit|debet))\W*$/i; // a line that says only this
/** 1: the words say money came in. −1: it went out. 0: no idea. */
function inOrOut(text: string): -1 | 0 | 1 {
  const [came, went] = [CAME.test(text), WENT.test(text)];
  return came === went ? 0 : came ? 1 : -1;
}

// What a bank writes in front of a name: "Pembayaran QRIS", "Transfer ke", "TRSF E-BANKING DB 2512/FTFVA/WS95031 25000.00".
const CODES = /\bqrc?\s?[\dO]{2,3}(?!\d)|\b[em]-?banking\s?(?:db|cr)?\b|\b\d{4}\/(?:ft|ws)\w*?(?:\/ws[\dO]{5}(?:\d+\.\d\d)?|(?=\s|$))|\b\d{3,}\/(?=[a-z])|\b[\dO]{3,}\.[\dO]{2}(?!\d)|\S*\*{2,}\S*|(?<![.\d])\b[a-z]*\d{5,}\w*\b|(?<![.\d])\b0\d{2,}\b/gi;
const LEAD = /^(?:pembayaran|bayar|payment|purchase|pembelian|beli|transaksi|transaction|trx|debit|kredit|credit|trsf|transfer|trf|kirim|terima|diterima|menerima|received?|incoming|outgoing|masuk|keluar|qris?|qr|bi[- ]?fast|online|antar ?bank|ke|kpd|dari|dr|to|from|via|byr|kr|otomatis|tanggal|tgl|briva|uang|saldo|dana (?=masuk|keluar)|merchant|db|cr|kartu|rekening|\d{3}|[\s\W]+)(?=$|[\s\W])\s*/i;
const BANK = "(?:bca|kbb|mandiri|bri|bni|btn|bsi|cimb(?: niaga)?|jago|seabank|permata|danamon|ocbc|maybank|panin|mega|blu|saqu|(?:sahabat )?sampoerna|neo|allo|superbank|line)";
const ONLY_BANK = new RegExp(`^(?:bank)?\\s?${BANK}?$`, "i");
const FROM_BANK = new RegExp(`^(?:bank\\s)?${BANK}\\s*[-–·•|:]\\s*(?=\\S)`, "i"); // "BCA - RINA KUSUMA"
const VIA_BANK = new RegExp(`^(?:bank\\s)?${BANK}\\s+(?=\\S)|(?<=\\S)\\s+${BANK}$`, "gi"); // "BCA RINA KUSUMA", "RINA KUSUMA BCA": in a transfer
const MOVED = /\b(?:transfer|trsf|trf|kirim|bi[- ]?fast)\b/i;
/** Only says what kind of transaction it was. */
const KIND = /^(?:(?:top ?up|isi|saldo|pengembalian(?: dana)?|refund|e-?wallet)(?=$|[\s\W])[\s\W]*)+$/i;
const GROUP = /^[a-z -]+(?:&|\bdan\b|\band\b)[a-z -]+$/i; // "Pulsa & Paket Data"
const FEE = /^(?:fee|biaya|admin|charge)$/i;
const NUMBERS = /^[\d\s*xX•+().-]+$/;

function strip(text: string): string {
  let s = text.replace(CODES, " ").replace(/\s+/g, " ").trim();
  for (let next = s.replace(LEAD, "").replace(FROM_BANK, ""); next !== s; next = s.replace(LEAD, "").replace(FROM_BANK, "")) s = next;
  // "RINA KUSUMA - BCA" and "Rina Kusuma (BCA)" are about Rina
  s = s.replace(/\s+[-–·•|]\s+(\S+(?: \S+)?)$|\s*\((\S+)\)$/, (all, b1, b2) => (ONLY_BANK.test(b1 ?? b2) ? "" : all));
  return s.split(/\s[·•|]\s/)[0].replace(/\s(?:ke|dr|dari)(?:\s\d{3})?$/i, "").trim();
}

/** The shop or person in what the bank says about it. */
function nameIn(said: string[]): string {
  const lines = said.map((t) => undated(t).replace(STATUS, " ").replace(/\s+/g, " ").trim()).filter((t) => letters(t) > 1 && !NUMBERS.test(t));
  const moved = MOVED.test(lines.join(" "));
  const own = lines.map((t) => {
    const s = strip(t);
    return FEE.test(s) ? t : moved ? s.replace(VIA_BANK, "").trim() : s;
  });
  const first = own.findIndex((t) => letters(t) > 1 && !ONLY_BANK.test(t));
  if (first < 0) return tidy(lines.slice(0, 2).join(" "));
  const next = own.slice(first + 1).find((t) => letters(t) > 1);
  if (next && GROUP.test(own[first]) && !ONLY_BANK.test(next)) return tidy(next); // "Pulsa & Tagihan", and under it "Pulsa Telkomsel 50.000"
  return tidy(next && KIND.test(own[first]) ? `${own[first]} ${next}` : own[first]); // "Top Up", and under it "Bank Mandiri"
}

// ---------- the list ----------

/** The lines where they are on the screen, straight. */
function straight(rows: Row[], areas: Box[]): Line[] {
  const left = Math.min(...areas.map((a) => a.cx - a.w / 2));
  const wide = Math.max(...areas.map((a) => a.cx + a.w / 2), left + 1) - left;
  return rows.map(({ cells }, i) => {
    const { cx, cy, w, h } = areas[i];
    const [from, to] = [cells[0].x0, cells.at(-1)!.x1];
    const at = (x: number) => (cx - w / 2 - left + ((x - from) / (to - from || 1)) * w) / wide;
    return { i, y: cy / wide, h: h / wide, pieces: cells.map((c) => ({ ...c, text: c.text.replace(/(20\d{2})(\d{2}[:.]\d{2})/g, "$1 $2").trim(), x0: at(c.x0), x1: at(c.x1) })) }; // "24-12-202620:41"
  });
}

/** areas: where each line is in the picture (textlines.ts). */
export function parseBankList(rows: Row[], areas: Box[], today: string): BankList {
  const list: BankList = { rows: [], balance: null, head: "", likely: false };
  if (!rows.length) return list;
  const lines = straight(rows, areas);

  // 1. Which amounts are transactions? Half of one at the top or bottom edge of the screen can't be trusted.
  const all = lines.flatMap(amountsOn);
  const statement = table(all);
  let spots = statement ?? column(all, today);
  const tall = median(spots.map((s) => s.line.h));
  spots = spots.filter((s, k) => (k > 0 && k < spots.length - 1) || s.line.h > 0.75 * tall);
  if (!spots.length) return list;
  const spotOn = new Map(spots.map((s) => [s.line.i, s]));
  const onRight = median(spots.map((s) => s.x1)) > 0.6;

  // 2. What else is there? Names start right under each other. What's left of them is an icon that was read as text.
  const isDay = (t: string) => dayIn(t, today) !== null;
  const starts = lines.slice(Math.max(0, spots[0].line.i - 3), spots.at(-1)!.line.i + 4).flatMap((l) => spotOn.get(l.i)?.others ?? l.pieces).filter((p) => p.x0 < 0.5 && letters(p.text) > 2 && !isHeading(p.text, today)).map((p) => p.x0);
  const left = [...starts].map((x) => [x, starts.filter((o) => Math.abs(o - x) < 0.015).length]).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  const icon = (p: Piece, before?: Piece) => !/[a-z\d]/i.test(p.text) || (p.text.length < 4 && p.x1 < left + 0.015 && !isDay(p.text)) || (p.text.length === 1 && !(before && p.x0 - before.x1 < 0.04));
  const said = lines.map((l) => (spotOn.get(l.i)?.others ?? l.pieces).filter((p, k, a) => !icon(p, a[k - 1])));
  const used = lines.filter((l) => said[l.i].length || spotOn.has(l.i)); // the others only have an icon
  const at = new Map(used.map((l, k) => [l.i, k]));

  // 3. Lines that only name a day or a month are headings, unless they belong to what's right above them.
  const space = (a: Line | undefined, b: Line | undefined) => (a && b ? b.y - a.y - (a.h + b.h) / 2 : Infinity);
  const dayLines = used.filter((l) => !spotOn.has(l.i) && isHeading(textOf(said[l.i].filter((p) => !amountAt(p.text)).map((p) => ({ ...p, text: amountAt(p.text)?.before ?? p.text }))), today));
  const around = dayLines.map((l) => [space(used[at.get(l.i)! - 1], l), space(l, used[at.get(l.i)! + 1])]);
  const everyOne = dayLines.length >= 0.7 * spots.length && dayLines[0]?.i > spots[0].line.i && median(around.map(([up, down]) => up - down)) <= 0.002;
  const heading = new Set(dayLines.filter((_, k) => !everyOne && !(around[k][0] < 0.7 * around[k][1])).map((l) => l.i));

  // 4. Which lines belong to which amount? Between two of them, the widest space (or a heading) is the border.
  const blocks = spots.map((s) => ({ s, up: [] as Line[], down: [] as Line[] }));
  const inside: number[] = [], between: number[] = [];
  blocks.forEach(({ s }, k) => {
    const next = blocks[k + 1];
    if (!next) return;
    const chain = used.slice(at.get(s.line.i)!, at.get(next.s.line.i)! + 1);
    const spaces = chain.slice(1).map((l, j) => space(chain[j], l));
    const border = chain.findIndex((l) => heading.has(l.i));
    const cut = border > 0 ? border : spaces.indexOf(Math.max(...spaces)) + 1;
    blocks[k].down = chain.slice(1, cut);
    next.up = chain.slice(cut, -1).filter((l) => !heading.has(l.i));
    between.push(spaces[cut - 1]);
    inside.push(...spaces.filter((_, j) => j !== cut - 1 && !heading.has(chain[j].i)));
  });
  // Something further away than that, like an advertisement, belongs to none of them.
  const usual = inside.length ? [...inside].sort((a, b) => a - b)[Math.floor(0.8 * (inside.length - 1))] : null;
  const apart = between.length ? median(between) : null;
  const near = usual === null ? (apart === null ? 0.9 * tall : apart / 2) : apart === null || apart <= usual ? 1.3 * usual + 0.1 * tall : (usual + apart) / 2;
  const isBar = (l: Line) => !spotOn.has(l.i) && (PERIOD.test(textOf(said[l.i])) || TITLE.test(textOf(said[l.i])) || (said[l.i].length > 2 && !said[l.i].some((p) => /\d/.test(p.text)))); // tabs, buttons, the period
  const most = (side: "up" | "down") => (blocks.length > 1 ? Math.max(...(side === "up" ? blocks.slice(1) : blocks.slice(0, -1)).map((b) => b[side].length)) : 2);
  const [upTo, downTo] = [most("up"), most("down")];
  blocks.forEach((b, k) => {
    const from = at.get(b.s.line.i)!;
    const reach = (step: 1 | -1, limit: number) => {
      const got: Line[] = [];
      for (let j = from + step; used[j] && got.length < limit && !isBar(used[j]) && !heading.has(used[j].i) && !spotOn.has(used[j].i) && (step > 0 ? space(used[j - 1], used[j]) : space(used[j], used[j + 1])) < near; j += step) got.push(used[j]);
      return step > 0 ? got : got.reverse();
    };
    b.up = reach(-1, k ? b.up.length : upTo + 1); // one more, for a long name
    b.down = reach(1, k < blocks.length - 1 ? b.down.length : downTo + 1);
  });

  // 5. What each of them says. Next to the names, on the right, are notes: "Berhasil", "GoPay", "+28 Points".
  const isNote = (p: Piece, l: Line) => p.x0 > 0.5 && !(onRight && spotOn.has(l.i));
  const widest = Math.max(...blocks.flatMap((b) => [...b.up, ...(statement ? [b.s.line] : []), ...b.down].flatMap((l) => said[l.i].filter((p) => !isNote(p, l)).map((p) => p.x1))), 0);
  const signs = new Set(spots.map((s) => s.sign)), tints = new Set(spots.map((s) => s.tint));
  const byTint = (s: Spot) => (tints.size < 2 ? 0 : s.tint === "green" ? 1 : s.tint === "red" ? -1 : tints.has("green") ? -1 : 1);
  const facts = blocks.map((b) => {
    const mine = [...b.up, b.s.line, ...b.down];
    const texts = mine.flatMap((l) => said[l.i].map((p) => p.text));
    // A long name runs on to the next line when there was no room for its next word.
    const beside = Math.min(b.s.x0, ...mine.flatMap((l) => l.pieces.filter((p) => p.x0 > 0.5 && Math.abs(p.x1 - b.s.x1) < 0.03).map((p) => p.x0))) - 0.035;
    const names: { text: string; x0: number; x1: number; l: Line }[] = [];
    for (const l of mine) {
      const p = said[l.i].filter((p) => !isNote(p, l) && !isHeading(p.text, today));
      if (!p.length) continue;
      const now = { text: textOf(p).replace(/\s+/g, " "), x0: p[0].x0, x1: p.at(-1)!.x1, l };
      const last = names.at(-1);
      const word = ((now.x1 - now.x0) * now.text.split(" ")[0].length) / now.text.length;
      const room = statement ? widest - 0.03 : onRight && last && Math.abs(last.l.y - b.s.line.y) < last.l.h ? beside : Math.max(widest, onRight ? beside : 0);
      const kind = last && strip(last.text);
      const runsOn = last && kind && !KIND.test(kind) && !GROUP.test(kind) && (statement || Math.abs(now.x0 - last.x0) < 0.015) && Math.min(now.l.h, last.l.h) > 0.75 * Math.max(now.l.h, last.l.h) && last.x1 + 0.25 * last.l.h + word > room && !timeIn([now.text]) && !isDay(now.text);
      if (runsOn) Object.assign(last, { text: `${last.text} ${now.text}`, x1: now.x1, l });
      else names.push(now);
    }
    // In a narrow table the last digit of the year is sometimes read twice: "2026 | 6 Pembayaran".
    return { texts, names: names.map((n) => (statement ? undated(n.text).replace(/^\d\s+(?=[a-z]{3})/i, "") : n.text)), lines: mine.map((l) => l.i), said: texts.map((t) => dayIn(t, today)).find(Boolean) ?? null, time: timeIn(texts) };
  });

  const days = lines.filter((l) => heading.has(l.i)).map((l) => ({ i: l.i, day: dayIn(textOf(said[l.i]), today) }));
  const dated = facts.filter((f) => f.said).length >= 0.6 * facts.length;
  // The newest are on top, so what's above "yesterday" is today's.
  let day: string | null = days[0]?.day && Date.parse(today) - Date.parse(days[0].day) === 86_400_000 ? today : null;
  let own = 0; // how many have a sign, a day or a time of their own
  blocks.forEach(({ s }, k) => {
    const f = facts[k];
    while (days.length && days[0].i < s.line.i) day = days.shift()!.day;
    const text = f.texts.join("  ");
    if (FAILED.test(text)) return; // no money moved
    if (!dated) day = f.said ?? day;
    if (s.sign || f.said || f.time || byTint(s)) own++;
    const clearly = f.texts.map((t) => CLEARLY.exec(t)).find(Boolean);
    const words = inOrOut(text);
    const known = s.sign || (clearly ? (clearly[1] ? 1 : -1) : 0) || byTint(s) || (signs.has(1) && !signs.has(-1) ? -1 : 0);
    list.rows.push({
      date: f.said ?? (dated ? null : day),
      time: f.time,
      amount: (known || words || (signs.has(-1) && !signs.has(1) ? 1 : -1)) * s.value,
      sure: Boolean(known || words) && s.sure >= 0.8,
      name: nameIn(f.names),
      text: text.replace(/\s+/g, " ").trim(),
      lines: f.lines,
    });
  });
  const order = list.rows.flatMap((r) => r.date ?? []);
  if (order.length > 1 && order[0] < order.at(-1)!) list.rows.reverse();
  else if (order[0] === today) for (const r of list.rows) if (!r.date) r.date = today; else break; // cut off, but above one from today

  // 6. Above the list: the balance, and words to recognise the app by.
  const top = Math.min(...facts[0].lines);
  const after = all.filter((s) => s.line.i >= top && isBalance(s)).map((s) => s.x1);
  for (const s of all) {
    if (s.line.i >= top || s.sign || spotOn.has(s.line.i) || isHeading(textOf(s.others), today) || after.some((x) => Math.abs(x - s.x1) < 0.03)) continue;
    const above = lines.slice(Math.max(0, s.line.i - 3), s.line.i).flatMap((l) => l.pieces.filter((p) => p.x0 < s.x1 && p.x1 > s.x0 && s.line.y - l.y < 0.2)).at(-1)?.text ?? "";
    const label = labelOf(s) || above;
    if (ACCOUNT.test(label) && !TOTAL.test(label)) list.balance ??= s.value;
  }
  list.head = lines.slice(0, top).map((l) => textOf(l.pieces)).join(" ").replace(/\s+/g, " ").trim();
  // A bill has its day and time once, and prices without a sign.
  const n = list.rows.length;
  list.likely = n > 1 ? own >= 0.75 * n || heading.size > 1 : n === 1 && own === 1 && /\b(?:riwayat|mutasi|history|statement)\b/i.test(list.head);
  return list;
}
