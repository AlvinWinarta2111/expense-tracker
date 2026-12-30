import assert from "node:assert/strict";
import { test } from "node:test";
import { buildMemory, parseQuick, quickParts, type QuickContext } from "./quickadd.ts";
import { entry } from "./testing.ts";
import type { Account, Category } from "./types.ts";

const acc = (id: number, name: string, kind: Account["kind"] = "bank"): Account => ({ id, user_id: "u", name, kind, archived: false, sort_order: id });
const cat = (id: number, name: string, is_income = false): Category => ({ id, name, is_income, color: "", archived: false, sort_order: id, kind: "normal" });
const accounts = [acc(1, "Main Bank"), acc(2, "Octo Pay", "ewallet"), acc(3, "Octo", "bank"), acc(4, "Gopay", "ewallet"), acc(5, "Beans", "points"), acc(6, "F&B", "points"), acc(9, "Owed to me", "receivable")];
const categories = [cat(1, "Income", true), cat(2, "Food & Beverages"), cat(3, "Living Cost"), cat(4, "Shopping"), cat(5, "Transport"), cat(6, "Life & Entertainment")];
const memory = buildMemory(
  [
    entry({ item: "Beans", category_id: 2, account_id: 2, amount: -30_000, entry_date: "2026-03-01" }),
    entry({ item: "Beans", category_id: 2, account_id: 5, amount: -12_000, entry_date: "2026-03-02" }),
    entry({ item: "Maksi", category_id: 2, account_id: 1, amount: -25_000, entry_date: "2026-03-01" }),
    entry({ item: "maksi", category_id: 2, account_id: 4, amount: -20_000, entry_date: "2026-03-05" }),
    entry({ item: "Photo booth", category_id: 6, account_id: 1, amount: -50_000 }),
  ],
  new Set([5, 6]),
);
const ctx: QuickContext = { today: "2026-03-10", accounts, categories, memory, people: ["Budi", "Kak Sari"], defaultAccountId: 1, wholeNumbersAreAmounts: false };
const q = (text: string, c: Partial<QuickContext> = {}) => parseQuick(text, { ...ctx, ...c })!;

test("memory: latest category and paying account per item, points wallets don't count as the paying account", () => {
  assert.deepEqual(memory.find((m) => m.key === "maksi"), { key: "maksi", item: "maksi", category_id: 2, account_id: 4, last: 20_000, count: 2 });
  assert.equal(memory.find((m) => m.key === "beans")!.account_id, 2);
});

test("the everyday case: item, amount, account", () => {
  const d = q("lunch 35k gopay");
  assert.deepEqual([d.item, d.amount, d.account_id, d.category_id, d.date, d.direction, d.reimbursable, d.friends], ["Lunch", 35_000, 4, 2, "2026-03-10", "Expense", false, []]);
});

test("all the ways to write an amount", () => {
  for (const [text, amount] of [["x 35k", 35_000], ["x 35rb", 35_000], ["x 35 rb", 35_000], ["x 35ribu", 35_000], ["x 35.000", 35_000], ["x 35,000", 35_000], ["x rp35.000", 35_000], ["x Rp 35000", 35_000], ["x 1,2jt", 1_200_000], ["x 1.2jt", 1_200_000], ["x 2 juta", 2_000_000], ["x 1.250.000", 1_250_000], ["x 183.750", 183_750], ["x 7,5k", 7_500], ["x 48,164k", 48_164], ["x 1.250k", 1_250_000]] as const) assert.equal(q(text).amount, amount, text);
});

test("numbers that belong to the item aren't the amount", () => {
  assert.deepEqual([q("paket 30 gb 37k").item, q("paket 30 gb 37k").amount], ["Paket 30 gb", 37_000]);
  assert.deepEqual([q("50k kalender 2026").item, q("50k kalender 2026").amount], ["Kalender 2026", 50_000]);
  assert.equal(q("maksi").amount, null);
  assert.equal(q("maksi 35").amount, null); // 35 what? ask instead of guessing
  assert.equal(q("ramen 980", { wholeNumbersAreAmounts: true }).amount, 980);
});

test("an item you've logged before brings its category and account back", () => {
  const d = q("MAKSI 40k");
  assert.deepEqual([d.item, d.category_id, d.account_id, d.categorySure], ["maksi", 2, 4, true]);
  assert.equal(q("maksi 40k main bank").account_id, 1); // what you type wins
  // an account you've archived since isn't suggested
  assert.equal(q("maksi 40k", { accounts: accounts.filter((a) => a.id !== 4) }).account_id, 1);
});

test("an item that is also a points wallet stays the item", () => {
  const d = q("beans 30k");
  assert.deepEqual([d.item, d.account_id], ["Beans", 2]);
  assert.equal(q("beans 12k pakai beans").account_id, 5);
});

