// CSV of all entries, for Excel or Google Sheets. Tested in activity.test.ts.
import type { Entry } from "./types.ts";

const cell = (v: string | number | null | undefined) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const TYPE = { transfer: "Transfer", cashback: "Cashback" } as const;

export function toCsv(entries: Entry[]): string {
  const head = ["Date", "Item", "Category", "Type", "Amount", "Account", "Note", "Friend", "Dinas", "Counts in", "Group", "ID"];
  const rows = entries.map((e) => [
    e.entry_date,
    e.item,
    e.category_name,
    e.kind === "normal" ? (e.is_income ? "Income" : "Expense") : TYPE[e.kind],
    e.amount,
    e.account_name,
    e.note,
    e.counterparty,
    e.reimbursable ? (e.reimbursed_by ? "Paid back" : "Awaiting") : "",
    e.month,
    e.link_id,
    e.id,
  ]);
  // The byte-order mark tells Excel the file is UTF-8 (otherwise "→" and "·" turn into garbage).
  return `\uFEFF${[head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")}`;
}
