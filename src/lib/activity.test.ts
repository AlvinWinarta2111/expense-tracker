import assert from "node:assert/strict";
import { test } from "node:test";
import { balanceAfter, filterEntries, splitBills, toActivity } from "./activity.ts";
import { toCsv } from "./export.ts";
import { entry } from "./testing.ts";

const T = { category_id: 8, category_name: "Transfer", kind: "transfer" as const };
const OWED = 99;
const splitBill = [
  entry({ id: 1, item: "Dinner", entry_date: "2026-03-10", amount: -88_000, link_id: "a", note: "birthday" }),
  entry({ id: 2, ...T, item: "Paid for Budi · Dinner", entry_date: "2026-03-10", amount: -77_000, link_id: "a", counterparty: "Budi" }),
  entry({ id: 3, ...T, item: "Paid for Budi · Dinner", entry_date: "2026-03-10", amount: 77_000, link_id: "a", counterparty: "Budi", account_id: OWED }),
];

test("a split bill is one line with your friends' parts on it", () => {
  const [day] = toActivity(splitBill, [OWED]);
  assert.equal(day.rows.length, 1);
  const [r] = day.rows;
  assert.deepEqual([r.entry.id, r.title, r.amount, r.tone, r.locked], [1, "Dinner", -88_000, "out", null]);
  assert.deepEqual(r.shares, [{ name: "Budi", amount: 77_000 }]);
  assert.equal(day.spent, 88_000);
});

test("a split bill paid partly with points: friends' parts sit on the row paid from the account", () => {
  const rows = [
    entry({ id: 1, item: "Dinner", amount: -0, link_id: "a", account_id: 1 }), // my cash part is 0, the row is kept
    entry({ id: 2, ...T, item: "Paid for Budi · Dinner", amount: -80_000, link_id: "a", counterparty: "Budi", account_id: 1 }),
    entry({ id: 3, ...T, item: "Paid for Budi · Dinner", amount: 80_000, link_id: "a", counterparty: "Budi", account_id: OWED }),
    entry({ id: 4, item: "Dinner", amount: -20_000, link_id: "a", account_id: 7, note: "paid with points" }),
  ];
  const s = splitBills(rows);
  assert.deepEqual([[...s.shares.keys()], [...s.otherRows]], [[1], [4]]);
  assert.deepEqual(toActivity(rows, [OWED])[0].rows.map((r) => [r.entry.id, r.shares.length, r.splittable]), [[4, 0, false], [1, 1, true]]);
  // before anyone is on the bill, the points part can't start a split either
  const plain = [entry({ id: 1, item: "Dinner", link_id: "b" }), entry({ id: 2, item: "Dinner", link_id: "b", account_id: 7 })];
  assert.deepEqual(toActivity(plain, [OWED])[0].rows.map((r) => [r.entry.id, r.splittable]), [[2, false], [1, true]]);
});

test("deleting says exactly what goes along, even when that's in another list", () => {
  const all = [
    entry({ ...T, id: 1, item: "Transfer · Bank → Wallet", amount: -100_000, link_id: "x" }),
    entry({ ...T, id: 2, item: "Transfer · Bank → Wallet", amount: 100_000, link_id: "x", account_id: 2 }),
    entry({ id: 3, item: "Taxi", amount: -100_000, link_id: "x", account_id: 2 }),
    entry({ id: 4, ...T, item: "Paid for Budi · Taxi", amount: -40_000, link_id: "x", counterparty: "Budi", account_id: 2 }),
    entry({ id: 5, ...T, item: "Paid for Budi · Taxi", amount: 40_000, link_id: "x", counterparty: "Budi", account_id: OWED }),
  ];
  const rows = toActivity(all, [OWED])[0].rows;
  assert.deepEqual(rows.map((r) => [r.title, r.goesToo.map((g) => [g.title, g.amount])]), [["Taxi", [["Bank → Wallet", 100_000]]], ["Bank → Wallet", [["Taxi", 100_000], ["Budi's part", 40_000]]]]);
  const onlyTransfers = toActivity(filterEntries(all, { type: "transfer" }), [OWED], all)[0].rows;
  assert.deepEqual(onlyTransfers[0].goesToo.map((g) => g.title), ["Taxi", "Budi's part"]);
});

test("transfers show once, from the account the money left, and don't count as spent", () => {
  const [day] = toActivity([
    entry({ ...T, item: "Transfer · Bank → Wallet", amount: -50_000, link_id: "t", account_id: 1 }),
    entry({ ...T, item: "Transfer · Bank → Wallet", amount: 50_000, link_id: "t", account_id: 2 }),
    entry({ ...T, item: "Balance adjustment · Bank", amount: 12_000, link_id: "u", account_id: 1 }),
  ], [OWED]);
  assert.deepEqual(day.rows.map((r) => [r.title, r.amount, r.tone]), [["Balance adjustment · Bank", 12_000, "move"], ["Bank → Wallet", 50_000, "move"]]);
  assert.equal(day.spent, 0);
  assert.ok(day.rows.every((r) => r.locked));
});

