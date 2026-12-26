"use client";

import Link from "next/link";
import { useState } from "react";
import { addManyAction, deleteEntriesAction, patchEntryAction, transferAction, type ActionResult } from "@/app/actions";
import { formatCurrency } from "@/lib/format";
import type { Clue, Fix } from "@/lib/gap";
import type { AccountsState, Category } from "@/lib/types";

type Props = {
  clue: Clue;
  account: number; // the account that's off
  user: string;
  accounts: AccountsState;
  categories: Category[];
  today: string;
  busy: boolean;
  fix: (run: () => Promise<ActionResult>) => void; // runs it, then compares again
};

export function moveForm(from: number | string, to: number | string, amount: number, date: string): FormData {
  const form = new FormData();
  form.set("from_account_id", String(from));
  form.set("to_account_id", String(to));
  form.set("amount", String(amount));
  form.set("entry_date", date);
  return form;
}

/** What could explain a difference, and the button that puts it right. */
export function ClueRow({ clue, account, user, accounts, categories, today, busy, fix }: Props) {
  const [asking, setAsking] = useState(false);
  const f: Fix = clue.fix;
  const nameOf = (id: number) => accounts.accounts.find((a) => a.id === id)?.name ?? "";
  const remove = (id: number) => fix(() => deleteEntriesAction([id]));
  const add = (x: Extract<Fix, { do: "add" }>) => {
    const spending = categories.filter((c) => !c.is_income);
    const category = x.category_id ?? (x.moneyIn ? categories.find((c) => c.is_income) : spending.find((c) => /living|admin|fee|bank/i.test(c.name)) ?? spending[0])?.id;
    fix(() => addManyAction([[["item", x.item], ["entry_date", "today"], ["category_id", String(category)], ["direction", x.moneyIn ? "Income" : "Expense"], ["amount", String(x.amount)], ["account_id", String(account)]]]));
  };
  const transfer = (x: Extract<Fix, { do: "transfer" }>) => fix(() => transferAction(null, moveForm(x.from, x.to, x.amount, today)));

  return (
    <li>
      <span className="recent-copy"><b>{clue.title}</b><small>{clue.why}</small></span>
      {f.do === "open" ? (
        <Link className="chip-button strong" href={f.href}>Open</Link>
      ) : asking ? null : (
        <button
          type="button"
          className="chip-button strong"
          disabled={busy}
          onClick={() => (f.do === "delete" || (f.do === "move" && f.to === null) ? setAsking(true) : f.do === "move" ? fix(() => patchEntryAction(f.id, { account_id: f.to! })) : f.do === "amount" ? fix(() => patchEntryAction(f.id, { amount: f.amount })) : f.do === "add" ? add(f) : transfer(f))}
        >
          {f.do === "delete" ? "Delete one" : f.do === "move" ? (f.to === null ? "Change it" : `Move to ${nameOf(f.to)}`) : f.do === "amount" ? `Make it ${formatCurrency(Math.abs(f.amount), user)}` : f.do === "add" ? "Add it" : "Add this move"}
        </button>
      )}
      {asking && (f.do === "delete" || f.do === "move") && (
        <div className="chip-row tight">
          {f.do === "move" && accounts.accounts.filter((a) => a.id !== account && a.kind !== "receivable").map((a) => <button key={a.id} type="button" className="chip-button" disabled={busy} onClick={() => fix(() => patchEntryAction(f.id, { account_id: a.id }))}>{a.name}</button>)}
          <button type="button" className="chip-button strong" disabled={busy} onClick={() => remove(f.id)}>{f.do === "move" ? "It never happened, delete it" : "Yes, delete it"}</button>
          <button type="button" className="chip-button" onClick={() => setAsking(false)}>Cancel</button>
        </div>
      )}
    </li>
  );
}
