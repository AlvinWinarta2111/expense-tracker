import assert from "node:assert/strict";
import { test } from "node:test";
import { billMessage, divideBill, owedByPerson, parseShares, planSettle, reminderMessage, resolveSplit, splitBill, type SplitState } from "./split.ts";
import type { Entry } from "./types.ts";

const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);

test("even split: friends pay the same whole amount, you take the leftover rupiah", () => {
  assert.deepEqual(divideBill(100_000, "even", 0, [0, 0]), { mine: 33_334, friends: [33_333, 33_333] });
  assert.deepEqual(divideBill(90_000, "even", 0, [0]), { mine: 45_000, friends: [45_000] });
});

test("even split without you: friends cover the whole bill", () => {
  assert.deepEqual(divideBill(100_000, "even", null, [0, 0, 0]), { mine: 0, friends: [33_334, 33_333, 33_333] });
  assert.deepEqual(divideBill(72_000, "even", null, [0]), { mine: 0, friends: [72_000] });
});

test("by order: tax and service are spread in proportion", () => {
  // menu prices 210.000, bill 231.000 (+10%)
  assert.deepEqual(divideBill(231_000, "order", 80_000, [70_000, 60_000]), { mine: 88_000, friends: [77_000, 66_000] });
});

test("by order: a discount is spread too, and not ordering anything yourself is fine", () => {
  assert.deepEqual(divideBill(150_000, "order", 100_000, [100_000]), { mine: 75_000, friends: [75_000] });
  assert.deepEqual(divideBill(100_001, "order", 0, [30_000, 60_000]), { mine: 0, friends: [33_333, 66_668] });
});

test("exact amounts are used as typed", () => {
  assert.deepEqual(divideBill(300_000, "exact", 0, [200_000]), { mine: 100_000, friends: [200_000] });
});

test("shares always add up to exactly the bill, never negative for you", () => {
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 3000; i++) {
    const gross = 1 + rnd(2_000_000);
    const friends = Array.from({ length: 1 + rnd(7) }, () => rnd(200_000));
    for (const mode of ["even", "order"] as const) {
      for (const me of [null, 0, 1, rnd(150_000)]) {
        const r = divideBill(gross, mode, me, friends);
        assert.equal(r.mine + sum(r.friends), gross, `${mode} ${gross} ${me} ${friends}`);
        assert.ok(r.mine >= 0 && r.friends.every((f) => f >= 0 && Number.isInteger(f)));
      }
    }
  }
});

test("nothing entered yet doesn't blow up", () => {
  assert.deepEqual(divideBill(0, "even", 0, [0]), { mine: 0, friends: [0] });
  assert.deepEqual(divideBill(50_000, "order", 0, [0, 0]), { mine: 50_000, friends: [0, 0] });
  assert.deepEqual(divideBill(50_000, "even", null, []), { mine: 50_000, friends: [] });
});

const state = (o: Partial<SplitState>): SplitState => ({ mode: "even", included: true, mine: "", friends: [], ...o });

test("the split form: only named people count, and it says what's missing", () => {
  const even = resolveSplit(state({ friends: [{ name: "Budi", value: "" }, { name: " ", value: "" }] }), 100_000, 100_000);
  assert.deepEqual([even.shares, even.mine, even.problem], [[{ name: "Budi", amount: 50_000 }], 50_000, null]);

  const all = resolveSplit(state({ included: false, friends: [{ name: "Budi", value: "" }] }), 72_000, 72_000);
  assert.deepEqual([all.mine, all.shares[0].amount], [0, 72_000]);

  const order = resolveSplit(state({ mode: "order", mine: "80000", friends: [{ name: "Budi", value: "70000" }, { name: "Sari", value: "60000" }] }), 231_000, 231_000);
  assert.deepEqual([order.mine, order.shares.map((s) => s.amount), Math.round(order.extraPct!)], [88_000, [77_000, 66_000], 10]);

  assert.match(resolveSplit(state({ mode: "order", mine: "80000", friends: [{ name: "Budi", value: "" }] }), 100_000, 100_000).problem!, /what Budi ordered/);
  assert.match(resolveSplit(state({ mode: "exact", friends: [{ name: "", value: "5000" }] }), 100_000, 100_000).problem!, /name/);
  assert.match(resolveSplit(state({ mode: "exact", friends: [{ name: "Budi", value: "" }] }), 100_000, 100_000).problem!, /how much Budi/);
  assert.match(resolveSplit(state({ mode: "exact", friends: [{ name: "Budi", value: "120000" }] }), 100_000, 100_000).problem!, /more than the bill/);
  assert.match(resolveSplit(state({ friends: [{ name: "Budi", value: "" }, { name: "budi ", value: "" }] }), 100_000, 100_000).problem!, /twice/);
});

