import assert from "node:assert/strict";
import { test } from "node:test";
import { bankKey, drafts, matchList, mergeRows, movements, pickAccount, suggestRow, type Seen } from "./bankmatch.ts";
import { buildMemory } from "./quickadd.ts";
import { entry } from "./testing.ts";
import type { Account, Category, Entry } from "./types.ts";

const acc = (id: number, name: string, kind: Account["kind"] = "bank"): Account => ({ id, user_id: "u", name, kind, archived: false, sort_order: id });
const accounts = [acc(1, "Main Bank"), acc(2, "Gopay", "ewallet"), acc(3, "Beans", "points"), acc(9, "Owed to me", "receivable")];
const cat = (id: number, name: string, is_income = false): Category => ({ id, name, is_income, color: "", archived: false, sort_order: id, kind: "normal" });
const categories = [cat(1, "Income", true), cat(2, "Food & Beverages"), cat(3, "Living Cost"), cat(5, "Transport")];
const T = { kind: "transfer" as const, category_id: 8, category_name: "Transfer" };
const d = (n: number) => `2026-03-${String(n).padStart(2, "0")}`;
const row = (day: number | null, amount: number, name = "Shop", more: Partial<Seen> = {}): Seen => ({ date: day ? d(day) : null, time: null, amount, sure: true, name, text: name, ...more });
const e = (id: number, day: number, amount: number, item = "Thing", more: Partial<Entry> = {}) => entry({ id, entry_date: d(day), amount, item, ...more });
const run = (rows: Seen[], entries: Entry[], start: string | null = null) => {
  const m = matchList(rows, movements(entries, 1), start, d(20));
  return { rows: m.rows.map((r) => [r.state, r.with.map((x) => x.entry.id)]), only: m.only.map((x) => x.entry.id) };
};

test("the same amount around the same day is already logged, each entry once", () => {
  assert.deepEqual(run([row(10, -25_000), row(9, -25_000), row(9, -18_000), row(8, 50_000)], [e(1, 9, -25_000), e(2, 11, -25_000), e(3, 8, 50_000, "Pay")]), { rows: [["logged", [2]], ["logged", [1]], ["new", []], ["logged", [3]]], only: [] });
  assert.deepEqual(run([row(10, -25_000), row(10, -48_270), row(10, -31_000, "Laundry")], [e(1, 7, -25_000), e(2, 7, -48_270), e(3, 7, -31_000, "Laundry")]).rows, [["new", []], ["logged", [2]], ["logged", [3]]]); // days apart: an odd amount or the same name
  assert.deepEqual(run([row(10, -25_000)], [e(1, 10, 25_000)]).rows, [["new", []]]); // money in isn't money out
  assert.deepEqual(run([row(10, -25_000, "Shop", { sure: false })], [e(1, 10, 25_000)]).rows, [["logged", [1]]]); // unless the picture didn't say
});

test("two entries of the same amount: the name decides", () => {
  const rows = [row(10, -20_000, "Laundry Kilat"), row(10, -20_000, "Kopi Senja")];
  assert.deepEqual(run(rows, [e(1, 10, -20_000, "Kopi"), e(2, 10, -20_000, "Laundry")]).rows, [["logged", [2]], ["logged", [1]]]);
});

test("a split bill left the bank as one payment", () => {
  const bill = [e(1, 10, -88_000, "Dinner", { link_id: "a" }), e(2, 10, -77_000, "Paid for Budi · Dinner", { ...T, link_id: "a", counterparty: "Budi" }), e(3, 10, 77_000, "Paid for Budi · Dinner", { ...T, link_id: "a", counterparty: "Budi", account_id: 9 })];
  assert.deepEqual(run([row(10, -165_000, "Resto")], bill), { rows: [["logged", [1]]], only: [] });
  // a top-up and what it paid for are two movements of the same account
  const topup = [e(4, 10, 40_000, "Transfer · Second → Main Bank", { ...T, link_id: "b" }), e(5, 10, -36_000, "Coffee", { link_id: "b" })];
  assert.deepEqual(run([row(10, -36_000), row(10, 40_000)], topup).rows, [["logged", [5]], ["logged", [4]]]);
});

