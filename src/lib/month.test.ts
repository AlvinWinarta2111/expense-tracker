import assert from "node:assert/strict";
import { test } from "node:test";
import { accountBalances, monthStats, spendingByCategory } from "./stats.ts";
import { comparable, dueDay, leftToSpend, paceSeries, stillToCome, untilPayday } from "./month.ts";
import { entry } from "./testing.ts";
import type { Account } from "./types.ts";

const bank: Account = { id: 1, user_id: "u", name: "Bank", kind: "bank", archived: false, sort_order: 0 };
const taxi = { category_id: 5, category_name: "Transport" };
const income = { category_id: 1, category_name: "Income", is_income: true };

test("a payback received next month gives the trip's month its budget back", () => {
  const e = [
    entry({ ...taxi, entry_date: "2026-03-20", amount: -150_000, reimbursable: true, reimbursed_by: "p" }),
    entry({ ...taxi, entry_date: "2026-03-25", amount: -60_000 }),
    entry({ ...taxi, entry_date: "2026-04-02", amount: -20_000 }),
    entry({ ...taxi, entry_date: "2026-04-08", budget_date: "2026-03-20", amount: 150_000, link_id: "p" }),
  ];
  assert.equal(monthStats(e, "2026-03").spent, 60_000);
  assert.equal(monthStats(e, "2026-04").spent, 20_000);
  assert.deepEqual(spendingByCategory(e, "2026-03").map((c) => [c.name, c.total]), [["Transport", 60_000]]);
  // ...but the bank received it in April
  const april = accountBalances(e, [bank], "2026-04").rows[0];
  assert.deepEqual([april.monthIn, april.monthOut, april.balance], [150_000, 20_000, -80_000]);
  assert.equal(accountBalances(e, [bank], "2026-03").rows[0].monthIn, 0);
});

test("getting back more than was spent is not shown as spending", () => {
  const e = [entry({ amount: -20_000 }), entry({ amount: 50_000 }), entry({ ...taxi, amount: -30_000 })];
  const cats = spendingByCategory(e, "2026-03");
  assert.deepEqual(cats.map((c) => [c.name, c.total, c.pct]), [["Transport", 30_000, 100], ["Food", -30_000, 0]]);
  assert.equal(cats.reduce((s, c) => s + c.total, 0), monthStats(e, "2026-03").spent);
});

test("compare with the same point last month, not the whole month", () => {
  const e = [entry({ entry_date: "2026-02-05", amount: -10_000 }), entry({ entry_date: "2026-02-20", amount: -90_000 })];
  assert.equal(monthStats(e, "2026-02", 10).spent, 10_000);
  assert.equal(monthStats(e, "2026-02").spent, 100_000);
});

test("last month only counts as comparable when it was logged from the start", () => {
  assert.equal(comparable([entry({ entry_date: "2026-02-28" })], "2026-02"), false);
  assert.equal(comparable([entry({ entry_date: "2026-02-03" })], "2026-02"), true);
  assert.equal(comparable([entry({ entry_date: "2025-11-20" })], "2026-02"), true);
  assert.equal(comparable([], "2026-02"), false);
});

const budgets = [{ category_id: 2, amount: 600_000 }, { category_id: 5, amount: 400_000 }];

test("left to spend: budgets minus spending, with office money shown separately", () => {
  const e = [
    entry({ entry_date: "2026-03-05", amount: -500_000 }),
    entry({ ...taxi, entry_date: "2026-03-06", amount: -600_000, reimbursable: true }),
    entry({ ...taxi, entry_date: "2026-02-06", amount: -70_000, reimbursable: true }), // last month's trip doesn't help this month
    entry({ category_id: 9, category_name: "No budget", amount: -999_000 }),
  ];
  const l = leftToSpend(e, budgets, "2026-03-22", 0)!;
  assert.deepEqual([l.budget, l.spent, l.left, l.awaiting, l.leftAfter], [1_000_000, 1_100_000, -100_000, 600_000, 500_000]);
  assert.equal(l.daysLeft, 10); // 22..31, today included
  assert.equal(l.perDay, null); // nothing left right now
  assert.equal(l.perDayAfter, 50_000);
});

test("left to spend: bills still to come are set aside before the daily amount", () => {
  const l = leftToSpend([entry({ entry_date: "2026-03-05", amount: -100_000 })], budgets, "2026-03-31", 200_000)!;
  assert.deepEqual([l.left, l.daysLeft, l.perDay], [900_000, 1, 700_000]);
  assert.equal(leftToSpend([], [], "2026-03-31", 0), null); // no budgets set
});

test("recurring money still to come this month", () => {
  const rule = { id: 1, user_id: "u", item: "Salary", category_id: 1, amount: 5_000_000, account_id: 1, to_account_id: null, hour: 15, day_of_month: 31, note: "", payment_method: null, active: true, last_run_month: "2026-01" };
  const rules = [
    rule,
    { ...rule, id: 2, item: "Rent", amount: -900_000, day_of_month: 25 },
    { ...rule, id: 3, item: "Savings", amount: 1_000_000, to_account_id: 2 }, // transfer: not income
    { ...rule, id: 4, item: "Paused", active: false },
    { ...rule, id: 5, item: "Already added", last_run_month: "2026-02" },
  ];
  const s = stillToCome(rules, "2026-02-10");
  assert.deepEqual([s.income, s.bills], [5_000_000, 900_000]);
  assert.deepEqual(s.items.map((i) => [i.item, i.date]), [["Rent", "2026-02-25"], ["Salary", "2026-02-28"]]);
  assert.equal(dueDay({ day_of_month: 31 }, "2026-02"), 28);
});

