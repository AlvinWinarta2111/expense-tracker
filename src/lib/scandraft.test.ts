import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bill } from "./bill.ts";
import { scanFields } from "./scandraft.ts";
import type { Account, Category } from "./types.ts";

const acc = (id: number, name: string, kind: Account["kind"]): Account => ({ id, user_id: "u", name, kind, archived: false, sort_order: id });
const cat = (id: number, name: string, is_income = false): Category => ({ id, name, is_income, color: "", archived: false, sort_order: id });
const ctx = {
  today: "2026-12-25",
  accounts: [acc(1, "Bank Satu", "bank"), acc(2, "Shopee Pay", "ewallet"), acc(3, "Kopi", "points"), acc(9, "Owed to me", "receivable")],
  categories: [cat(1, "Income", true), cat(2, "Food & Beverages"), cat(4, "Shopping"), cat(7, "Date")],
  context: { people: [], memory: [{ key: "tori no kaze", item: "Tori no Kaze", category_id: 7, account_id: 1, last: 210_000, count: 2 }], defaultAccountId: 2, receiveAccountId: 1 },
};
const bill = (o: Partial<Bill>): Bill => ({ merchant: "", date: null, items: [], extra: 0, total: 50_000, totalSure: true, off: 0, paidWith: null, ...o });
const item = (name: string) => ({ name, qty: 1, amount: 10_000, sure: true, rows: [] });

test("a shop you've been to brings back its category and account", () => {
  assert.deepEqual(scanFields(bill({ merchant: "Tori No Kaze", date: "2026-12-20" }), ctx), { item: "Tori no Kaze", amount: 50_000, date: "2026-12-20", category_id: 7, account_id: 1 });
});

test("a new shop goes by its dishes, and by how the bill was paid", () => {
  const f = scanFields(bill({ merchant: "Saung Lampion", items: [item("Sop Buntut"), item("Nasi Goreng Kampung")], paidWith: "ShopeePay 50.000" }), ctx);
  assert.deepEqual(f, { item: "Saung Lampion", amount: 50_000, date: "2026-12-25", category_id: 2, account_id: 2 });
});

test("nothing to go by: the form's own defaults stay", () => {
  assert.deepEqual(scanFields(bill({ items: [item("Xyz")], paidWith: "VISA ****4821" }), ctx), { item: "Bill", amount: 50_000, date: "2026-12-25" });
});
