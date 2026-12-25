import assert from "node:assert/strict";
import { test } from "node:test";
import { checkedText, findClues, lastChecks, slip, unchecked } from "./gap.ts";
import { entry } from "./testing.ts";
import type { Account, Entry } from "./types.ts";

const acc = (id: number, name: string, kind: Account["kind"] = "bank"): Account => ({ id, user_id: "u", name, kind, archived: false, sort_order: id });
const [bank, wallet, second, owed] = [acc(1, "Bank"), acc(2, "Wallet", "ewallet"), acc(3, "Second"), acc(9, "Owed to me", "receivable")];
const accounts = [bank, wallet, second, owed];
const T = { kind: "transfer" as const, category_id: 8, category_name: "Transfer" };
const at = (day: number, hour = 12) => `2026-03-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00+00:00`;
const e = (day: number, item: string, amount: number, more: Partial<Entry> = {}) => entry({ entry_date: `2026-03-${String(day).padStart(2, "0")}`, created_at: at(day), item, amount, ...more });
const start = e(1, "Starting balance · Bank", 3_000_000, { ...T, note: "opening balance", link_id: "s" });
const some = [start, e(8, "Naspad", -25_000), e(9, "Kopi", -18_000), e(10, "Dinner", -184_661), e(11, "Snack", -40_000, { account_id: 2 })];
const clues = (gap: number, entries: Entry[], o: { a?: Account; since?: string | null; others?: { id: number; gap: number }[] } = {}) =>
  findClues({ account: o.a ?? bank, gap, since: o.since === undefined ? at(5) : o.since, others: o.others ?? [], entries, accounts, today: "2026-03-20", fmt: (n) => String(n), day: (d) => d.slice(8) });
const short = (list: ReturnType<typeof findClues>) => list.map((c) => [c.title, c.fix.do]);

test("when a balance was last right: a check, a correction or the starting balance", () => {
  const rows = [start, e(4, "Balance adjustment · Bank", 500, { ...T, note: "balance adjustment", link_id: "x" }), e(2, "Starting balance · Wallet", 0, { ...T, account_id: 2, link_id: "y" }), e(6, "Bank → Wallet", -5_000, { ...T, link_id: "z" })];
  const last = lastChecks(rows, []);
  assert.deepEqual([...last], [[1, { at: at(4), apart: 0, how: "corrected" }], [2, { at: at(2), apart: 0, how: "started" }]]);
  assert.deepEqual(lastChecks(rows, [{ account_id: 1, checked_at: at(7), apart: 2_000 }, { account_id: 1, checked_at: at(3), apart: 0 }]).get(1), { at: at(7), apart: 2_000, how: "checked" });
});

test("a typing slip: a zero too many or too few, or two digits swapped", () => {
  assert.deepEqual([slip(250_000, 25_000), slip(25_000, 250_000), slip(16, 16_000)], ["zero", "zero", "zero"]);
  assert.deepEqual([slip(184_661, 148_661), slip(37_163, 37_613), slip(21_000, 12_000)], ["swap", "swap", "swap"]);
  for (const [a, b] of [[25_000, 28_000], [184_661, 146_861], [25_000, 25_000], [1_000, 0], [12_000, 1_200_001]]) assert.equal(slip(a, b), null, `${a} ${b}`);
});

test("the bank has more: an expense that is exactly the difference", () => {
  const [c, ...rest] = clues(25_000, some);
  assert.deepEqual([c.title, c.why, c.fix, rest], ["Naspad, 08, 25000", "Exactly the difference. Paid some other way, or not at all?", { do: "move", id: some[1].id, to: null }, []]);
  assert.deepEqual(clues(25_000, some, { since: at(9) }), []); // logged before the last check, so it was right then
});

test("the bank has more: logged twice", () => {
  const twice = [...some, e(9, "naspad ", -25_000)];
  assert.deepEqual(clues(25_000, twice).map((c) => [c.title, c.fix]), [["naspad, 09, 25000", { do: "delete", id: twice.at(-1)!.id }]]);
});

test("another account is off by the same amount the other way: it was paid from there", () => {
  const [c, ...rest] = clues(25_000, some, { others: [{ id: 2, gap: -25_000 }] });
  assert.deepEqual([c.title, c.fix, rest], ["Naspad, 08, 25000", { do: "move", id: some[1].id, to: 2 }, []]);
  assert.match(c.why, /Wallet is short by exactly this/);
  // seen from the other side
  assert.deepEqual(clues(-25_000, some, { a: wallet, others: [{ id: 1, gap: 25_000 }] }).map((x) => x.fix), [{ do: "move", id: some[1].id, to: 2 }]);
  // nothing with that amount: money moved between the two
  assert.deepEqual(clues(120_000, some, { others: [{ id: 3, gap: -120_000 }] }).map((x) => x.fix), [{ do: "transfer", from: 3, to: 1, amount: 120_000 }]);
  assert.deepEqual(clues(-120_000, some, { a: second, others: [{ id: 1, gap: 120_000 }] }).map((x) => x.fix), [{ do: "transfer", from: 3, to: 1, amount: 120_000 }]);
});