test("pace: running total per day, stops at today, budget line reaches the full budget", () => {
  const e = [entry({ entry_date: "2026-03-01", amount: -10_000 }), entry({ entry_date: "2026-03-03", amount: -5_000 }), entry({ ...income, entry_date: "2026-03-02", amount: 99_000 }), entry({ entry_date: "2026-02-02", amount: -7_000 })];
  const p = paceSeries(e, 310_000, "2026-03", "2026-03-04");
  assert.equal(p.length, 31);
  assert.deepEqual(p.slice(0, 5).map((x) => x.spent), [10_000, 10_000, 15_000, 15_000, null]);
  assert.equal(p[0].pace, 10_000);
  assert.equal(p[30].pace, 310_000);
  assert.deepEqual([p[0].last, p[1].last, p[30].last], [0, 7_000, null]); // February has 28 days
  assert.equal(paceSeries(e, 310_000, "2026-02", "2026-03-04")[27].spent, 7_000); // a finished month is complete
});

const account = (id: number, name: string, kind: Account["kind"] = "bank"): Account => ({ id, user_id: "u", name, kind, archived: false, sort_order: id });
const mine = [account(1, "Daily"), account(2, "Wallet", "ewallet"), account(3, "Salary"), account(4, "Pot", "savings")];
const salary = { id: 1, user_id: "u", item: "Salary", category_id: 1, amount: 5_000_000, account_id: 3, to_account_id: null, hour: 15, day_of_month: 31, note: "", payment_method: null, active: true, last_run_month: "2026-02" };
const move = { kind: "transfer" as const, category_id: 8, category_name: "Transfer" };
// 1 to 24 March: a balance of 3 million, then 100.000 a day from the daily account
const spent = (extra: Parameters<typeof entry>[0][] = []) => [
  entry({ ...move, item: "Starting balance", entry_date: "2026-03-01", amount: 3_000_000, note: "opening balance", link_id: "o" }),
  ...Array.from({ length: 24 }, (_, i) => entry({ entry_date: `2026-03-${String(i + 1).padStart(2, "0")}`, amount: -100_000 })),
  ...extra.map(entry),
];

test("until payday: what the account you live from can take per day, next to what it usually loses", () => {
  assert.deepEqual(untilPayday(spent(), mine, [salary], "2026-03-25"), { account: "Daily", balance: 600_000, date: "2026-03-31", days: 7, perDay: 85_714, usual: 100_000, dry: "2026-03-31" });
  // with a bit more in it, it lasts
  assert.deepEqual(untilPayday(spent([{ entry_date: "2026-03-20", amount: 400_000, is_income: true }]), mine, [salary], "2026-03-25")?.dry, null);
  // this month's salary is in: the next one is a month away
  assert.equal(untilPayday(spent(), mine, [{ ...salary, last_run_month: "2026-03" }], "2026-03-25")?.date, "2026-04-30");
});

test("until payday: topping up a wallet is money gone, moving it to your savings or being corrected isn't a usual day", () => {
  const legs = (id: number, to: number, amount: number, more = {}) => [{ ...move, entry_date: "2026-03-10", amount: -amount, link_id: `t${id}`, ...more }, { ...move, entry_date: "2026-03-10", amount, link_id: `t${id}`, account_id: to, ...more }];
  const usual = (extra: Parameters<typeof entry>[0][]) => untilPayday(spent(extra), mine, [salary], "2026-03-25")?.usual;
  assert.equal(usual(legs(1, 2, 240_000)), 110_000);
  assert.equal(usual(legs(2, 4, 240_000)), 100_000);
  assert.equal(usual(legs(3, 3, 240_000)), 100_000);
  assert.equal(usual([...legs(5, 3, 240_000), { entry_date: "2026-03-10", amount: -230_000, link_id: "t5", account_id: 3 }]), 110_000); // …unless it was to pay for something there
  assert.equal(usual([...legs(6, 3, 240_000), { entry_date: "2026-03-10", amount: -24_000, link_id: "t6" }]), 101_000); // a fee isn't that
  assert.equal(usual(legs(4, 99, 240_000, { counterparty: "Budi" })), 100_000); // he pays it back
  assert.equal(usual([{ ...move, entry_date: "2026-03-10", amount: -240_000, link_id: "a", note: "balance adjustment" }]), 100_000);
});

test("until payday: says nothing when it can't know", () => {
  assert.equal(untilPayday(spent(), mine, [], "2026-03-25"), null); // no payday
  assert.equal(untilPayday(spent(), mine, [{ ...salary, active: false }], "2026-03-25"), null);
  assert.equal(untilPayday(spent(), mine, [salary], "2026-03-31"), null); // it's today
  assert.equal(untilPayday(spent([{ entry_date: "2026-03-20", amount: -700_000 }]), mine, [salary], "2026-03-25"), null); // nothing left to divide
  assert.equal(untilPayday(spent().map((e, i) => ({ ...e, account_id: (i % 3) + 1 })), mine, [salary], "2026-03-25"), null); // no single account you live from
  assert.equal(untilPayday(spent().slice(0, 8), mine, [salary], "2026-03-08"), null); // too few entries to know which one it is
  assert.equal(untilPayday(spent().map((e) => ({ ...e, account_id: 4 })), mine, [salary], "2026-03-25"), null); // savings
});

test("pages open on this month, not on a month that only has a booking ahead", async () => {
  const { defaultMonth } = await import("./stats.ts");
  assert.equal(defaultMonth(["2027-01", "2026-12", "2026-11"], "2026-12-30"), "2026-12");
  assert.equal(defaultMonth(["2027-01", "2026-11"], "2026-12-30"), "2026-11"); // nothing logged this month yet
  assert.equal(defaultMonth(["2027-02", "2027-01"], "2026-12-30"), "2027-01"); // only future months: the nearest
  assert.equal(defaultMonth([], "2026-12-30"), undefined);
});
