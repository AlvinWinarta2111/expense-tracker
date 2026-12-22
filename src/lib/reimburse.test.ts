import assert from "node:assert/strict";
import { test } from "node:test";
import { awaitingOffice, paybackHistory, planPayout, type PayoutItem, type PayoutPlan } from "./reimburse.ts";
import { entry } from "./testing.ts";

const it = (id: number, date: string, amount: number, category_id = 5): PayoutItem => ({ id, item: `Item ${id}`, date, amount: -amount, category_id });
const plan = (items: PayoutItem[], received: number) => planPayout(items, received) as PayoutPlan;

test("one total: ticked expenses are paid back, the rest is the allowance", () => {
  const p = plan([it(1, "2026-03-03", 50_000), it(2, "2026-03-09", 150_000)], 500_000);
  assert.equal(p.due, 200_000);
  assert.equal(p.extra, 300_000);
  assert.equal(p.short, 0);
  assert.deepEqual(p.groups.map((g) => [g.category_id, g.month, g.lastDate, g.amount]), [[5, "2026-03", "2026-03-09", 200_000]]);
});

test("a payout across months and categories gives each month and category back exactly its own", () => {
  const p = plan([it(3, "2026-04-01", 40_000), it(1, "2026-03-30", 100_000), it(2, "2026-03-31", 60_000, 2)], 200_000);
  assert.deepEqual(p.groups.map((g) => [g.category_id, g.month, g.amount]), [[5, "2026-03", 100_000], [2, "2026-03", 60_000], [5, "2026-04", 40_000]]);
  assert.equal(p.extra, 0);
});

test("paid less than ticked: oldest first, the shortfall stays as your spending", () => {
  const p = plan([it(1, "2026-03-03", 50_000), it(2, "2026-04-09", 150_000)], 120_000);
  assert.equal(p.short, 80_000);
  assert.equal(p.extra, 0);
  assert.deepEqual(p.groups.map((g) => [g.month, g.due, g.amount]), [["2026-03", 50_000, 50_000], ["2026-04", 150_000, 70_000]]);
  // expense by expense, not category by category
  const mixed = plan([it(1, "2026-03-01", 60_000, 5), it(2, "2026-03-02", 30_000, 2), it(3, "2026-03-03", 90_000, 5)], 150_000);
  assert.deepEqual(mixed.groups.map((g) => [g.category_id, g.amount]), [[5, 120_000], [2, 30_000]]);
});

test("nothing ticked: the whole payout is allowance", () => {
  const p = plan([], 175_000);
  assert.deepEqual([p.groups.length, p.extra, p.due], [0, 175_000, 0]);
});

test("what goes in always equals what comes out", () => {
  let seed = 11;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 1000; i++) {
    const items = Array.from({ length: rnd(8) }, (_, k) => it(k, `2026-0${1 + rnd(9)}-1${rnd(9)}`, 1 + rnd(300_000), 1 + rnd(3)));
    const received = 1 + rnd(1_500_000);
    const p = plan(items, received);
    assert.equal(p.groups.reduce((s, g) => s + g.amount, 0) + p.extra, received);
    assert.equal(p.groups.reduce((s, g) => s + g.amount, 0) + p.short, p.due);
    assert.ok(p.groups.every((g) => g.amount >= 0 && g.amount <= g.due));
  }
});

test("needs a real amount", () => {
  assert.match(planPayout([], 0) as string, /total/);
  assert.match(planPayout([], NaN) as string, /total/);
  assert.match(planPayout([], -5) as string, /total/);
});

test("awaiting: only flagged expenses that haven't been paid back", () => {
  const a = awaitingOffice([entry({ id: 1, reimbursable: true, amount: -20_000 }), entry({ id: 2, reimbursable: true, reimbursed_by: "p" }), entry({ id: 3 })]);
  assert.deepEqual([a.items.map((e) => e.id), a.total], [[1], 20_000]);
});

test("history: a payout is one line however many parts it has; friends appear once", () => {
  const T = { kind: "transfer" as const, category_name: "Transfer" };
  const h = paybackHistory(
    [
      entry({ id: 1, reimbursable: true, reimbursed_by: "p", entry_date: "2026-03-01" }),
      entry({ id: 2, item: "Paid back by office · Transport", amount: 150_000, link_id: "p", entry_date: "2026-04-02" }),
      entry({ id: 3, item: "Dinas allowance", amount: 300_000, link_id: "p", entry_date: "2026-04-02", is_income: true }),
      entry({ id: 4, ...T, item: "Settle up · Budi → Bank", amount: -50_000, link_id: "s", account_id: 99, counterparty: "Budi", entry_date: "2026-04-05" }),
      entry({ id: 5, ...T, item: "Settle up · Budi → Bank", amount: 50_000, link_id: "s", counterparty: "Budi", entry_date: "2026-04-05" }),
      entry({ id: 6, ...T, item: "Paid for Budi · Lunch", amount: -50_000, link_id: "b", counterparty: "Budi" }),
    ],
    [99],
  );
  assert.deepEqual(h.map((p) => [p.id, p.title, p.amount]), [[5, "Budi paid you back", 50_000], [2, "Office payout", 450_000]]);
  assert.equal(h[1].detail, "Transport, Dinas allowance");
});