test("one payment logged as two entries, and two payments logged as one", () => {
  assert.deepEqual(run([row(10, -60_000)], [e(1, 10, -35_000), e(2, 10, -25_000)]), { rows: [["logged", [1, 2]]], only: [] });
  assert.deepEqual(run([row(10, -35_000), row(10, -25_000)], [e(1, 10, -60_000, "Lunch + coffee")]), { rows: [["logged", [1]], ["logged", [1]]], only: [] });
});

test("logged with another amount", () => {
  assert.deepEqual(run([row(10, -148_000, "Resto Padang")], [e(1, 10, -184_000, "Dinner")]).rows, [["close", [1]]]); // digits swapped
  assert.deepEqual(run([row(10, -52_350, "Warung Sederhana")], [e(1, 10, -50_000, "Warung")]).rows, [["close", [1]]]); // rounded, but the same name
  assert.deepEqual(run([row(10, -52_350, "Warung Sederhana")], [e(1, 10, -50_000, "Taxi")]).rows, [["new", []]]);
});

test("what you logged that the bank doesn't show, only for days the list covers", () => {
  const list = [row(12, -10_000), row(10, -11_000), row(8, -12_000)];
  const mine = [e(1, 12, -10_000), e(2, 10, -11_000), e(3, 8, -12_000), e(4, 11, -99_000), e(5, 8, -77_000), e(6, 13, -66_000), e(7, 5, -55_000)];
  assert.deepEqual(run(list, mine).only, [4]); // the 8th could go on below the picture, and the 12th above it
  assert.deepEqual(matchList([row(20, -10_000), ...list], movements([...mine, e(8, 20, -44_000)], 1), null, d(20)).only.map((x) => x.entry.id), [4, 6, 8]); // from the top: today is in it
});

test("before you started keeping track of this account", () => {
  assert.deepEqual(run([row(10, -10_000), row(5, -11_000), row(4, -12_000)], [], d(5)).rows, [["new", []], ["start", []], ["before", []]]);
});

test("interest: small amounts every day, logged once in a while as one", () => {
  const list = [row(10, 251, "Bunga"), row(9, 248, "Bunga Tabungan"), row(8, 246, "Interest"), row(9, -15_000)];
  assert.deepEqual(run(list, [e(1, 8, 1_730, "Interest Main Bank")]).rows, [["new", []], ["new", []], ["logged", []], ["new", []]]);
  assert.deepEqual(run(list, [e(1, 8, 1_730, "Interest Main Bank")]).only, []);
});

test("an unknown day matches on the amount alone, if it was lately", () => {
  assert.deepEqual(run([row(null, -25_000), row(12, -9_000)], [e(1, 14, -25_000)]).rows, [["logged", [1]], ["new", []]]);
  assert.deepEqual(run([row(null, -25_000), row(12, -9_000)], [e(1, 2, -25_000)]).rows[0], ["new", []]);
});

test("which account the list is from: its name on the screen, or where the amounts fit", () => {
  const entries = [e(1, 10, -25_000, "A", { account_id: 2 }), e(2, 9, -18_000, "B", { account_id: 2 }), e(3, 10, -30_000, "C")];
  assert.equal(pickAccount([row(10, -25_000), row(9, -18_000)], "Riwayat Transaksi", entries, accounts, 1, d(20)), 2);
  assert.equal(pickAccount([row(10, -1), row(9, -2)], "GoPay Riwayat", entries, accounts, 1, d(20)), 2);
  assert.equal(pickAccount([row(10, -1), row(9, -2)], "Riwayat", entries, accounts, 1, d(20)), 1); // no idea: the usual one
});

const memory = buildMemory([e(1, 1, -20_000, "Kopken"), e(2, 2, -30_000, "Maksi"), e(3, 3, -9_000, "Taxi", { category_id: 5 })], new Set([3]));
const suggest = (r: Partial<Seen>, names = new Map<string, { item: string; category_id: number | null }>()) => suggestRow({ ...row(10, -20_000), ...r }, { account: accounts[0], accounts, categories, memory, names, user: "vin", today: d(20) });

