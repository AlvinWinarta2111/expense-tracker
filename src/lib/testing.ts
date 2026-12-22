// Helpers for the *.test.ts files only.
import type { Entry } from "./types.ts";

let id = 0;
/** A normal expense row unless told otherwise. month follows from the dates. */
export function entry(o: Partial<Entry>): Entry {
  const e: Entry = {
    id: ++id, item: "Thing", entry_date: "2026-03-10", category_id: 2, amount: -10_000, note: "", payment_method: null, category_name: "Food", category_color: null,
    is_income: false, kind: "normal", account_id: 1, account_name: "Bank", link_id: null, counterparty: null, reimbursable: false, reimbursed_by: null,
    budget_date: null, running_balance: 0, month: "", ...o,
  };
  return { ...e, month: (e.budget_date ?? e.entry_date).slice(0, 7) };
}
