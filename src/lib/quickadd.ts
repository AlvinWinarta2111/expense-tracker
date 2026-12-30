// Quick add: turns "maksi 35k gopay" into a filled-in entry. Plain rules, no AI, tested in quickadd.test.ts.
// Nothing is saved without showing you what was understood first.
import type { Account, Category, Entry } from "./types.ts";

/** What you logged before under the same name: used to fill in the category and account. */
export type ItemMemory = {
  key: string; // lower case
  item: string; // latest spelling
  category_id: number;
  account_id: number | null; // latest account that paid (points wallets don't count)
  last: number; // latest amount, without sign
  count: number;
};

const keyOf = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** Most used first. `points` = ids of points wallets. */
export function buildMemory(entries: Entry[], points: Set<number>, limit = 120): ItemMemory[] {
  const payouts = new Set(entries.map((e) => e.reimbursed_by).filter(Boolean));
  const map = new Map<string, ItemMemory & { date: string }>();
  for (const e of [...entries].sort((a, b) => a.entry_date.localeCompare(b.entry_date) || a.id - b.id)) {
    if (e.kind !== "normal" || !e.amount || e.counterparty || (e.link_id && payouts.has(e.link_id))) continue;
    const key = keyOf(e.item);
    const cur = map.get(key);
    const viaPoints = e.account_id !== null && points.has(e.account_id);
    map.set(key, {
      key,
      item: e.item.trim(),
      category_id: e.category_id,
      account_id: viaPoints ? cur?.account_id ?? null : e.account_id,
      last: viaPoints && cur ? cur.last : Math.abs(e.amount),
      count: (cur?.count ?? 0) + 1,
      date: e.entry_date,
    });
  }
  return [...map.values()]
    .sort((a, b) => b.count - a.count || b.date.localeCompare(a.date))
    .slice(0, limit)
    .map(({ date: _date, ...m }) => m);
}

export type QuickContext = {
  today: string; // YYYY-MM-DD
  accounts: Account[];
  categories: Category[];
  memory: ItemMemory[];
  people: string[]; // friends you've split with before
  defaultAccountId: number | null;
  wholeNumbersAreAmounts: boolean; // yen: "ramen 980". Rupiah: "35" is unclear, so it isn't used
  payWords?: boolean; // yen: "card" and "cash" say how it was paid
};

export type QuickDraft = {
  item: string; // "" when nothing is left to call it
  amount: number | null;
  direction: "Expense" | "Income";
  moneyIn: boolean; // started with "+": money in, whatever the category (a refund when it's a spending category)
  payment: "Card" | "Cash" | null;
  category_id: number;
  categorySure: boolean; // false = a guess worth checking
  account_id: number | null;
  date: string;
  reimbursable: boolean;
  split: boolean;
  friends: string[];
  paidBy: string | null; // "dibayarin alfi": a friend paid, often to pay you back
};

// Whole month names only, so "1 martabak" and "1 sepatu" aren't dates.
const MONTH_NAME = "jan(?:uari|uary)?|feb(?:ruari|ruary)?|mar(?:et|ch)?|apr(?:il)?|may|mei|june?|juni|july?|juli|aug(?:ust)?|agu(?:stus)?|ags|sept?(?:ember)?|o[ck]t(?:ober)?|nov(?:ember)?|de[cs](?:ember)?";
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, agu: 8, ags: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, des: 12 };

// Words that give away the category when the item is new. Matched to your categories by name.
const HINTS: { category: RegExp; words: RegExp }[] = [
  { category: /food|makan|f&b/i, words: /\b(?:go|grab|shopee) ?food\b/ }, // before "grab" alone
  { category: /transport/i, words: /\b(go ?(?:car|ride|jek)|grab|maxim|blue ?bird|taxi|taksi|ojek|ojol|krl|mrt|lrt|kereta|busway|bus|bensin|pertamax|pertalite|parkir|parking|tol|toll|e-?toll|travel|pesawat|flight)\b/ },
  { category: /living|bills?|tagihan/i, words: /\b(kos|kost|rent|listrik|token|pulsa|kuota|paket|wifi|internet|laundry|galon|subscription|langganan|spotify|netflix|icloud|youtube)\b/ },
  { category: /entertain|hiburan/i, words: /\b(nonton|bioskop|cinema|movie|film|game|steam|karaoke|gym|futsal|badminton|konser|concert)\b/ },
  { category: /shop|belanja/i, words: /\b(baju|kaos|celana|sepatu|tas|jaket|skincare|shopee|tokopedia|tiktok|uniqlo)\b/ },
  { category: /food|makan|f&b/i, words: /\b(makan|mkn|maksi|maklam|sarapan|breakfast|brunch|lunch|dinner|kopi|coffee|cafe|kafe|nasi|nasgor|naspad|mie?|bakmi|bakso|ayam|geprek|sate|soto|jajan|snack|resto|warteg|warung|indomaret|alfamart|teh|boba|roti|martabak|es ?krim|ice cream|minum)\b/ },
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PAY_WITH = "(?:pakai|pake|pk|via|dari|from|using|by|bayar)";
const capital = (s: string) => (s === s.toLowerCase() ? s.charAt(0).toUpperCase() + s.slice(1) : s);

const iso = (y: number, m: number, d: number): string | null => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
};
const cut = (text: string, m: RegExpExecArray | RegExpMatchArray) => `${text.slice(0, m.index)} ${text.slice(m.index! + m[0].length)}`;