test("what to call something new: the name you gave it before, or a guess at the category", () => {
  assert.deepEqual(suggest({ name: "Laundry Kilat" }), { item: "Laundry Kilat", category_id: 3, sure: true, other: null, own: false });
  assert.deepEqual(suggest({ name: "Zzz Qqq" }), { item: "Zzz Qqq", category_id: 2, sure: false, other: null, own: false });
  const names = new Map([[bankKey("KOPI KENANGAN - AEON 12"), { item: "Kopken", category_id: 2 }]]);
  assert.deepEqual(suggest({ name: "Kopi Kenangan - Aeon 47" }, names), { item: "Kopken", category_id: 2, sure: true, other: null, own: false }); // the number is the till
  assert.deepEqual(suggest({ name: "Budi Santoso", text: "Transfer Masuk BUDI SANTOSO", amount: 50_000 }), { item: "Budi Santoso", category_id: 1, sure: false, other: null, own: false });
  assert.deepEqual(suggest({ name: "Bunga Tabungan", text: "Bunga Tabungan", amount: 251 }), { item: "Interest Main Bank", category_id: 1, sure: true, other: null, own: false });
});

test("money between your own accounts isn't spending", () => {
  assert.deepEqual([suggest({ name: "Top Up GoPay", text: "Top Up GoPay 0812****1234" }).other, suggest({ name: "Budi", text: "Transfer Masuk BUDI - BANK GOPAY", amount: 5_000 }).other], [2, 2]);
  assert.equal(suggest({ name: "Toko Abc", text: "Pembayaran QRIS GOPAY TOKO ABC" }).other, null); // paid with a GoPay QR code
  assert.equal(suggest({ name: "Beans", text: "Transfer ke BEANS" }).other, null); // a points wallet
  assert.equal(suggest({ name: "Vin W", text: "Transfer Masuk VIN W - BCA", amount: 5_000 }).own, true); // your own name: from another bank of yours?
});

test("days of interest become one entry", () => {
  const rows = [row(10, 251, "Bunga"), row(10, -15_000, "Laundry Kilat"), row(9, 248, "Bunga"), row(8, 246, "Bunga")];
  const ctx = { account: accounts[0], accounts, categories, memory, names: new Map(), user: "vin", today: d(20) };
  const list = drafts(rows, matchList(rows, [], null, d(20)).rows, ctx);
  assert.deepEqual(list.map((x) => [x.rows, x.item, x.amount, x.date, x.state]), [[[0, 2, 3], "Interest Main Bank", 745, d(10), "new"], [[1], "Laundry Kilat", -15_000, d(10), "new"]]);
});

test("a second picture that overlaps the first only adds what's new", () => {
  const a = [row(10, -5_000, "Parkir", { time: "19:02" }), row(10, -5_000, "Parkir", { time: "19:02" }), row(9, -20_000, "Kopi", { time: "08:10" })];
  const b = [row(9, -20_000, "KOPI", { time: "08:10" }), row(8, -30_000, "Bakmi", { time: "12:00" })];
  assert.deepEqual(mergeRows(a, b).map((r) => r.amount), [-5_000, -5_000, -20_000, -30_000]);
  assert.deepEqual(mergeRows(b, a).map((r) => r.amount), [-5_000, -5_000, -20_000, -30_000]); // in the order of the days, whichever came first
  assert.equal(mergeRows(a, a).length, 3);
  // cut off at the bottom of the first picture: no time, and the day of the one above it
  const cut = mergeRows([row(10, -9_000, "Taxi", { time: "20:00" }), row(10, -20_000, "Kopi Senja")], [row(9, -20_000, "Kopi Senja", { time: "08:10" })]);
  assert.deepEqual(cut.map((r) => [r.amount, r.date]), [[-9_000, d(10)], [-20_000, d(9)]]);
  // a list that never says the time: two of the same on one day stay two
  assert.equal(mergeRows([row(10, -5_000, "Parkir"), row(10, -5_000, "Parkir")], [row(10, -5_000, "Parkir"), row(9, -5_000, "Parkir")]).length, 3);
});