test("the longest account name wins, spaces are optional, and an account alone is the item", () => {
  assert.equal(q("snack 10k octo pay").account_id, 2);
  assert.equal(q("snack 10k octopay").account_id, 2);
  assert.equal(q("snack 10k octo").account_id, 3);
  assert.deepEqual([q("gopay 50k").item, q("gopay 50k").account_id], ["Gopay", 1]);
  assert.deepEqual([q("gopay topup 50k main bank").item, q("gopay topup 50k main bank").account_id], ["Gopay topup", 1]);
});

test("dates: yesterday, 5/3, 28 feb, tgl 7, never in the future", () => {
  assert.equal(q("lunch 35k kemarin").date, "2026-03-09");
  assert.equal(q("lunch 35k yesterday").date, "2026-03-09");
  assert.equal(q("lunch 35k 5/3").date, "2026-03-05");
  assert.equal(q("lunch 35k 28 feb").date, "2026-02-28");
  assert.equal(q("lunch 35k tgl 7").date, "2026-03-07");
  assert.equal(q("lunch 35k tgl 25").date, "2026-02-25");
  assert.equal(q("lunch 35k 24/12").date, "2025-12-24");
  assert.equal(q("lunch 35k 28 feb").item, "Lunch");
  assert.equal(q("lunch 35k 31/2").date, "2026-03-10"); // no such day: today
});

test("a number before a word isn't a date, and neither is half a chicken", () => {
  assert.deepEqual([q("1 martabak manis 45k").item, q("1 martabak manis 45k").date], ["1 martabak manis", "2026-03-10"]);
  assert.deepEqual([q("beli 1 sepatu 300k").item, q("beli 1 sepatu 300k").date], ["Beli 1 sepatu", "2026-03-10"]);
  assert.deepEqual([q("ayam 1/2 ekor 45k").item, q("ayam 1/2 ekor 45k").date], ["Ayam 1/2 ekor", "2026-03-10"]);
  // 1/2 is only a date when that day just went by
  assert.deepEqual([q("nasi 1/2 20k").item, q("nasi 1/2 20k").date], ["Nasi 1/2", "2026-03-10"]);
  assert.deepEqual([q("1/2 ayam 45k").item, q("1/2 ayam 45k").date], ["1/2 ayam", "2026-03-10"]);
  assert.equal(q("lunch 35k 1/2", { today: "2026-02-03" }).date, "2026-02-01");
  assert.equal(q("lunch 35k 3 maret").date, "2026-03-03");
  assert.equal(q("lunch 35k 12 desember").date, "2025-12-12");
});

test("dinas words tick the box and leave the item clean", () => {
  for (const t of ["taxi 180k di reimburse kantor", "taxi 180k dinas", "dinas taxi 180k", "taxi 180k reimburse office"]) {
    const d = q(t);
    assert.deepEqual([d.item, d.reimbursable, d.category_id], ["Taxi", true, 5], t);
  }
});

test("split with friends, known names keep their spelling", () => {
  assert.deepEqual(q("dinner 231k main bank split budi andi").friends, ["Budi", "Andi"]);
  assert.deepEqual(q("dinner 231k split kak sari, andi").friends, ["Kak Sari", "Andi"]);
  assert.deepEqual(q("dinner 231k split sama budi dan andi").friends, ["Budi", "Andi"]);
  const d = q("dinner split 231k");
  assert.deepEqual([d.item, d.split, d.friends], ["Dinner", true, []]);
  assert.deepEqual(q("dinner 231k split kak sari andi main bank").friends, ["Kak Sari", "Andi"]);
  const both = q("taxi 90k split budi dinas");
  assert.deepEqual([both.friends, both.reimbursable, both.item], [["Budi"], true, "Taxi"]);
});

test("money coming in", () => {
  const d = q("+ bonus 500k");
  assert.deepEqual([d.item, d.direction, d.category_id], ["Bonus", "Income", 1]);
  assert.equal(q("gaji 5jt").direction, "Income");
  for (const t of ["gaji maret 5jt", "gaji bulan ini 7jt", "thr lebaran 5jt", "bonus akhir tahun 2jt", "gaji ke-13 5jt"]) assert.equal(q(t).direction, "Income", t);
  assert.deepEqual([q("+ refund 40k").moneyIn, q("refund 40k").moneyIn], [true, false]);
});

test("spending that mentions an income word stays spending, and asks to check the category", () => {
  for (const t of ["tiket masuk 250k", "bayar gaji mbak 500k", "thr adik 200k"]) {
    const d = q(t);
    assert.deepEqual([d.direction, d.categorySure], ["Expense", false], t);
  }
});

test("yen: card or cash is how it was paid, not part of the name", () => {
  const yen = { wholeNumbersAreAmounts: true, payWords: true };
  assert.deepEqual([q("ramen 980 card", yen).item, q("ramen 980 card", yen).payment], ["Ramen", "Card"]);
  assert.deepEqual([q("ramen 980", yen).payment, q("flash card 20k").item], [null, "Flash card"]);
});

