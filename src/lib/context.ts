// What the entry forms know about you: friends you split with, things you've logged before, the account you use most recently.
import { buildMemory, type ItemMemory } from "./quickadd.ts";
import { personKey } from "./split.ts";
import type { Account, Entry } from "./types.ts";

export type FormContext = {
  people: string[]; // latest first
  memory: ItemMemory[];
  defaultAccountId: number | null; // the account you paid with most in your last ten expenses
  receiveAccountId: number | null; // where friends and the office pay you
};

export function formContext(entries: Entry[], accounts: Account[]): FormContext {
  const people: string[] = [];
  const seen = new Set<string>();
  const usable = new Set(accounts.filter((a) => a.kind !== "points" && a.kind !== "savings" && a.kind !== "receivable").map((a) => a.id));
  const banks = new Set(accounts.filter((a) => a.kind === "bank").map((a) => a.id));
  const payouts = new Set(entries.map((e) => e.reimbursed_by).filter(Boolean));
  // "Latest" by id, since entries are sorted by date and can be back-dated.
  const paid: Entry[] = [];
  let latestBank: Entry | null = null;
  let latestPayback: Entry | null = null;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.counterparty && !seen.has(personKey(e.counterparty))) {
      seen.add(personKey(e.counterparty));
      people.push(e.counterparty.trim());
    }
    if (e.account_id === null || !usable.has(e.account_id)) continue;
    if (e.kind === "normal" && e.amount < 0) {
      paid.push(e);
      if (banks.has(e.account_id) && (!latestBank || e.id > latestBank.id)) latestBank = e;
    } else if (e.amount > 0 && ((e.kind === "transfer" && e.counterparty) || (e.link_id && payouts.has(e.link_id)))) {
      if (!latestPayback || e.id > latestPayback.id) latestPayback = e;
    }
  }
  // Not simply the last one: that's wrong again after every odd payment from another wallet.
  const uses = new Map<number, number>();
  for (const e of paid.sort((a, b) => b.id - a.id).slice(0, 10)) uses.set(e.account_id!, (uses.get(e.account_id!) ?? 0) + 1);
  const usual = [...uses].sort((a, b) => b[1] - a[1])[0]?.[0]; // as often: the latest comes first
  return {
    people,
    memory: buildMemory(entries, new Set(accounts.filter((a) => a.kind === "points").map((a) => a.id))),
    defaultAccountId: usual ?? accounts.find((a) => usable.has(a.id))?.id ?? null,
    receiveAccountId: latestPayback?.account_id ?? latestBank?.account_id ?? accounts.find((a) => banks.has(a.id))?.id ?? accounts.find((a) => usable.has(a.id))?.id ?? null,
  };
}
