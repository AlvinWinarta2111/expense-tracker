// What a bank email or a phone notification says, read into something the app can offer you to add.
// Nothing here writes anything: every result waits in the inbox for you to tap Add or cross it out.
import { createHash } from "node:crypto";

export type Kind = "transfer" | "expense" | "income" | "unknown";
export type EmailIn = { source: "email"; id: string; from: string; subject: string; date: string; text: string };
export type PhoneIn = { source: "phone"; app: string; title: string; text: string; date?: string };
export type Incoming = EmailIn | PhoneIn;
export type Parsed = {
  source: "email" | "phone";
  ref: string; // the same message is only kept once
  occurred_at: string; // ISO, Jakarta time
  app: string;
  text: string; // what it said, short, with only the last digits of account numbers
  kind: Kind;
  amount: number | null; // null when it wasn't in rupiah
  fee: number;
  from_hint: string | null; // "CIMB ••••4321", "Seabank": the app remembers which of your accounts that is
  to_hint: string | null;
  item: string;
  note: string;
};
export type Skipped = { skip: string };
export const skipped = (r: Parsed | Skipped): r is Skipped => "skip" in r;

// ---------- reading the email's table ----------

const LABELS = new Set(
  [
    "date/time", "transaction id", "transaction type", "amount", "source of fund", "source of fund account", "destination account", "reference number",
    "e-wallet name", "top up type", "top up amount", "mobile number", "fee", "total payment", "merchant name", "purchase type", "beneficiary name",
    "beneficiary account no", "beneficiary bank name", "account name", "message", "transfer amount", "transferred amount", "status", "poin xtra used",
    "tanggal transaksi", "nama penerima", "no rekening penerima", "nominal", "nama pengirim", "bank pengirim",
    "no. kartu debit", "nominal transaksi", "tanggal/waktu transaksi", "lokasi transaksi",
  ],
);
const norm = (c: string) => c.replace(/:$/, "").trim().toLowerCase();

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", bull: "•", middot: "·", ndash: "–", mdash: "—", copy: "©" };
const entity = (m: string, e: string) => {
  if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m;
  const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
};

/**
 * An HTML email as lines of text, one per table row or paragraph, cells ending in " | ". The line breaks in the
 * HTML source mean nothing (CIMB puts each cell on its own source line), so only the tags decide where a line ends.
 */
function htmlText(html: string): string {
  return html
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/\s+/g, " ")
    .replace(/<\/t[dh]\s*>/gi, " | ")
    .replace(/<br\s*\/?>|<\/(?:tr|p|div|h[1-6]|li|table)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, entity);
}

/** The email's text as rows of cells: "| Amount | IDR 62,000.00 |" → ["Amount", "IDR 62,000.00"]. HTML emails too. */
export function cells(text: string): string[][] {
  const plain = /<(?:td|tr|table|div|p|br)\b/i.test(text) ? htmlText(text) : text;
  return plain
    .split("\n")
    .map((line) => line.split("|").map((c) => c.replace(/\*/g, "").replace(/\s+/g, " ").trim()).filter((c) => c && c !== ":"))
    .filter((r) => r.length);
}

/** A value by its label, whichever way the bank laid it out: "Label | value", "Label:" with the value on the next line, or a row of labels over a row of values. */
export function field(rows: string[][], ...names: string[]): string | null {
  const wanted = names.map((n) => n.toLowerCase());
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const at = r.findIndex((c) => wanted.includes(norm(c)));
    if (at < 0) continue;
    const next = rows[i + 1];
    if (r.length === 1) return next?.[0] ?? null;
    if (r.every((c) => LABELS.has(norm(c)))) return next && next.length === r.length ? next[at] : null;
    if (at === 0) return r[1];
  }
  return null;
}

// ---------- small readers ----------

/** "IDR 62,000.00", "150.000.00", "Rp. 1.335.000,00" → 62000, 150000, 1335000. Null when it isn't rupiah ("22.20 USD"). */
export function rupiah(s: string | null | undefined): number | null {
  if (!s) return null;
  if (/\b(?:usd|sgd|myr|eur|jpy|aud|gbp|thb|cny|hkd|krw|twd)\b/i.test(s)) return null;
  const m = /\d[\d.,]*/.exec(s);
  if (!m) return null;
  const n = Number(m[0].replace(/[.,]$/, "").replace(/[.,](\d{2})$/, "").replace(/[.,]/g, ""));
  return Number.isFinite(n) ? n : null;
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, agu: 8, agt: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, des: 12 };
const two = (n: number) => String(n).padStart(2, "0");

