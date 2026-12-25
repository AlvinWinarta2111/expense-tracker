import assert from "node:assert/strict";
import { test } from "node:test";
import { formContext } from "./context.ts";
import { entry } from "./testing.ts";
import type { Account } from "./types.ts";

const acc = (id: number, name: string, kind: Account["kind"]): Account => ({ id, user_id: "u", name, kind, archived: false, sort_order: id });
const accounts = [acc(1, "Bank", "bank"), acc(2, "Wallet", "ewallet"), acc(3, "Beans", "points"), acc(4, "Nest egg", "savings"), acc(5, "Other bank", "bank"), acc(9, "Owed to me", "receivable")];

const used = (...ids: number[]) => ids.map((account_id, i) => entry({ id: 20 + i, account_id }));

test("pays from the account used most in the last ten expenses; friends pay into the bank used last", () => {
  const c = formContext(used(1, 1, 5, 2, 3, 4), accounts);
  assert.deepEqual([c.defaultAccountId, c.receiveAccountId], [1, 5]); // one coffee from the wallet doesn't change what you usually use
  assert.equal(formContext(used(1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2), accounts).defaultAccountId, 2); // but switching to it does
  assert.equal(formContext(used(1, 2), accounts).defaultAccountId, 2); // as often: the latest
  assert.equal(formContext(used(3, 4), accounts).defaultAccountId, 1); // points and savings aren't suggested
});

test("once someone has paid you back, that account is suggested again", () => {
  const T = { kind: "transfer" as const, counterparty: "Budi" };
  const c = formContext([entry({ id: 20, account_id: 1 }), entry({ id: 24, ...T, account_id: 5, amount: 50_000, item: "Settle up" }), entry({ id: 25, ...T, account_id: 9, amount: -50_000 })], accounts);
  assert.equal(c.receiveAccountId, 5);
  assert.deepEqual(c.people, ["Budi"]);
});

test("nothing logged yet: the first usable account", () => {
  const c = formContext([], accounts);
  assert.deepEqual([c.defaultAccountId, c.receiveAccountId, c.people, c.memory], [1, 1, [], []]);
  assert.deepEqual([formContext([], []).defaultAccountId, formContext([], []).receiveAccountId], [null, null]);
});