test("the bank has less: it's logged on another account", () => {
  assert.deepEqual(clues(-40_000, some).map((c) => [c.title, c.fix]), [["Snack, 11, 40000", { do: "move", id: some[4].id, to: 1 }]]);
});

test("typing slips are offered with the amount that fits", () => {
  assert.deepEqual(clues(36_000, some).map((c) => [c.title, c.fix]), [["Dinner, 10, 184661", { do: "amount", id: some[3].id, amount: -148_661 }]]);
  assert.deepEqual(clues(-162_000, some).map((c) => c.fix), [{ do: "amount", id: some[2].id, amount: -180_000 }]); // 18.000 was 180.000
  // a swap that fits many entries says nothing
  assert.deepEqual(clues(9_000, [start, ...[21, 32, 43, 54].map((n, i) => e(8 + i, `Item ${n}`, -n * 1_000))]), []);
});

test("what you usually buy for exactly that, and haven't logged since", () => {
  const music = [e(1, "Music", -29_900), e(2, "Music", -29_900), e(3, "Music", -29_900)];
  const [c] = clues(-29_900, [...some, ...music]);
  assert.deepEqual([c.title, c.why, c.fix], ["Music, 29900", "You've had this 3 times, last on 03, and not since the last check.", { do: "add", item: "Music", amount: 29_900, category_id: 2, moneyIn: false }]);
  assert.deepEqual(clues(-29_900, [...some, ...music, e(12, "Music", -29_900)]), []);
});

test("fees for moving money, and interest", () => {
  const moves = [6, 7].flatMap((d) => [e(d, "Transfer · Bank → Second", -100_000, { ...T, link_id: `m${d}` }), e(d, "Transfer · Bank → Second", 100_000, { ...T, link_id: `m${d}`, account_id: 3 })]);
  assert.deepEqual(clues(-5_000, [...some, ...moves]).map((c) => [c.title, c.fix.do]), [["Transfer fees, 5000", "add"]]);
  assert.deepEqual(clues(-7_500, [...some, ...moves]), []); // three fees for two transfers
  assert.deepEqual(short(clues(1_420, some)), [["Interest, 1420", "add"]]);
  assert.deepEqual(clues(1_420, some, { a: wallet }), []); // a wallet doesn't pay interest
  assert.deepEqual(clues(90_000, some), []); // too much for interest
});

test("something added by itself had another amount this time", () => {
  const salary = e(15, "Salary", 5_000_000, { is_income: true, note: "recurring", category_id: 1 });
  assert.deepEqual(clues(150_000, [...some, salary]).map((c) => [c.title, c.fix]), [["Salary, 15, 5000000", { do: "amount", id: salary.id, amount: 5_150_000 }]]);
});

test("someone paid you back", () => {
  const debt = [e(7, "Dinner", -50_000, { link_id: "d" }), e(7, "Paid for Budi · Dinner", -60_000, { ...T, link_id: "d", counterparty: "Budi" }), e(7, "Paid for Budi · Dinner", 60_000, { ...T, link_id: "d", counterparty: "Budi", account_id: 9 })];
  assert.deepEqual(short(clues(60_000, [...some, ...debt]))[0], ["Did Budi pay you back?", "open"]);
  const office = [e(7, "Taxi", -180_000, { reimbursable: true }), e(8, "Taxi", -190_000, { reimbursable: true })];
  assert.deepEqual(short(clues(450_000, [...some, ...office])), [["Did the office pay?", "open"]]); // 370.000 and an allowance
});

test("linked entries aren't moved or changed on their own", () => {
  const bill = e(8, "Dinner", -25_000, { link_id: "c" }); // with cashback, for example
  assert.deepEqual(clues(25_000, [start, bill]).map((c) => c.fix), [{ do: "open", href: "/entries?q=Dinner&account=1" }]);
});

test("they agree, or there's nothing to go on", () => {
  assert.deepEqual(clues(0, some), []);
  assert.deepEqual(clues(11_350, some), []);
  assert.deepEqual(clues(-11_350, some), []);
});

test("when it was checked, in words", () => {
  const text = (on: string, apart = 0, how: "checked" | "started" = "checked") => checkedText({ at: "", on, apart, how }, "2026-03-20", (n) => `Rp ${n}`, (d) => d.slice(5));
  assert.deepEqual([text("2026-03-20"), text("2026-03-19"), text("2026-03-15"), text("2026-03-01")], ["checked today", "checked yesterday", "checked 5 days ago", "checked on 03-01"]);
  assert.deepEqual([text("2026-03-19", -25), text("2026-03-19", 0, "started"), checkedText(undefined, "2026-03-20", String, String)], ["Rp 25 apart yesterday", "not checked yet", "not checked yet"]);
  const last = new Map([[1, { at: "", on: "2026-03-13", apart: 0, how: "checked" as const }], [2, { at: "", on: "2026-03-12", apart: 0, how: "checked" as const }], [3, { at: "", on: "2026-03-20", apart: 5, how: "checked" as const }]]);
  assert.deepEqual(unchecked([1, 2, 3, 4], last, "2026-03-20"), [2, 3, 4]);
});