/** The time CIMB printed, in Jakarta time: "01Jan27 17:12", "01 January 2027 17:10:53", "2027-01-01 17:10:53", "30/12/2026". */
export function wib(s: string | null | undefined): string | null {
  if (!s) return null;
  let y = 0, mo = 0, d = 0;
  const time = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s);
  let m: RegExpExecArray | null;
  if ((m = /(\d{4})-(\d{2})-(\d{2})/.exec(s))) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s))) [y, mo, d] = [+m[3], +m[2], +m[1]];
  else if ((m = /(\d{1,2})\s?([a-z]{3})[a-z]*\s?(\d{4}|\d{2})\b/i.exec(s))) [y, mo, d] = [m[3].length === 2 ? 2000 + +m[3] : +m[3], MONTHS[m[2].toLowerCase()] ?? 0, +m[1]];
  if (!y || !mo || !d || mo > 12 || d > 31) return null;
  const [h, mi, se] = time ? [+time[1], +time[2], +(time[3] ?? 0)] : [12, 0, 0];
  return `${y}-${two(mo)}-${two(d)}T${two(h)}:${two(mi)}:${two(se)}+07:00`;
}

/** The last digits the bank shows: "••••8765 - IDR" → "8765", "6281234564321" → "4321", a card "512345XXXXXXXX21" → "21". */
export function tail(s: string | null | undefined, n = 4): string | null {
  const runs = (s ?? "").match(/\d+/g);
  return runs ? runs[runs.length - 1].slice(-n) : null;
}

/** "BUDI SANTOSO" → "Budi Santoso"; "KFC" stays. */
export function nameCase(s: string): string {
  return s
    .trim()
    .split(/\s+/)
    .map((w) => (w.length > 3 && w === w.toUpperCase() ? w.charAt(0) + w.slice(1).toLowerCase() : w))
    .join(" ");
}

/** "PT. BANK SEABANK INDONESIA" → "Seabank". */
export function bankName(s: string): string {
  const w = s.replace(/[.,]/g, " ").split(/\s+/).filter((x) => x && !/^(?:pt|bank|indonesia|tbk|persero)$/i.test(x));
  return nameCase(w.join(" ").toUpperCase()) || nameCase(s);
}

const WALLETS: Record<string, string> = { gopay: "GoPay", ovo: "OVO", dana: "DANA", shopeepay: "ShopeePay", linkaja: "LinkAja", astrapay: "AstraPay", isaku: "i.saku" };
const wallet = (s: string) => WALLETS[s.toLowerCase().replace(/[^a-z]/g, "")] ?? s.trim();

/** "BUxx SAxxxxx" is how CIMB hides "BUDI SANTOSO": same words, same lengths, same first letters. */
export function sameMasked(name: string, masked: string): boolean {
  const a = name.trim().toUpperCase().split(/\s+/), b = masked.trim().toUpperCase().split(/\s+/);
  return a.length === b.length && a.every((w, i) => {
    const shown = b[i].replace(/X+$/, "");
    return w.length === b[i].length && shown.length > 0 && w.startsWith(shown);
  });
}

const rp = (n: number | null) => (n === null ? "?" : `Rp ${n.toLocaleString("id-ID")}`);

// ---------- CIMB Niaga (OCTO) emails ----------

const CIMB = /@(?:[\w-]+\.)*cimbniaga\.co\.id$/i;

function holderOf(rows: string[][]): string | null {
  for (const r of rows.slice(0, 6)) {
    const t = r.join(" ");
    const m = /^(?:hello|halo),?\s+(?:thank you for using octo app\s+)?([A-Z][A-Z .']{2,})[,!]?$/i.exec(t) ?? /^([A-Z][A-Z .']{2,})$/.exec(t);
    if (m && m[1] === m[1].toUpperCase()) return m[1].trim();
  }
  return null;
}