test("unknown items guess a category by keyword, otherwise say they're not sure", () => {
  assert.deepEqual([q("gocar 50k").category_id, q("gocar 50k").categorySure], [5, true]);
  assert.deepEqual([q("gofood 50k").category_id, q("grab food 50k").category_id, q("grab 50k").category_id], [2, 2, 5]);
  assert.deepEqual([q("token listrik 100k").category_id, q("sepatu 300k").category_id, q("nonton 50k").category_id], [3, 4, 6]);
  assert.deepEqual([q("zzz 50k").category_id, q("zzz 50k").categorySure], [2, false]);
});

test("nothing typed", () => {
  assert.equal(parseQuick("   ", ctx), null);
  assert.equal(q("35k").item, "");
});

const parts = (text: string, c: Partial<QuickContext> = {}) => quickParts(text, { ...ctx, ...c }).map((t) => q(t, c)).map((d) => [d.item, d.amount, d.date.slice(5)]);

test("several entries in one go: a comma, a semicolon or a new line between them", () => {
  const two = [["maksi", 16_000, "03-10"], ["Kopi", 20_000, "03-10"]];
  for (const text of ["maksi 16rb, kopi 20rb", "maksi 16rb,kopi 20rb", "maksi 16.000; kopi 20.000", "maksi 16rb\nkopi 20rb\n", "maksi 16rb, kopi 20rb,", "16k maksi, 20k kopi"]) assert.deepEqual(parts(text), two, text);
  assert.deepEqual(parts("ramen 980 card, gyudon 650", { wholeNumbersAreAmounts: true, payWords: true }), [["Ramen", 980, "03-10"], ["Gyudon", 650, "03-10"]]);
});

test("one entry stays one entry", () => {
  for (const text of ["maksi 16rb", "gaji 1,2jt", "roti + kopi 12k", "nasi, ayam, teh 35k", "nasi 35k, sama ayam", "dinner 231k split budi, sari", "tiket 1,250,000", "x 35,000", "maksi", ",", "level 5, pedas 20rb"]) assert.equal(quickParts(text, ctx).length, 1, text);
  assert.deepEqual(q(quickParts("dinner 231k split budi, sari", ctx)[0]).friends, ["Budi", "Sari"]);
  assert.deepEqual(quickParts("  ", ctx), []);
});

test("words without an amount go with the entry they belong to", () => {
  assert.deepEqual(parts("maksi 16rb, nasi, ayam 35rb"), [["maksi", 16_000, "03-10"], ["Nasi, ayam", 35_000, "03-10"]]);
  assert.deepEqual(quickParts("dinner 231k split budi, sari, kopi 20rb", ctx), ["dinner 231k split budi, sari", "kopi 20rb"]);
  assert.deepEqual(parts("maksi 16rb, kopi 20rb, enak"), [["maksi", 16_000, "03-10"], ["Kopi, enak", 20_000, "03-10"]]);
});

test("a day or an account said first counts for everything after it", () => {
  assert.deepEqual(parts("kemarin: maksi 16rb, kopi 20rb"), [["maksi", 16_000, "03-09"], ["Kopi", 20_000, "03-09"]]);
  assert.deepEqual(parts("5/3\nmaksi 16rb\nkopi 20rb kemarin"), [["maksi", 16_000, "03-05"], ["Kopi", 20_000, "03-09"]]);
  const d = quickParts("kemarin gopay: maksi 16rb, kopi 20rb main bank", ctx).map((t) => q(t));
  assert.deepEqual(d.map((x) => [x.account_id, x.date]), [[4, "2026-03-09"], [1, "2026-03-09"]]);
  // a day at the end only belongs to the last one, like when you say it
  assert.deepEqual(parts("maksi 16rb, kopi 20rb kemarin").map((x) => x[2]), ["03-10", "03-09"]);
});

test("a friend paid: 'dibayarin', 'paid by', 'ditalangin', known names keep their spelling", () => {
  const d = q("uena 43k dibayarin alfi");
  assert.deepEqual([d.item, d.amount, d.paidBy, d.category_id], ["Uena", 43_000, "Alfi", 2]);
  assert.equal(q("kopi 20k paid by budi").paidBy, "Budi");
  const s = q("makan 50k ditalangin kak sari");
  assert.deepEqual([s.item, s.paidBy], ["Makan", "Kak Sari"]);
  assert.deepEqual([q("americano 20k dibayarin sama budi gopay").item, q("americano 20k dibayarin sama budi gopay").paidBy], ["Americano", "Budi"]);
  // a treat isn't a debt, money in isn't paid by anyone, and the word alone isn't a name
  assert.equal(q("makan 50k ditraktir budi").paidBy, null);
  assert.equal(q("+ refund 40k dibayarin budi").paidBy, null);
  assert.equal(q("lunch 35k gopay").paidBy, null);
});
