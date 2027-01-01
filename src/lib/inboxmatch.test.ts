import { test } from "node:test";
import assert from "node:assert/strict";
import { accountFor, draftFor, jakartaDate, loggedFor, owing, samePerson, twinsOf, type Ctx, type InboxItem, type Logged } from "./inboxmatch.ts";
import type { Account, Category } from "./types.ts";

const acc = (id: number, name: string, kind: Account["kind"] = "bank"): Account => ({ id, user_id: "u", name, kind, archived: false, sort_order: id });
const ACCOUNTS = [acc(1, "Payroll"), acc(3, "Octo Savers"), acc(4, "Octo Pay", "ewallet"), acc(6, "Gopay", "ewallet"), acc(7, "Shopee Pay", "ewallet"), acc(9, "Seabank"), acc(11, "F&B", "points"), acc(12, "Owed to me", "receivable")];
const cat = (id: number, name: string, is_income = false, kind: Category["kind"] = "normal"): Category => ({ id, name, is_income, color: "#000", archived: kind !== "normal", sort_order: id, kind });
const CATEGORIES = [cat(1, "Income", true), cat(2, "Food & Beverages"), cat(5, "Transport"), cat(8, "Transfer", false, "transfer")];

const item = (over: Partial<InboxItem>): InboxItem => ({
  id: 1, source: "email", occurred_at: "2027-01-01T17:12:00+07:00", app: "CIMB Niaga", text: "", kind: "expense", amount: 10_000, fee: 0,
  from_hint: null, to_hint: null, item: "Something", note: "", status: "new", entry_ids: [], ...over,
});
const ctx = (over: Partial<Ctx> = {}): Ctx => ({ accounts: ACCOUNTS, categories: CATEGORIES, learned: new Map(), names: new Map(), owing: [], ...over });

test("a hint becomes an account only when it's clear which one", () => {
  const none = new Map<string, number>();
  assert.equal(accountFor("Seabank", ACCOUNTS, none), 9);
  assert.equal(accountFor("GoPay", ACCOUNTS, none), 6);
  assert.equal(accountFor("Gojek", ACCOUNTS, none), 6);
  assert.equal(accountFor("Shopee", ACCOUNTS, none), 7);
  assert.equal(accountFor("CIMB ••••4321", ACCOUNTS, none), null); // you have two CIMB accounts: pick it once
  assert.equal(accountFor("Octo", ACCOUNTS, none), null); // fits both
  assert.equal(accountFor("Owed", ACCOUNTS, none), null); // never the hidden one
  assert.equal(accountFor("FB", ACCOUNTS, none), null); // too short to mean anything
  assert.equal(accountFor(null, ACCOUNTS, none), null);
  // what you picked last time wins, whatever the name says
  assert.equal(accountFor("CIMB ••••4321", ACCOUNTS, new Map([["cimb ••••4321", 4]])), 4);
  assert.equal(accountFor("Seabank", ACCOUNTS, new Map([["seabank", 99]])), 9); // an account that's gone: back to the name
});

test("a GoPay top-up from CIMB: the OCTO account once you've picked it, and GoPay", () => {
  const topup = item({ kind: "transfer", amount: 150_000, from_hint: "CIMB ••••4321", to_hint: "GoPay", item: "Top up GoPay" });
  assert.deepEqual(draftFor(topup, ctx()), { out: true, account: null, to: "a6", amount: 150_000, item: "Top up GoPay", date: "2027-01-01", note: "" });
  assert.equal(draftFor(topup, ctx({ learned: new Map([["cimb ••••4321", 4]]) })).account, 4);
  // from and to can't be the same account
  assert.equal(draftFor(item({ kind: "transfer", from_hint: "Gopay", to_hint: "GoPay" }), ctx()).to, "");
});

test("spending: the account from the hint, the name and category you gave this shop before, and a fee on top", () => {
  const kfc = item({ kind: "expense", amount: 64_600, from_hint: "CIMB ••••4321", item: "KFC" });
  assert.deepEqual(draftFor(kfc, ctx()), { out: true, account: null, to: "", amount: 64_600, item: "KFC", date: "2027-01-01", note: "" });
  const known = draftFor(kfc, ctx({ learned: new Map([["cimb ••••4321", 4]]), names: new Map([["kfc", { item: "KFC lunch", category_id: 2 }]]) }));
  assert.deepEqual([known.account, known.to, known.item], [4, "c2", "KFC lunch"]);
  // a category that's archived or a system one isn't offered
  assert.equal(draftFor(kfc, ctx({ names: new Map([["kfc", { item: "KFC", category_id: 8 }]]) })).to, "");
  const sent = draftFor(item({ kind: "expense", amount: 100_000, fee: 2_500, item: "Transfer to Budi" }), ctx());
  assert.deepEqual([sent.amount, sent.note], [102_500, "incl. Rp 2.500 fee"]);
  // a card payment in dollars waits for the amount
  assert.equal(draftFor(item({ kind: "expense", amount: null, fee: 0 }), ctx()).amount, null);
});