function fromCimb(m: EmailIn): Parsed | Skipped {
  const rows = cells(m.text);
  const f = (...n: string[]) => field(rows, ...n);
  const body = rows.map((r) => r.join(" ")).join("\n");
  const status = f("Status");
  if (status && !/success|berhasil|sukses/i.test(status)) return { skip: "the bank says it didn't go through" };
  // When only the day is printed (BI-FAST, the debit card), the time the email came is closer than noon.
  const printed = f("Date/Time", "Tanggal/Waktu Transaksi", "Tanggal Transaksi");
  const sent = m.date && !Number.isNaN(Date.parse(m.date)) ? m.date : null;
  const occurred_at = (printed && /\d:\d{2}/.test(printed) ? wib(printed) : null) ?? sent ?? wib(printed) ?? new Date().toISOString();
  const refOf = (r: string | null) => `cimb:${(r ?? "").trim() || `gmail-${m.id}`}`;
  const base = { source: "email" as const, app: "CIMB Niaga", occurred_at, fee: 0, note: "" };

  // Topping up an e-wallet: "Top Up - E-Wallet Transaction", "E-Wallet Name: Go-Pay"
  const walletName = f("E-Wallet Name");
  if (walletName || /top up\s*-\s*e-wallet/i.test(body)) {
    const to = wallet(walletName ?? "e-wallet");
    const amount = rupiah(f("Top Up Amount", "Amount")) ?? rupiah(f("Total Payment"));
    const fee = rupiah(f("Fee")) ?? 0;
    const from = tail(f("Source of Fund Account", "Source of Fund"));
    return { ...base, ref: refOf(f("Reference Number") ?? f("Transaction ID")), kind: "transfer", amount, fee, from_hint: from ? `CIMB ••••${from}` : "CIMB", to_hint: to, item: `Top up ${to}`,
      text: `Top up ${to} ${rp(amount)}${fee ? ` + fee ${rp(fee)}` : ""} from ••••${from ?? "?"}` };
  }

  // The other half of a transfer: "transaction that you have received from BUDI SANTOSO through OCTO App"
  const got = /transaction that you have received from\s+(.+?)\s+through/i.exec(body);
  if (got) {
    const sender = got[1].trim();
    const masked = f("Beneficiary Name") ?? "";
    const amount = rupiah(f("Amount", "Transferred Amount", "Transfer Amount"));
    // You sent it to yourself: the email about sending it is the one that counts.
    if (masked && sameMasked(sender, masked)) return { skip: "the other half of your own transfer" };
    const to = tail(f("Beneficiary Account No"));
    return { ...base, ref: refOf(f("Reference Number") ?? f("Transaction ID")), kind: "income", amount, from_hint: nameCase(sender), to_hint: to ? `CIMB ••••${to}` : "CIMB", item: `From ${nameCase(sender)}`,
      text: `${nameCase(sender)} sent ${rp(amount)} to ••••${to ?? "?"}` };
  }

  // Paying by QR: "Purchase with QR", "Merchant Name: KFC"
  const merchant = f("Merchant Name");
  if (merchant) {
    const amount = rupiah(f("Total Payment", "Amount"));
    const fee = rupiah(f("Fee")) ?? 0;
    const from = tail(f("Source of Fund Account", "Source of Fund"));
    // The fee is already in the total you paid.
    return { ...base, ref: refOf(f("Reference Number") ?? f("Transaction ID")), kind: "expense", amount, from_hint: from ? `CIMB ••••${from}` : "CIMB", to_hint: null, item: nameCase(merchant),
      text: `Paid ${nameCase(merchant)} ${rp(amount)}${fee ? ` (fee ${rp(fee)} included)` : ""} from ••••${from ?? "?"}` };
  }

  // Money in from another bank: "Notifikasi Penerimaan Dana BI-FAST", subject "INCOMING BI FAST"
  if (f("Nominal") && (/\bbi[-\s]?fast\b/i.test(`${m.subject}\n${body}`) || f("Nama Pengirim"))) {
    const amount = rupiah(f("Nominal"));
    const sender = f("Nama Pengirim") ?? "";
    const bank = bankName(f("Bank Pengirim") ?? "");
    const to = tail(f("No Rekening Penerima"));
    const mine = !!sender && sender.trim().toUpperCase() === (f("Nama Penerima") ?? "").trim().toUpperCase();
    const toHint = to ? `CIMB ••••${to}` : "CIMB";
    return mine
      ? { ...base, ref: refOf(null), kind: "transfer", amount, from_hint: bank || null, to_hint: toHint, item: `Transfer from ${bank || "another bank"}`, text: `${rp(amount)} from your ${bank || "other"} account to ••••${to ?? "?"} (BI-FAST)` }
      : { ...base, ref: refOf(null), kind: "income", amount, from_hint: nameCase(sender) || null, to_hint: toHint, item: `From ${nameCase(sender) || bank}`, text: `${nameCase(sender)} (${bank}) sent ${rp(amount)} to ••••${to ?? "?"} (BI-FAST)` };
  }

  // A transfer you made: "Transfer to Own CIMB Niaga Account", or to someone else
  const type = f("Transaction Type") ?? "";
  if (f("Destination Account") || /^transfer/i.test(type)) {
    const amount = rupiah(f("Amount", "Transfer Amount", "Transferred Amount", "Total Payment"));
    const fee = rupiah(f("Fee")) ?? 0;
    const from = tail(f("Source of Fund Account", "Source of Fund"));
    const dest = tail(f("Destination Account", "Beneficiary Account No"));
    const who = f("Account Name", "Beneficiary Name") ?? "";
    const bankTo = f("Beneficiary Bank Name") ?? "CIMB Niaga";
    const own = /own/i.test(type) || (!!who && who.toUpperCase() === (holderOf(rows) ?? "").toUpperCase());
    const toHint = /cimb/i.test(bankTo) ? `CIMB ••••${dest ?? "?"}` : `${bankName(bankTo)} ••••${dest ?? "?"}`;
    return own
      ? { ...base, ref: refOf(f("Reference Number") ?? f("Transaction ID")), kind: "transfer", amount, fee, from_hint: `CIMB ••••${from ?? "?"}`, to_hint: toHint, item: "Transfer", text: `${rp(amount)} from ••••${from ?? "?"} to your ••••${dest ?? "?"}` }
      : { ...base, ref: refOf(f("Reference Number") ?? f("Transaction ID")), kind: "expense", amount, fee, from_hint: `CIMB ••••${from ?? "?"}`, to_hint: null, item: `Transfer to ${nameCase(who) || "someone"}`, text: `${rp(amount)} from ••••${from ?? "?"} to ${nameCase(who) || "?"} (${bankName(bankTo)})` };
  }

  // A debit card payment: "Konfirmasi Transaksi Kartu Debit CIMB Niaga"
  const card = f("No. Kartu Debit");
  if (card) {
    const raw = f("Nominal Transaksi") ?? "";
    const amount = rupiah(raw);
    const where = f("Lokasi Transaksi") ?? "";
    const foreign = amount === null && /\d/.test(raw);
    return { ...base, ref: refOf(null), kind: "expense", amount, from_hint: `CIMB card ••${tail(card, 2) ?? "?"}`, to_hint: null,
      item: nameCase(where.replace(/\*/g, " ").replace(/\s+/g, " ").trim()).slice(0, 60) || "Card payment",
      note: foreign ? `${raw.trim()}: type the amount in rupiah from your statement` : "", text: `Debit card ••${tail(card, 2) ?? "?"}: ${raw.trim()} at ${where.trim()}` };
  }
  return { skip: "not a transaction" };
}