/** Finds a date in the text. A day that would be in the future means the last time that day came around. */
function takeDate(text: string, today: string): { text: string; date: string } {
  const [y, m] = today.split("-").map(Number);
  let hit = /\b(?:today|hari ini|tadi)\b/i.exec(text);
  if (hit) return { text: cut(text, hit), date: today };
  hit = /\b(?:yesterday|kemarin|kemaren|kmrn)\b/i.exec(text);
  if (hit) return { text: cut(text, hit), date: new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) };

  const past = (day: number, month: number) => {
    const d = iso(y, month, day);
    return d && d > today ? iso(y - 1, month, day) : d;
  };
  // "1/2 kg" is an amount of something, not 1 February.
  hit = /(?<![\d.,/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])(?!\s*(?:ekor|kg|kilo|gr?|gram|ons|l|ltr|liter|porsi|lusin|jam|hari|loyang|kotak|box|pack|dozen|kodi)\b)/i.exec(text);
  // Bare "1/2" or "3/4" is a fraction, unless that day just went by.
  const fraction = hit && !hit[3] && /^(?:1\/[234]|2\/3|3\/4)$/.test(hit[0]);
  const recent = hit && fraction ? past(Number(hit[1]), Number(hit[2])) : null;
  if (hit && (!fraction || (recent && Date.parse(today) - Date.parse(recent) <= 14 * 86_400_000))) {
    const date = hit[3] ? iso(Number(hit[3]) + (hit[3].length === 2 ? 2000 : 0), Number(hit[2]), Number(hit[1])) : past(Number(hit[1]), Number(hit[2]));
    if (date) return { text: cut(text, hit), date };
  }
  hit = new RegExp(`(?<![\\d.,])(\\d{1,2})\\s+(${MONTH_NAME})\\b`, "i").exec(text);
  if (hit) {
    const date = past(Number(hit[1]), MONTHS[hit[2].slice(0, 3).toLowerCase()]);
    if (date) return { text: cut(text, hit), date };
  }
  hit = /\b(?:tgl|tanggal)\s*(\d{1,2})\b/i.exec(text);
  if (hit) {
    const day = Number(hit[1]);
    const thisMonth = iso(y, m, day);
    const date = thisMonth && thisMonth <= today ? thisMonth : m === 1 ? iso(y - 1, 12, day) : iso(y, m - 1, day);
    if (date) return { text: cut(text, hit), date };
  }
  return { text, date: today };
}

/** 35k, 35rb, 35.000, Rp35000, 1,2jt. Amounts with a unit or thousands separator win over bare numbers; the last one counts. */
function takeAmount(text: string, wholeNumbers: boolean): { text: string; amount: number | null } {
  const re = /(?<![\w.,])(?:rp\.?\s*|¥\s*)?(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)(?:\s*(k|rb|ribu|jt|juta))?(?![\w])/gi;
  let best: { m: RegExpExecArray; value: number; rank: number } | null = null;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const unit = m[2]?.toLowerCase();
    // "48,164k" is 48.164, but "1.250k" is 1.250.000: with a unit, read the separator as a decimal when that gives a believable price.
    const decimal = unit && /^\d{2,3}[.,]\d{3}$/.test(m[1]);
    const grouped = !decimal && /^\d{1,3}(?:[.,]\d{3})+$/.test(m[1]);
    const n = Number(grouped ? m[1].replace(/[.,]/g, "") : m[1].replace(",", "."));
    const value = Math.round(n * (unit === "jt" || unit === "juta" ? 1e6 : unit ? 1e3 : 1) * 100) / 100;
    const rank = unit || grouped || /^(?:rp|¥)/i.test(m[0]) ? 2 : value >= 1000 || wholeNumbers ? 1 : 0;
    if (value > 0 && rank && (!best || rank >= best.rank)) best = { m, value, rank };
  }
  return best ? { text: cut(text, best.m), amount: best.value } : { text, amount: null };
}