test("the split form: nobody added means nothing to split", () => {
  const none = resolveSplit(state({}), 100_000, 100_000);
  assert.deepEqual([none.shares, none.mine, none.problem], [[], 100_000, null]);
  // before the amount is typed there's nothing to complain about yet
  assert.equal(resolveSplit(state({ friends: [{ name: "Budi", value: "" }] }), 0, 0).problem, null);
});

test("what a friend had on a scanned bill is remembered, for when they ask", () => {
  assert.deepEqual(parseShares(["Budi", "budi", "Sari"], ["1000", "500", "700"], ["Soto", "Es Teh", " "]), [{ name: "Budi", amount: 1500, note: "Soto, Es Teh" }, { name: "Sari", amount: 700 }]);
  const entries = bill("a", "Lunch", "2026-01-02", "Budi", 40_000).map((e) => (e.counterparty ? { ...e, note: "Soto, Es Teh" } : e));
  const [budi] = owedByPerson(entries, [99]);
  assert.deepEqual(budi.lines, [{ date: "2026-01-02", label: "Lunch", amount: 40_000, by: "you", after: 40_000, detail: "Soto, Es Teh" }]);
  assert.equal(reminderMessage({ name: "Budi", balance: 40_000, lines: budi.lines, fmt, day }), "Budi: Rp 40.000\n\n• Lunch (2026-01-02): Rp 40.000\n   Soto, Es Teh");
  // It stays with their row in the form, whatever the row is called, and goes when you split evenly after all.
  const friends = [{ name: "Sari", value: "30000", note: "Gyoza" }, { name: "Budi", value: "20000", note: "Soto" }];
  assert.deepEqual(resolveSplit(state({ mode: "order", mine: "50000", friends }), 100_000, 100_000).shares, [{ name: "Sari", amount: 30_000, note: "Gyoza" }, { name: "Budi", amount: 20_000, note: "Soto" }]);
  assert.ok(resolveSplit(state({ friends }), 100_000, 100_000).shares.every((s) => s.note === undefined));
  // A bill paid partly with points has a second row, with its own note. That's not what they had either.
  const points = [...bill("c", "Lunch", "2026-01-04", "Budi", 5_000).map((e) => ({ ...e, note: "team" })), row({ link_id: "c", item: "Lunch", entry_date: "2026-01-04", kind: "normal", category_id: 2, account_id: 3, amount: -2_000, note: "team · paid with points" })];
  assert.equal(owedByPerson(points, [99])[0].lines[0].detail, undefined);
  // The bill's own note isn't repeated as if it were theirs.
  assert.equal(owedByPerson(bill("b", "Dinner", "2026-01-03", "Sari", 5_000).map((e) => ({ ...e, note: "birthday" })), [99])[0].lines[0].detail, undefined);
});

test("names are merged whatever the case, blanks skipped, bad rows explained", () => {
  assert.deepEqual(parseShares(["Budi", " budi ", ""], ["1000", "500", ""]), [{ name: "Budi", amount: 1500 }]);
  assert.match(parseShares([""], ["1000"]) as string, /name/);
  assert.match(parseShares(["Budi"], ["0"]) as string, /how much Budi/);
});

test("friends can't owe more than what the account paid (points are yours)", () => {
  assert.deepEqual(splitBill(100_000, 10_000, [{ name: "Budi", amount: 60_000 }]), { mine: 40_000, others: 60_000, cashPart: 90_000, mineFromCash: 30_000 });
  assert.match(splitBill(100_000, 50_000, [{ name: "Budi", amount: 60_000 }]) as string, /points part is yours/);
  assert.match(splitBill(100_000, 0, [{ name: "Budi", amount: 100_001 }]) as string, /more than the bill/);
});

