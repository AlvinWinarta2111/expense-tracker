import assert from "node:assert/strict";
import { test } from "node:test";
import { forget, give, giveRest, left, ME, part, take, tally, tap, toSplit, whoHad, type Claim, type Person } from "./claims.ts";
import { resolveSplit } from "./split.ts";

const people: Person[] = [{ id: ME, name: "You" }, { id: "b", name: "Budi" }, { id: "s", name: "Sari" }];
const parts = (c: Claim, qty: number) => people.map((p) => Math.round(part(c, p.id, qty, people) * 1000) / 1000);
const taps = (qty: number, ...ids: string[]) => ids.reduce<Claim>((c, id) => tap(c, id, qty, people), null);

test("a tap gives one portion", () => {
  assert.deepEqual(parts(taps(1, "b"), 1), [0, 1, 0]);
  assert.deepEqual([parts(taps(2, "b", "s"), 2), left(taps(2, "b", "s"), 2)], [[0, 0.5, 0.5], 0]);
  assert.deepEqual([parts(taps(3, "b", "b", "s"), 3), left(taps(3, "b", "b", "s"), 3)], [[0, 0.667, 0.333], 0]);
  assert.equal(left(taps(3, "b"), 3), 2); // the rest is still nobody's, so it can't be forgotten
  assert.deepEqual(parts(taps(3, "b"), 3), [0, 0.333, 0]);
});

test("once it's all taken, the next person shares it", () => {
  assert.deepEqual(parts(taps(1, "b", "s"), 1), [0, 0.5, 0.5]);
  assert.deepEqual(parts(taps(2, "b", "s", ME), 2), [0.333, 0.333, 0.333]);
});

test("tapping again takes them off", () => {
  assert.equal(taps(1, "b", "b"), null);
  assert.deepEqual(parts(taps(1, "b", "s", "b"), 1), [0, 0, 1]);
  assert.equal(taps(2, "b", "b", "b"), null); // 1, 2, none
});

test("dragging or sliding only ever gives", () => {
  const twice = give(give(null, "b", 1), "b", 1);
  assert.deepEqual(parts(twice, 1), [0, 1, 0]);
  assert.deepEqual(parts(give(twice, "s", 1), 1), [0, 0.5, 0.5]);
  assert.equal(give("all", "b", 1), "all");
});

test("for everyone, also for who joins later; taking one off leaves it shared by the rest", () => {
  assert.deepEqual(parts("all", 6), [0.333, 0.333, 0.333]);
  assert.equal(part("all", "b", 1, [...people, { id: "d", name: "Dewi" }]), 0.25);
  const c = tap("all", "b", 6, people);
  assert.deepEqual([parts(c, 6), left(c, 6)], [[0.5, 0, 0.5], 0]); // six portions, two people, nothing left over
  assert.deepEqual(parts(tap(c, "b", 6, people), 6), [0.333, 0.333, 0.333]);
  assert.equal(take("all", ME, [people[0]]), null);
});

test("the rest is mine, or shared", () => {
  assert.deepEqual(parts(giveRest(taps(3, "b"), ME, 3, people), 3), [0.667, 0.333, 0]);
  assert.deepEqual(parts(giveRest(null, ME, 2, people), 2), [1, 0, 0]);
  assert.equal(giveRest(null, "all", 2, people), "all");
  const c = giveRest(taps(3, "b"), "all", 3, people); // Budi's own portion, and two shared by three
  assert.deepEqual([parts(c, 3), Math.round(left(c, 3) * 1000)], [[0.222, 0.556, 0.222], 0]);
  assert.deepEqual(giveRest(taps(1, "b"), ME, 1, people), taps(1, "b")); // nothing left to give
});

test("removing someone puts their items back", () => {
  assert.equal(forget(taps(1, "b"), "b", people), null);
  assert.equal(left(forget(taps(2, "b", "s"), "b", people), 2), 1);
  assert.equal(forget("all", "b", people), "all");
});

test("nothing gets lost, whatever is tapped", () => {
  let seed = 3;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 400; round++) {
    const items = Array.from({ length: 1 + rnd(9) }, (_, i) => ({ name: `i${i}`, qty: 1 + rnd(4), amount: 500 * (1 + rnd(300)) }));
    let claims: Claim[] = items.map(() => null);
    for (let k = 0; k < 25; k++) {
      const i = rnd(items.length), id = people[rnd(3)].id;
      claims = claims.map((c, j) => (j !== i ? c : [() => tap(c, id, items[i].qty, people), () => give(c, id, items[i].qty), () => "all" as const, () => take(c, id, people), () => giveRest(c, rnd(2) ? id : "all", items[i].qty, people)][rnd(5)]()));
    }
    const all = items.reduce((s, i) => s + i.amount, 0);
    const t = tally(items, claims, people);
    assert.ok(Math.abs(Object.values(t.of).reduce((s, x) => s + x, 0) + t.left.amount - all) < 0.01);
    assert.ok(Object.values(t.of).every((x) => x >= 0) && t.left.amount >= -0.001);

    // Given out completely, everyone's part adds up to exactly the bill, tax and all.
    claims = claims.map((c, i) => giveRest(c, "all", items[i].qty, people));
    const total = Math.round(all * 1.155);
    const split = resolveSplit(toSplit(items, claims, people), total, total);
    assert.equal(split.problem, null);
    assert.equal(split.mine + split.shares.reduce((s, x) => s + x.amount, 0), total);
  }
});

test("only people who had something are in the split", () => {
  const items = [{ name: "Soto", qty: 1, amount: 20_000 }, { name: "Es Teh", qty: 2, amount: 10_000 }];
  assert.deepEqual(toSplit(items, [taps(1, "b"), taps(2, "b", ME)], people), { mode: "order", included: true, mine: "5000", friends: [{ name: "Budi", value: "25000", note: "Soto, Es Teh" }] });
  assert.deepEqual(toSplit(items, [taps(1, ME), giveRest(null, ME, 2, people)], people).friends, []); // all yours: nothing to split
});

test("who had what, for the message", () => {
  const items = [{ name: "Ocha", qty: 4, amount: 48_000 }, { name: "Edamame", qty: 1, amount: 28_000 }, { name: "Gyoza", qty: 1, amount: 42_000 }];
  assert.deepEqual(whoHad(items, [taps(4, "b", "b", "s", ME), "all", taps(1, "s")], people), { b: "Ocha ×2, Edamame (1/3)", s: "Ocha, Edamame (1/3), Gyoza" });
});