/** The account named last in the text. Points wallets need a "pakai/pay with" word, since they're often shop names too. */
function takeAccount(text: string, accounts: Account[]): { text: string; account: Account | null } {
  let best: { m: RegExpMatchArray; account: Account } | null = null;
  for (const account of accounts) {
    if (account.kind === "receivable") continue;
    const name = keyOf(account.name).split(" ").map(escape).join("\\s*");
    const lead = account.kind === "points" ? `\\b${PAY_WITH}\\s+` : `(?:\\b${PAY_WITH}\\s+)?`;
    for (const m of text.matchAll(new RegExp(`${lead}(?<![\\w&])${name}(?![\\w&])`, "gi"))) {
      const end = m.index + m[0].length;
      const bestEnd = best ? best.m.index! + best.m[0].length : -1;
      if (end > bestEnd || (end === bestEnd && m[0].length > best!.m[0].length)) best = { m, account };
    }
  }
  if (!best) return { text, account: null };
  const rest = cut(text, best.m);
  return rest.trim() ? { text: rest, account: best.account } : { text, account: null }; // only an account name: that's the item
}

function takeFriends(text: string, people: string[]): { text: string; split: boolean; friends: string[] } {
  const m = /\b(?:split|patungan)\b(?:\s+bill\b)?(?:\s+(?:with|sama|ama|dengan|dgn|bareng))?/i.exec(text);
  if (!m) return { text, split: false, friends: [] };
  let tail = text.slice(m.index + m[0].length);
  // Names you've used before may have spaces in them: protect those first.
  const known = [...people].sort((a, b) => b.length - a.length);
  known.forEach((p, i) => (tail = tail.replace(new RegExp(`(?<!\\w)${escape(p)}(?!\\w)`, "gi"), ` \u0000${i}\u0000 `)));
  const parts = tail.includes(",") ? tail.split(/,|&|\+|\band\b|\bdan\b/i) : tail.split(/\s+|,|&|\+/);
  const friends: string[] = [];
  for (const part of parts) {
    for (const piece of part.split(/(\u0000\d+\u0000)/)) {
      const ref = /^\u0000(\d+)\u0000$/.exec(piece);
      const name = ref ? known[Number(ref[1])] : piece.trim().replace(/\s+/g, " ").split(" ").map(capital).join(" ");
      if (!name || /^(?:and|dan|with|sama|\d+)$/i.test(name) || friends.some((f) => keyOf(f) === keyOf(name))) continue;
      friends.push(name);
    }
  }
  return { text: text.slice(0, m.index), split: true, friends };
}

const SPLIT = /\b(?:split|patungan)\b/i;

/**
 * "uena 43k dibayarin alfi", "paid by alfi", "ditalangin bang jun": a friend paid for it. Names you've used before may
 * have spaces; a new name is one word. Treats ("ditraktir") aren't debts, so they aren't read as this.
 */