// ---------- Android notifications ----------

const PROMO = /\b(?:promo|diskon|voucher|kupon|flash ?sale|hemat|gratis|s\/d|up to|hingga|klaim|yuk|ayo|buruan|jangan lewatkan|berlaku|spesial|special offer|penawaran)\b/i;
const DONE = /\b(?:berhasil|sukses|success|successful|diterima|masuk|telah|sudah|completed|paid|dibayar|terkirim)\b/i;

/** The first rupiah amount in a notification: "Rp50.000", "IDR 1.250.000,00". */
export function firstRupiah(text: string): number | null {
  const m = /(?:\brp\.?|\bidr)\s?(\d[\d.,]*)/i.exec(text);
  return m ? rupiah(m[1]) : null;
}

/** "gocar" → "GoCar", "grab-food" → "GrabFood", "SHOPEEFOOD" → "ShopeeFood". */
const serviceName = (s: string) => s.toLowerCase().replace(/-/g, "").replace(/^(go|grab|shopee)(.+)$/, (_, a: string, b: string) => a.charAt(0).toUpperCase() + a.slice(1) + b.charAt(0).toUpperCase() + b.slice(1));

function fromPhone(m: PhoneIn, now: Date): Parsed | Skipped {
  const app = (m.app ?? "").trim().slice(0, 40) || "Phone";
  const text = `${m.title ?? ""} · ${m.text ?? ""}`.replace(/^ · | · $/g, "").replace(/\s+/g, " ").trim().slice(0, 400);
  if (!text) return { skip: "empty notification" };
  const amount = firstRupiah(text);
  if (amount === null || amount <= 0) return { skip: "no amount in it" };
  if (!DONE.test(text) && PROMO.test(text)) return { skip: "looks like a promo" };
  let kind: Kind = "unknown";
  if (/\b(?:top ?up|isi saldo)\b/i.test(text)) kind = "transfer";
  else if (/\b(?:masuk|diterima|menerima|received|incoming|kiriman|refund|pengembalian dana)\b/i.test(text)) kind = "income";
  else if (/\b(?:bayar|dibayar|pembayaran|payment|paid|pembelian|purchase|qris|debit|keluar|transfer|kirim|mengirim|gocar|goride|gofood|gosend|gomart|pesanan|order|tagihan)\b/i.test(text)) kind = "expense";
  // "… ke KFC", "… di Indomaret", "… to Budi": who it went to, as a first guess for the item. Else the service ("GoCar").
  const to = /\b(?:ke|kepada|di|to|at|merchant:?)\s+([A-Z0-9][\w&'.-]*(?:\s+[A-Z0-9][\w&'.-]*){0,3})/.exec(m.text ?? "")?.[1]
    ?.replace(/(?:^|\s+)(?:rp|idr)\.?\s?\d.*$/i, "") // "BUDI SANTOSO Rp1.335.000": the name stops at the amount
    .trim();
  const service = /\b(go-?(?:car|ride|food|send|mart)|grab-?(?:car|bike|food)|shopee-?food)\b/i.exec(text)?.[1];
  const when = m.date && !Number.isNaN(Date.parse(m.date)) ? new Date(m.date) : now;
  const minute = Math.floor(when.getTime() / 60_000);
  const ref = `phone:${createHash("sha256").update(`${app}\n${text}\n${minute}`).digest("hex").slice(0, 24)}`;
  return {
    source: "phone", ref, occurred_at: when.toISOString(), app, text, kind, amount, fee: 0,
    from_hint: kind === "expense" || kind === "unknown" ? app : null,
    to_hint: kind === "income" || kind === "transfer" ? app : null,
    item: to ? nameCase(to) : kind === "transfer" ? `Top up ${app}` : service ? serviceName(service) : app,
    note: "",
  };
}