test("a friend paying back shows once, with where the money went", () => {
  const [day] = toActivity([
    entry({ ...T, item: "Settle up · Budi → Bank", amount: -70_000, link_id: "s", account_id: OWED, counterparty: "Budi" }),
    entry({ ...T, item: "Settle up · Budi → Bank", amount: 70_000, link_id: "s", account_id: 1, counterparty: "Budi" }),
    entry({ item: "Let go · Budi", amount: -7_000, link_id: "s", account_id: OWED, counterparty: "Budi" }),
  ], [OWED]);
  assert.deepEqual(day.rows.map((r) => [r.title, r.amount, r.tone]), [["Let go · Budi", -7_000, "out"], ["Budi paid you back", 70_000, "move"]]);
  assert.match(day.rows[0].locked!, /settling up with Budi/);
  assert.equal(day.spent, 7_000);
});

test("dinas: tags say whether the office paid, and the payout itself is locked", () => {
  const days = toActivity([
    entry({ id: 1, item: "Taxi", entry_date: "2026-03-03", reimbursable: true }),
    entry({ id: 2, item: "Taxi", entry_date: "2026-03-04", reimbursable: true, reimbursed_by: "p" }),
    entry({ id: 3, item: "Paid back by office · Transport", entry_date: "2026-04-02", budget_date: "2026-03-04", amount: 10_000, link_id: "p" }),
  ], [OWED]);
  assert.deepEqual(days.map((d) => [d.date, d.rows[0].tags]), [["2026-04-02", ["Counts in Mar 2026"]], ["2026-03-04", ["Dinas · paid back"]], ["2026-03-03", ["Dinas · awaiting"]]]);
  assert.match(days[0].rows[0].locked!, /office payout/);
  // also when only the payout's month is listed
  const all = [entry({ reimbursable: true, reimbursed_by: "p" }), entry({ id: 3, entry_date: "2026-04-02", amount: 10_000, link_id: "p" })];
  assert.match(toActivity(filterEntries(all, { month: "2026-04" }), [], all)[0].rows[0].locked!, /office payout/);
  assert.equal(days[0].spent, 0); // money coming back isn't spending
  assert.equal(days[1].rows[0].locked, null);
});

test("newest day first, newest entry first within a day", () => {
  const days = toActivity([entry({ id: 5, entry_date: "2026-03-01" }), entry({ id: 6, entry_date: "2026-03-02" }), entry({ id: 7, entry_date: "2026-03-02" })], []);
  assert.deepEqual(days.map((d) => d.rows.map((r) => r.entry.id)), [[7, 6], [5]]);
});

test("search looks through every month, in item, note, category, account and friend", () => {
  const all = [...splitBill, entry({ id: 9, item: "Coffee", entry_date: "2025-12-01", note: "with Budi", account_name: "Wallet", account_id: 2 })];
  const ids = (f: Parameters<typeof filterEntries>[1]) => filterEntries(all, f).map((e) => e.id);
  assert.deepEqual(ids({ q: "budi" }), [1, 2, 3, 9]); // the bill comes along with the friend's part
  assert.deepEqual(ids({ q: "  BIRTH " }), [1, 2, 3]);
  assert.deepEqual(ids({ q: "wallet" }), [9]);
  assert.deepEqual(ids({ q: "77.000" }), [1, 2, 3]); // amounts too
  assert.deepEqual(ids({ month: "2026-03" }), [1, 2, 3]);
  assert.deepEqual(ids({ account: 2 }), [9]);
  assert.deepEqual(ids({ type: "expense" }), [1, 2, 3, 9]);
  assert.deepEqual(ids({ type: "transfer" }), []);
  assert.deepEqual(ids({ q: "budi", month: "2025-12" }), [9]);
});

test("csv: quotes, commas and line breaks survive, amounts stay plain numbers", () => {
  const csv = toCsv([entry({ id: 1, item: 'Say "hi", ok', note: "two\nlines", amount: -48_164 }), splitBill[1]]);
  const [head, first] = csv.split("\r\n");
  assert.equal(head, "\uFEFFDate,Item,Category,Type,Amount,Account,Note,Friend,Dinas,Counts in,Group,ID");
  assert.equal(first, '2026-03-10,"Say ""hi"", ok",Food,Expense,-48164,Bank,"two\nlines",,,2026-03,,1');
  assert.match(csv, /Paid for Budi · Dinner,Transfer,Transfer,-77000,Bank,,Budi,,2026-03,a,2/);
});

test("the balance after each line, like on a bank statement", () => {
  const rows = [entry({ ...T, id: 20, item: "Starting balance · Bank", entry_date: "2026-03-01", amount: 500_000, link_id: "o" }), ...splitBill, entry({ id: 4, entry_date: "2026-03-10", amount: -10_000 }), entry({ id: 5, entry_date: "2026-03-09", amount: -5_000 }), entry({ id: 6, entry_date: "2026-03-11", amount: -1_000, account_id: 2 })];
  // the split bill (88.000 mine, 77.000 Budi's) left the bank as one payment of 165.000
  assert.deepEqual(balanceAfter(rows, 1), { 20: 500_000, 5: 495_000, 1: 330_000, 4: 320_000 });
});

test("a friend paid for it: your spending, tagged and locked, no money moved", () => {
  const [day] = toActivity([entry({ item: "Uena", amount: -43_000, account_id: OWED, counterparty: "Alfi", note: "paid by Alfi" })], [OWED]);
  assert.deepEqual(day.rows.map((r) => [r.title, r.amount, r.tone, r.tags]), [["Uena", -43_000, "out", ["Paid by Alfi"]]]);
  assert.match(day.rows[0].locked!, /Alfi paid for this/);
  assert.equal(day.spent, 43_000);
});