function takePaidBy(text: string, people: string[]): { text: string; name: string | null } {
  const m = /\b(?:di ?bayar(?:in|kan)|ditalang(?:in)?|paid by|covered by)\b(?:\s+(?:sama|ama|oleh|by))?\s+/i.exec(text);
  if (!m) return { text, name: null };
  const tail = text.slice(m.index + m[0].length);
  const known = [...people].sort((a, b) => b.length - a.length).find((p) => new RegExp(`^${escape(p)}(?!\\w)`, "i").test(tail));
  const word = known ?? /^[a-z][a-z'.-]*/i.exec(tail)?.[0];
  if (!word) return { text, name: null };
  const name = known ?? capital(word);
  return { text: `${text.slice(0, m.index)} ${tail.slice(word.length)}`, name };
}

/**
 * "maksi 16rb, kopi 20rb" is two entries, and so are two lines. A comma only counts when both sides have an amount of
 * their own, so "nasi, ayam 35rb" stays one. A day or account said first ("kemarin: …") goes for everything after it.
 */
export function quickParts(input: string, ctx: QuickContext): string[] {
  const undated = (t: string) => takeDate(t, ctx.today).text.trim();
  const priced = (t: string) => takeAmount(undated(t), ctx.wholeNumbersAreAmounts).amount !== null;
  const rest = (t: string) => takeAccount(`· ${undated(t)}`, ctx.accounts).text.trim();
  const out: string[] = [];
  let lead = "";
  for (const line of input.split(/[\n;]+/)) {
    let text = line.trim();
    const first = /^([^,:]+)(?:[,:]\s*|$)/.exec(text);
    if (first && rest(first[1]) === "·") {
      lead = first[1].trim();
      text = text.slice(first[0].length);
    }
    const mine: string[] = [];
    let words = ""; // still waiting for an amount
    for (const bit of text.split(/,(?!\d)|(?<=[a-z]),/i).map((t) => t.trim()).filter(Boolean)) {
      if (priced(bit)) {
        mine.push(words + bit);
        words = "";
      } else if (mine.length && !words && SPLIT.test(mine.at(-1)!)) mine.push(`${mine.pop()}, ${bit}`); // "split budi, sari"
      else words += `${bit}, `;
    }
    if (words) mine.push([mine.pop(), words.slice(0, -2)].filter(Boolean).join(", "));
    out.push(...mine.map((t) => `${undated(t) === t ? lead : undated(lead)} ${t}`.trim()));
  }
  return out.length > 1 ? out : input.trim() ? [input.trim()] : [];
}

/** null when nothing was typed. */
export function parseQuick(input: string, ctx: QuickContext): QuickDraft | null {
  let text = input.trim();
  if (!text) return null;
  const plus = /^\+\s*(?=\D)/.test(text);
  if (plus) text = text.replace(/^\+\s*/, "");
  const paid = ctx.payWords ? /\b(card|cash)\b/i.exec(text) : null;
  if (paid) text = cut(text, paid);

  const d = takeDate(text, ctx.today);
  const a = takeAmount(d.text, ctx.wholeNumbersAreAmounts);
  const acc = takeAccount(a.text, ctx.accounts);

  const dinasRe = /\b(?:di\s+)?(?:reimburse(?:d|ment)?|reimb|dinas)\b(?:\s+(?:kantor|office))?/gi;
  const reimbursable = dinasRe.test(acc.text);
  const withoutDinas = acc.text.replace(dinasRe, " ");
  const pb = takePaidBy(withoutDinas.trim() ? withoutDinas : acc.text, ctx.people);
  const f = takeFriends(pb.text, ctx.people);
  const raw = f.text.replace(/\s+(?=[\s,;])/g, "").replace(/\s+/g, " ").replace(/^[\s,.;:-]+|[\s,.;:-]+$/g, "");

  const key = keyOf(raw);
  const exact = ctx.memory.find((m) => m.key === key);
  // "maksi padang" still knows "maksi", and "photo" knows "photo booth".
  const similar = exact ?? (key ? [...ctx.memory].sort((x, y) => y.key.length - x.key.length).find((m) => key.startsWith(`${m.key} `) || m.key.startsWith(`${key} `)) : undefined);

  const normal = ctx.categories.filter((c) => (c.kind ?? "normal") === "normal");
  const incomeCat = normal.find((c) => c.is_income);
  const remembered = similar && normal.find((c) => c.id === similar.category_id);
  // "gaji", "gaji maret", "bonus" are income. "bayar gaji mbak" or "tiket masuk" only mention the word: spending, but worth a check.
  const incomeWord = /\b(?:gaji|salary|bonus|thr|masuk|terima|received|income)\b/i.test(raw);
  const incomeOnly = new RegExp(`^(?:gaji|salary|bonus|thr|income|uang masuk)(?:\\s+(?:bulan|ini|lalu|awal|akhir|tahun|lebaran|natal|kantor|ke-?13|${MONTH_NAME}|\\d{2,4}))*$`, "i").test(raw);
  const income = plus || incomeOnly || Boolean(exact && remembered?.is_income);
  const hint = HINTS.find((h) => h.words.test(key));
  const guessed = hint && normal.find((c) => !c.is_income && hint.category.test(c.name));
  const category = income ? incomeCat : (remembered && !remembered.is_income ? remembered : undefined) ?? guessed;
  const fallback = normal.find((c) => c.is_income === income) ?? normal[0];

  return {
    item: exact ? exact.item : capital(raw),
    amount: a.amount,
    direction: income ? "Income" : "Expense",
    moneyIn: plus,
    payment: paid ? (paid[1].toLowerCase() === "card" ? "Card" : "Cash") : null,
    category_id: (category ?? fallback)?.id ?? 0,
    categorySure: Boolean(category) && (income || exact !== undefined || !incomeWord),
    // Only accounts you still use: one you archived since isn't suggested.
    account_id: acc.account?.id ?? ctx.accounts.find((x) => x.id === similar?.account_id)?.id ?? ctx.defaultAccountId,
    date: d.date,
    reimbursable: reimbursable && !income,
    split: f.split && !income,
    friends: income ? [] : f.friends,
    paidBy: income ? null : pb.name,
  };
}