test("settling up: keep the difference, let it go, or count extra as income", () => {
  assert.deepEqual(planSettle(200_000, 195_000, "keep"), { received: 195_000, diff: 5_000, letGo: 0, extraIncome: 0, remaining: 5_000 });
  assert.equal((planSettle(200_000, 195_000, "close") as { letGo: number }).letGo, 5_000);
  assert.equal((planSettle(72_000, 72_500, "close") as { extraIncome: number }).extraIncome, 500);
  assert.equal((planSettle(72_000, 72_500, "keep") as { remaining: number }).remaining, -500);
  assert.equal((planSettle(50_000, 0, "close") as { letGo: number }).letGo, 50_000); // never paid: write it off
  assert.equal(typeof planSettle(50_000, 0, "keep"), "string");
});

// ---- who owes what ----
let id = 0;
const row = (o: Partial<Entry>): Entry => ({
  id: ++id, item: "x", entry_date: "2026-01-01", category_id: 8, amount: 0, note: "", payment_method: null, category_name: "Transfer", category_color: null,
  is_income: false, kind: "transfer", account_id: 99, account_name: "Owed to me", link_id: null, counterparty: null, reimbursable: false, reimbursed_by: null,
  budget_date: null, running_balance: 0, month: (o.entry_date ?? "2026-01-01").slice(0, 7), ...o,
});
const bill = (link: string, item: string, date: string, who: string, share: number): Entry[] => [
  row({ link_id: link, item, entry_date: date, kind: "normal", category_id: 2, account_id: 1, amount: -10_000 }),
  row({ link_id: link, item: `Paid for ${who} · ${item}`, entry_date: date, account_id: 1, amount: -share, counterparty: who }),
  row({ link_id: link, item: `Paid for ${who} · ${item}`, entry_date: date, amount: share, counterparty: who }),
];

test("a person's open bills start again after they've settled", () => {
  const entries = [
    ...bill("a", "Lunch", "2026-01-02", "Budi", 40_000),
    row({ entry_date: "2026-01-03", amount: -40_000, counterparty: "budi", item: "Settle up · Budi → Bank" }),
    ...bill("b", "Dinner", "2026-01-05", "Budi", 60_000),
    row({ entry_date: "2026-01-06", amount: -10_000, counterparty: "Budi", item: "Settle up · Budi → Bank" }),
    ...bill("c", "Coffee", "2026-01-07", "Sari", 25_000),
  ];
  const [budi, sari] = owedByPerson(entries, [99]);
  assert.equal(budi.balance, 50_000);
  assert.equal(budi.lastCategoryId, 2);
  assert.deepEqual(budi.lines.map((l) => [l.label, l.amount]), [["Dinner", 60_000], ["Paid back", -10_000]]);
  assert.deepEqual(sari.lines.map((l) => [l.label, l.amount]), [["Coffee", 25_000]]);
});

test("paid too much: they have a credit, and the next bill uses it", () => {
  const entries = [
    ...bill("a", "Lunch", "2026-01-02", "Budi", 40_000),
    row({ entry_date: "2026-01-03", amount: -45_000, counterparty: "Budi" }),
    ...bill("b", "Dinner", "2026-01-05", "Budi", 60_000),
  ];
  const [budi] = owedByPerson(entries, [99]);
  assert.equal(budi.balance, 55_000);
  // Every payment stays visible as it was logged, never merged into one "paid extra" amount.
  assert.deepEqual(budi.lines.map((l) => [l.label, l.amount, l.after]), [["Lunch", 40_000, 40_000], ["Paid back", -45_000, -5_000], ["Dinner", 60_000, 55_000]]);
});

const fmt = (n: number) => `Rp ${n.toLocaleString("id-ID")}`;
const day = (d: string) => d;