test("money in: your only income category, or a friend paying you back", () => {
  const got = item({ kind: "income", amount: 40_000, from_hint: "Siti Aminah", to_hint: "Seabank", item: "From Siti Aminah" });
  assert.deepEqual(draftFor(got, ctx()), { out: false, account: 9, to: "c1", amount: 40_000, item: "From Siti Aminah", date: "2027-01-01", note: "" });
  assert.equal(draftFor(got, ctx({ owing: [{ name: "Siti", owed: 40_000 }] })).to, "p:Siti");
  assert.equal(draftFor(got, ctx({ owing: [{ name: "Budi", owed: 40_000 }] })).to, "c1");
  // two income categories: you pick
  assert.equal(draftFor(got, ctx({ categories: [...CATEGORIES, cat(10, "Side job", true)] })).to, "");
});

test("the day is Jakarta's, also late in the evening", () => {
  assert.equal(jakartaDate("2027-01-01T16:59:00Z"), "2027-01-01");
  assert.equal(jakartaDate("2027-01-01T17:01:00Z"), "2027-01-02");
  assert.equal(draftFor(item({ occurred_at: "2026-12-31T18:30:00Z" }), ctx()).date, "2027-01-01");
});

test("the same money twice: same amount within 15 minutes", () => {
  const email = item({ id: 1, amount: 1_335_000, occurred_at: "2026-12-30T13:17:16+07:00" });
  const phone = item({ id: 2, source: "phone", amount: 1_335_000, occurred_at: "2026-12-30T13:16:40+07:00" });
  const later = item({ id: 3, amount: 1_335_000, occurred_at: "2026-12-30T15:00:00+07:00" });
  const other = item({ id: 4, amount: 50_000, occurred_at: "2026-12-30T13:17:00+07:00" });
  const t = twinsOf([email, phone, later, other]);
  assert.deepEqual(t.get(1)?.map((x) => x.id), [2]);
  assert.deepEqual(t.get(2)?.map((x) => x.id), [1]);
  assert.equal(t.has(3), false);
  assert.equal(t.has(4), false);
});

test("logged already: same amount, a day either side, same kind of movement", () => {
  const E = (id: number, amount: number, entry_date: string, category_id: number): Logged => ({ id, item: `e${id}`, amount, entry_date, account_id: 4, category_id });
  const entries = [E(1, -150_000, "2027-01-01", 8), E(2, 150_000, "2027-01-01", 8), E(3, -150_000, "2027-01-01", 5), E(4, -150_000, "2027-01-03", 8), E(5, 40_000, "2026-12-31", 1)];
  const ids = (xs: Logged[]) => xs.map((x) => x.id);
  assert.deepEqual(ids(loggedFor(item({ kind: "transfer", amount: 150_000 }), entries, [8])), [1, 2]);
  assert.deepEqual(ids(loggedFor(item({ kind: "expense", amount: 150_000 }), entries, [8])), [3]);
  assert.deepEqual(ids(loggedFor(item({ kind: "income", amount: 40_000 }), entries, [8])), [5]);
  assert.deepEqual(ids(loggedFor(item({ kind: "expense", amount: 147_500, fee: 2_500 }), entries, [8])), [3]); // logged with the fee in it
  assert.deepEqual(ids(loggedFor(item({ kind: "expense", amount: null }), entries, [8])), []);
});

test("who owes you, and who sent it", () => {
  assert.deepEqual(owing([{ amount: 50_000, counterparty: "Budi" }, { amount: -20_000, counterparty: "budi " }, { amount: 30_000, counterparty: "Alfi" }, { amount: -30_000, counterparty: "Alfi" }, { amount: 5_000, counterparty: null }]),
    [{ name: "Budi", owed: 30_000 }]);
  assert.equal(samePerson("Siti", "Siti Aminah"), true);
  assert.equal(samePerson("siti aminah", "Siti Aminah"), true);
  assert.equal(samePerson("Alfi", "Alfiansyah Putra"), false);
  assert.equal(samePerson("Budi", null), false);
});