/** What the message says, or why it isn't something to add. */
export function parseIncoming(m: Incoming, now = new Date()): Parsed | Skipped {
  if (m.source === "phone") return fromPhone(m, now);
  // Gmail gives "CIMB Niaga <octo-noreply@cimbniaga.co.id>"
  const address = (/<([^<>]+)>\s*$/.exec(m.from)?.[1] ?? m.from).trim();
  if (!CIMB.test(address)) return { skip: "not from a bank the app reads yet" };
  return fromCimb(m);
}

/**
 * The request's body into a message: JSON from the Gmail script, or the simple lines MacroDroid sends
 * ("app: Seabank", "title: …", "text: …", the text may run over several lines). Null when it's neither.
 */
export function readBody(raw: string, type: string): Incoming | null {
  let o: Record<string, unknown> | null = null;
  if (/json/i.test(type) || /^\s*\{/.test(raw)) {
    try { o = JSON.parse(raw); } catch { o = null; }
  } else if (/x-www-form-urlencoded/i.test(type)) {
    o = Object.fromEntries(new URLSearchParams(raw));
  } else {
    const lines = raw.replace(/\r/g, "").split("\n");
    const found: Record<string, string> = {};
    let last = "";
    for (const line of lines) {
      // Once the text has started, every line belongs to it, even one that looks like "Date: …".
      const kv = last === "text" ? null : /^(source|app|title|text|date|key)\s*:\s?(.*)$/i.exec(line);
      if (kv) { last = kv[1].toLowerCase(); found[last] = kv[2]; }
      else if (last === "text") found.text += `\n${line}`;
    }
    o = Object.keys(found).length ? found : null;
  }
  if (!o) return null;
  const s = (k: string) => (typeof o![k] === "string" ? (o![k] as string) : "");
  if (s("source") === "email") return { source: "email", id: s("id"), from: s("from"), subject: s("subject"), date: s("date"), text: s("text") };
  if (s("app") || s("title") || s("text")) return { source: "phone", app: s("app"), title: s("title"), text: s("text"), date: s("date") || undefined };
  return null;
}