test("messages list who pays what, ready to paste", () => {
  assert.equal(
    billMessage({ item: "Dinner", date: "2026-01-05", gross: 231_000, shares: [{ name: "Budi", amount: 77_000 }, { name: "Sari", amount: 66_000 }], payTo: "Bank A 123", fmt, day }),
    "Split bill · Dinner (2026-01-05)\nTotal: Rp 231.000\n\nBudi: Rp 77.000\nSari: Rp 66.000\n\nTransfer: Bank A 123",
  );
  // A scanned bill also says what for.
  assert.equal(
    billMessage({ item: "Dinner", date: "2026-01-05", gross: 231_000, shares: [{ name: "Budi", amount: 77_000, note: "Soto, Es Teh ×2" }, { name: "Sari", amount: 66_000 }], fmt, day }),
    "Split bill · Dinner (2026-01-05)\nTotal: Rp 231.000\n\nBudi: Rp 77.000\n   Soto, Es Teh ×2\nSari: Rp 66.000",
  );
  assert.equal(
    reminderMessage({ name: "Budi", balance: 50_000, lines: [{ date: "2026-01-05", label: "Dinner", amount: 60_000, by: "you", after: 60_000 }, { date: "2026-01-06", label: "Paid back", amount: -10_000, by: "them", after: 50_000 }], payTo: "", fmt, day }),
    "Budi: Rp 50.000\n\n• Dinner (2026-01-05): Rp 60.000\n• Paid back (2026-01-06): -Rp 10.000",
  );
});

test("a friend paying you back by buying you something: one row in Owed to me, in a spending category", () => {
  const entries = [
    ...bill("a", "Janjiw", "2026-01-02", "Alfi", 43_500),
    row({ item: "Uena", entry_date: "2026-01-03", kind: "normal", category_id: 2, amount: -43_000, counterparty: "Alfi", note: "paid by Alfi" }),
  ];
  const [alfi] = owedByPerson(entries, [99]);
  assert.equal(alfi.balance, 500);
  assert.deepEqual(alfi.lines.map((l) => [l.label, l.amount]), [["Janjiw", 43_500], ["Uena", -43_000]]);
  // When they paid more than they owed, you owe them the difference.
  const more = [...entries, row({ item: "Americano", entry_date: "2026-01-04", kind: "normal", category_id: 2, amount: -20_000, counterparty: "alfi" })];
  assert.equal(owedByPerson(more, [99])[0].balance, -19_500);
});

test("the list says who paid each time, and keeps the round that was settled last", () => {
  const entries = [
    ...bill("a", "Ticket", "2026-01-02", "Budi", 40_000),
    row({ item: "Coffee", entry_date: "2026-01-02", kind: "normal", category_id: 2, amount: -7_000, counterparty: "Budi", note: "paid by Budi" }),
    row({ entry_date: "2026-01-03", amount: -35_000, counterparty: "Budi", item: "Settle up · Budi → Bank", link_id: "s" }),
    row({ entry_date: "2026-01-03", amount: 2_000, counterparty: "Budi", item: "Extra from Budi", link_id: "s", kind: "normal", is_income: true, category_id: 1 }),
    ...bill("b", "Dinner", "2026-01-05", "Budi", 60_000),
    row({ item: "Let go · Budi", entry_date: "2026-01-06", kind: "normal", category_id: 2, amount: -1_000, counterparty: "Budi" }),
  ];
  const [budi] = owedByPerson(entries, [99]);
  assert.deepEqual(budi.settled.map((l) => [l.date, l.label, l.by, l.after]), [
    ["2026-01-02", "Ticket", "you", 40_000],
    ["2026-01-02", "Coffee", "them", 33_000],
    ["2026-01-03", "Paid back", "them", -2_000],
    ["2026-01-03", "Extra from Budi", null, 0],
  ]);
  assert.deepEqual(budi.lines.map((l) => [l.label, l.by, l.after]), [["Dinner", "you", 60_000], ["Let go · Budi", null, 59_000]]);
  // You sending back what they overpaid is you paying.
  const back = owedByPerson([row({ amount: -5_000, counterparty: "Sari", item: "Settle up · Sari → Bank" }), row({ amount: 3_000, counterparty: "Sari", item: "Settle up · Bank → Sari" })], [99])[0];
  assert.deepEqual(back.lines.map((l) => [l.label, l.by, l.after]), [["Paid back", "them", -5_000], ["You paid back", "you", -2_000]]);
  assert.deepEqual(back.settled, []);
});
