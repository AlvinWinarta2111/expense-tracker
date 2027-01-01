"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { checkPassword, createSession, destroySession, getUsers, requireUser } from "@/lib/auth";
import { clearFailures, lockedMinutes, loginCounters, recordFailure } from "@/lib/ratelimit";
import { deleteRecurring, insertRecurring, runRecurring, saveBudgets, updateRecurring } from "@/lib/plan";
import {
  accountBalance,
  applyChanges,
  dateOf,
  deleteEntries,
  ensureReceivable,
  receivableRows,
  getAccounts,
  getCategories,
  getEntries,
  getRows,
  getSystemCategories,
  isPayout,
  insertAccount,
  insertEntries,
  todayISO,
  unassignedBalance,
  updateAccount,
  updateEntry,
  type EntryRow,
} from "@/lib/data";
import { drafts, matchList, movements, pickAccount as pickBankAccount, type ListDraft, type Movement, type Seen } from "@/lib/bankmatch";
import { getBankNames, getChecks, saveBankNames, saveChecks } from "@/lib/checks";
import { claimInbox, getInboxItem, saveHints, setInbox } from "@/lib/inbox";
import { formContext } from "@/lib/context";
import { formatCurrency, formatDate } from "@/lib/format";
import { findClues, lastChecks, type Clue } from "@/lib/gap";
import { planPayout } from "@/lib/reimburse";
import type { AccountKind, AccountsState } from "@/lib/types";
import { cleanName, parseShares, personKey, planSettle, round2, splitBill, type Share } from "@/lib/split";

export type SavedSummary = {
  ids: number[]; // the rows just saved, so it can be undone
  item: string;
  amount: number; // signed: your part (full bill minus what others owe you)
  gross: number; // full bill
  category: string;
  date: string;
  payment_method: string | null;
  account: string | null;
  cashback: number;
  cashbackAccount: string | null;
  points: number;
  pointsAccount: string | null;
  topup: number; // moved into the paying account just before paying (a transfer, not spending)
  topupAccount: string | null;
  others: Share[]; // split with friends: they owe you this
  reimbursable: boolean; // dinas: the office pays this back
};

export type ActionResult = { ok: boolean; error?: string; saved?: SavedSummary; ids?: number[]; message?: string };

const fail = (error: string): ActionResult => ({ ok: false, error });

// ---------- auth ----------

export async function loginAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const username = String(form.get("username") ?? "");
  const password = String(form.get("password") ?? "");
  if (!(username in getUsers())) return fail("Wrong password");

  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0].trim() || h.get("x-real-ip") || "unknown";
  const counters = loginCounters(username, ip);
  const plural = (m: number) => `${m} minute${m === 1 ? "" : "s"}`;

  const locked = await lockedMinutes(counters);
  if (locked) return fail(`Too many wrong passwords. Try again in ${plural(locked)}.`);

  if (!checkPassword(username, password)) {
    const nowLocked = await recordFailure(counters);
    return fail(nowLocked ? `Too many wrong passwords. Login is locked for ${plural(nowLocked)}.` : "Wrong password");
  }
  await clearFailures(counters);
  await createSession(username);
  redirect("/");
}

export async function logoutAction() {
  await destroySession();
  redirect("/login");
}

// ---------- helpers ----------

/** Parses a money field from a number input (plain digits, optional decimal point). Empty = 0, garbage = NaN. */
function money(form: FormData, field: string, allowNegative = false): number {
  const raw = String(form.get(field) ?? "").trim();
  if (!raw) return 0;
  const n = Number(raw.replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(n)) return NaN;
  return allowNegative ? n : Math.abs(n);
}

/**
 * Resolves an account select value against the user's accounts.
 * undefined = accounts not set up (don't send the column), null = Unassigned, number = account id.
 */
function pickAccount(value: FormDataEntryValue | null, acc: AccountsState): number | null | undefined | "invalid" {
  if (!acc.ready) return undefined;
  const v = String(value ?? "");
  if (!v) return null;
  const id = Number(v);
  return acc.accounts.some((a) => a.id === id) ? id : "invalid";
}

const accountName = (acc: AccountsState, id: number | null | undefined) =>
  id ? acc.accounts.find((a) => a.id === id)?.name ?? null : acc.ready ? "Unassigned" : null;

type Base = { item: string; entry_date: string; category_id: number; direction: "Expense" | "Income"; gross: number; note: string; pm: string | null };

function parseBase(form: FormData, user: string): Base | string {
  const item = String(form.get("item") ?? "").trim();
  // Quick add sends "today" when no date was typed: the page itself may still be yesterday's.
  const typed = String(form.get("entry_date") ?? "");
  const entry_date = typed === "today" ? todayISO() : typed;
  const category_id = Number(form.get("category_id"));
  const direction = String(form.get("direction") ?? "Expense") === "Income" ? "Income" : "Expense";
  const gross = money(form, "amount");
  const note = String(form.get("note") ?? "").trim();
  const pm = user === "jpy" ? String(form.get("payment_method") ?? "Cash") : null;

  if (!item || !gross || Number.isNaN(gross)) return "Fill in item and amount.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry_date)) return "Pick a valid date.";
  if (!Number.isFinite(category_id) || category_id <= 0) return "Pick a category.";
  if (pm && !["Card", "Cash"].includes(pm)) return "Pick a payment method.";
  return { item, entry_date, category_id, direction, gross, note, pm };
}

function refresh() {
  revalidatePath("/", "layout");
}

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const sharesFrom = (form: FormData) => parseShares(form.getAll("share_name").map(String), form.getAll("share_amount").map(String), form.getAll("share_note").map(String));

/**
 * Friends' shares of a bill: each one moves from the account that paid into the hidden "Owed to me" account.
 * Returns an error message if that account can't be set up.
 */
async function shareRows(user: string, acc: AccountsState, shares: Share[], bill: { item: string; entry_date: string; note: string; account_id: number | null; link_id: string }): Promise<EntryRow[] | string> {
  if (!shares.length) return [];
  const { transfer } = await getSystemCategories();
  if (!transfer) return "Transfer category is missing. Run the accounts migration first.";
  let owedTo;
  try {
    owedTo = await ensureReceivable(user, acc);
    if (!acc.accounts.includes(owedTo)) acc.accounts.push(owedTo); // several split bills at once share it
  } catch (e) {
    return `Couldn't set up "Owed to me": ${(e as Error).message}. Run supabase/migrations/005_split_dinas_savings.sql first.`;
  }
  return shares.flatMap((s) => {
    const t = { item: `Paid for ${s.name} · ${bill.item}`, entry_date: bill.entry_date, category_id: transfer.id, note: s.note || bill.note, payment_method: null, link_id: bill.link_id, counterparty: s.name };
    return [{ ...t, amount: -s.amount, account_id: bill.account_id }, { ...t, amount: s.amount, account_id: owedTo.id }];
  });
}

// ---------- entries ----------

/** The rows for one new entry, checked but not saved yet. Returns an error message when something's wrong. */
async function entryRows(user: string, acc: AccountsState, form: FormData): Promise<{ rows: EntryRow[]; saved: Omit<SavedSummary, "ids"> } | string> {
  const b = parseBase(form, user);
  if (typeof b === "string") return b;
  const accountId = pickAccount(form.get("account_id"), acc);
  if (accountId === "invalid") return "Pick a valid account.";

  const cashback = b.direction === "Expense" ? money(form, "cashback") : 0;
  const points = b.direction === "Expense" ? money(form, "points_used") : 0;
  if (Number.isNaN(cashback) || Number.isNaN(points)) return "Cashback and points must be numbers.";
  if ((cashback || points) && !acc.ready) return "Cashback and points need accounts. Run the accounts migration first.";
  if (points > b.gross) return "Points used can't be more than the bill.";

  const pointsAccount = points ? pickAccount(form.get("points_account_id"), acc) : null;
  const cashbackAccount = cashback ? pickAccount(form.get("cashback_account_id"), acc) : null;
  if (points && typeof pointsAccount !== "number") return "Pick which account the points were paid from.";
  if (cashback && typeof cashbackAccount !== "number") return "Pick which account the cashback went into.";

  // "Top up first": money moved into the paying account right before paying (e.g. bank → e-wallet).
  const topup = b.direction === "Expense" ? money(form, "topup_amount") : 0;
  if (Number.isNaN(topup)) return "Top-up amount must be a number.";
  const topupAccount = topup ? pickAccount(form.get("topup_account_id"), acc) : null;
  if (topup) {
    if (!acc.ready) return "Top-ups need accounts. Run the accounts migration first.";
    if (typeof accountId !== "number") return "Pick the account you paid from, so the top-up has somewhere to go.";
    if (typeof topupAccount !== "number") return "Pick which account the top-up came from.";
    if (topupAccount === accountId) return "The top-up has to come from a different account than the one you paid from.";
  }

  // Split bill: friends' shares go to "Owed to me" instead of your spending.
  const shares = b.direction === "Expense" ? sharesFrom(form) : [];
  if (typeof shares === "string") return shares;
  if (shares.length && !acc.ready) return "Splitting a bill needs accounts. Run the accounts migration first.";
  const split = splitBill(b.gross, points, shares);
  if (typeof split === "string") return split;

  // "A friend paid for this" (often how friends pay you back): no money moves through your accounts.
  // One row in "Owed to me": what they owed you goes down (or you now owe them), and it's your spending.
  const paidBy = b.direction === "Expense" ? cleanName(String(form.get("paid_by") ?? "")) : "";
  if (paidBy) {
    if (!acc.ready) return "A friend paying needs accounts. Run the accounts migration first.";
    if (shares.length || points || cashback || topup || form.get("reimbursable") === "on") return `When ${paidBy} paid, leave out splitting, points, cashback, top-up and dinas.`;
    let owedTo;
    try {
      owedTo = await ensureReceivable(user, acc);
      if (!acc.accounts.includes(owedTo)) acc.accounts.push(owedTo);
    } catch (e) {
      return `Couldn't set up "Owed to me": ${(e as Error).message}. Run supabase/migrations/005_split_dinas_savings.sql first.`;
    }
    return {
      rows: [{ item: b.item, entry_date: b.entry_date, category_id: b.category_id, amount: -b.gross, note: b.note || `paid by ${paidBy}`, payment_method: b.pm, account_id: owedTo.id, counterparty: paidBy }],
      saved: {
        item: b.item, amount: -b.gross, gross: b.gross, category: String(form.get("category_name") ?? ""), date: b.entry_date, payment_method: b.pm,
        account: `Paid by ${paidBy}`, cashback: 0, cashbackAccount: null, points: 0, pointsAccount: null, topup: 0, topupAccount: null, others: [], reimbursable: false,
      },
    };
  }

  // Everything saved by one action shares a link_id, so deleting any of it deletes all of it.
  const link = cashback || points || topup || shares.length ? randomUUID() : undefined;
  const common = { entry_date: b.entry_date, link_id: link };
  const reimbursable = b.direction === "Expense" && form.get("reimbursable") === "on" ? true : undefined;
  const rows: EntryRow[] = [];

  if (topup > 0) {
    const { transfer } = await getSystemCategories();
    if (!transfer) return "Transfer category is missing. Run the accounts migration first.";
    const t = { ...common, item: `Transfer · ${accountName(acc, topupAccount as number)} → ${accountName(acc, accountId as number)}`, category_id: transfer.id, note: `top-up for ${b.item}`, payment_method: null };
    rows.push({ ...t, amount: -topup, account_id: topupAccount as number }, { ...t, amount: topup, account_id: accountId as number });
  }

  if (b.direction === "Income") {
    rows.push({ ...common, item: b.item, category_id: b.category_id, amount: b.gross, note: b.note, payment_method: b.pm, account_id: accountId });
  } else {
    // The bill is stored at full price, split by what actually paid for it,
    // minus your friends' shares (those go to "Owed to me" below). A split bill always keeps its own row,
    // even when your part is 0, so it can still be found and edited.
    if (split.mineFromCash > 0 || shares.length > 0) {
      rows.push({ ...common, item: b.item, category_id: b.category_id, amount: -split.mineFromCash || 0, note: b.note, payment_method: b.pm, account_id: accountId, reimbursable });
    }
    const theirs = await shareRows(user, acc, shares, { item: b.item, entry_date: b.entry_date, note: b.note, account_id: accountId ?? null, link_id: link ?? "" });
    if (typeof theirs === "string") return theirs;
    rows.push(...theirs);
    if (points > 0) {
      rows.push({
        ...common,
        item: b.item,
        category_id: b.category_id,
        amount: -points,
        note: [b.note, "paid with points"].filter(Boolean).join(" · "),
        payment_method: null,
        account_id: pointsAccount as number,
        reimbursable,
      });
    }
    if (cashback > 0) {
      const { cashback: cbCat } = await getSystemCategories();
      if (!cbCat) return "Cashback category is missing. Run the accounts migration first.";
      rows.push({ ...common, item: `Cashback · ${b.item}`, category_id: cbCat.id, amount: cashback, note: "", payment_method: null, account_id: cashbackAccount as number });
    }
  }

  return {
    rows,
    saved: {
      item: b.item,
      amount: b.direction === "Income" ? b.gross : -split.mine,
      gross: b.gross,
      category: String(form.get("category_name") ?? ""),
      date: b.entry_date,
      payment_method: b.pm,
      account: accountName(acc, accountId as number | null | undefined),
      cashback,
      cashbackAccount: accountName(acc, cashbackAccount as number | null),
      points,
      pointsAccount: accountName(acc, pointsAccount as number | null),
      topup,
      topupAccount: topup ? accountName(acc, topupAccount as number) : null,
      others: shares,
      reimbursable: Boolean(reimbursable),
    },
  };
}

export async function addEntryAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const built = await entryRows(user, await getAccounts(user), form);
  if (typeof built === "string") return fail(built);
  try {
    const ids = await insertEntries(user, built.rows);
    refresh();
    return { ok: true, saved: { ids, ...built.saved } };
  } catch (e) {
    return fail((e as Error).message);
  }
}

/** Several entries at once (the fields of each one's form). Either all of them are saved or none. */
async function saveMany(user: string, entries: [string, string][][]): Promise<number[] | string> {
  if (entries.length > 100) return "That's a lot at once. Add at most 100 at a time.";
  const acc = await getAccounts(user);
  const rows: EntryRow[] = [];
  for (const fields of entries) {
    const form = new FormData();
    for (const [k, v] of fields) form.append(k, v);
    const built = form.get("direction") === "Transfer" ? await moveRows(user, acc, form) : await entryRows(user, acc, form);
    if (typeof built === "string") return `${form.get("item") || "One of them"}: ${built}`;
    rows.push(...("rows" in built ? built.rows : built));
  }
  return insertEntries(user, rows);
}

export async function addManyAction(entries: [string, string][][]): Promise<ActionResult> {
  const user = await requireUser();
  if (!entries.length) return fail("Nothing to add.");
  try {
    const ids = await saveMany(user, entries);
    if (typeof ids === "string") return fail(ids);
    refresh();
    return { ok: true, ids };
  } catch (e) {
    return fail((e as Error).message);
  }
}

export async function updateEntryAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const id = Number(form.get("id"));
  if (!Number.isFinite(id)) return fail("Missing entry id.");
  const b = parseBase(form, user);
  if (typeof b === "string") return fail(b);
  const acc = await getAccounts(user);
  const shares = b.direction === "Expense" ? sharesFrom(form) : [];
  if (typeof shares === "string") return fail(shares);
  if (shares.length && !acc.ready) return fail("Splitting a bill needs accounts. Run the accounts migration first.");
  const split = splitBill(b.gross, 0, shares);
  if (typeof split === "string") return fail(split);

  try {
    const [row] = await getRows(user, { ids: [id] });
    if (!row) return fail("This entry no longer exists. Reload the page.");
    if (row.counterparty) return fail(`This came from settling up with ${row.counterparty}. Delete it and settle up again.`);
    if (row.link_id && (await isPayout(user, row.link_id))) return fail("This is part of an office payout. Undo the payout to change it (Owed to me → Paid back).");
    // An entry on an archived account may stay there; anything else has to be one of your active accounts.
    const chosen = pickAccount(form.get("account_id"), acc);
    const accountId = chosen === "invalid" && row.account_id !== null && Number(form.get("account_id")) === row.account_id ? row.account_id : chosen;
    if (accountId === "invalid") return fail("Pick a valid account.");
    const amount = b.direction === "Income" ? b.gross : -split.mine || 0;
    if (row.reimbursed_by && (amount !== row.amount || b.entry_date !== row.entry_date || b.category_id !== row.category_id)) {
      return fail("The office already paid this back. Undo that payout first (Owed to me → Paid back), then change it.");
    }
    const changes: Omit<EntryRow, "link_id"> = {
      item: b.item,
      entry_date: b.entry_date,
      category_id: b.category_id,
      amount,
      note: b.note,
      payment_method: b.pm,
      account_id: accountId,
      // Only sent when it changes. An expense that was already paid back keeps its flag.
      reimbursable: row.reimbursed_by || (form.get("reimbursable") === "on" && b.direction === "Expense") === row.reimbursable ? undefined : !row.reimbursable,
    };

    // Rows saved together with this one: friends' shares are written again, the others follow a changed date.
    const linked = row.link_id ? (await getRows(user, { link: row.link_id })).filter((r) => r.id !== id) : [];
    // Friends' shares belong to the bill's first spending row. On its other rows (a part paid with points) they're left alone.
    const spending = new Set((await getCategories(true)).filter((c) => !c.is_income && (c.kind ?? "normal") === "normal").map((c) => c.id));
    const main = Math.min(id, ...linked.filter((r) => !r.counterparty && spending.has(r.category_id)).map((r) => r.id)) === id;
    const stored = linked.filter((r) => r.counterparty);
    if (!main && shares.length) return fail("Change the split on the main part of this bill, not on the part paid with points.");
    const oldShares = main ? stored : [];
    // The form says how many friends it was showing. If that's not what's stored, saving would drop someone's share.
    if (oldShares.length !== 2 * Number(form.get("shares_shown") ?? 0)) return fail("This bill's split was changed in the meantime. Reload the page and try again.");
    const others = linked.filter((r) => !oldShares.includes(r));
    const follow = b.entry_date !== row.entry_date ? others.map((r) => ({ id: r.id, entry_date: b.entry_date })) : [];
    if (follow.length && others.some((r) => r.reimbursed_by)) return fail("The office already paid part of this back. Undo that payout first (Owed to me → Paid back), then change the date.");
    if (!shares.length && !oldShares.length && !follow.length) {
      await updateEntry(user, id, changes);
    } else {
      const link = row.link_id ?? randomUUID();
      const theirs = await shareRows(user, acc, shares, { item: b.item, entry_date: b.entry_date, note: b.note, account_id: accountId ?? null, link_id: link });
      if (typeof theirs === "string") return fail(theirs);
      await applyChanges(user, { insert: theirs, update: [{ id, ...changes, link_id: link }, ...follow], remove: oldShares.map((r) => r.id) });
    }
  } catch (e) {
    return fail((e as Error).message);
  }
  refresh();
  return { ok: true };
}

export async function deleteEntriesAction(ids: number[]): Promise<ActionResult> {
  const user = await requireUser();
  const clean = ids.map(Number).filter(Number.isFinite);
  let count = 0;
  try {
    count = await deleteEntries(user, clean);
  } catch (e) {
    return fail((e as Error).message);
  }
  refresh();
  return { ok: true, message: `Deleted ${count} entr${count === 1 ? "y" : "ies"}` };
}

// ---------- accounts & transfers ----------

const KINDS: AccountKind[] = ["bank", "savings", "ewallet", "cash", "points", "credit"];

async function transferRows(user: string, opts: { from: number | null; to: number | null; amount: number; date: string; item: string; note: string }): Promise<EntryRow[] | string> {
  const { transfer } = await getSystemCategories();
  if (!transfer) return "Transfer category is missing. Run the accounts migration first.";
  const link = randomUUID();
  const base = { item: opts.item, entry_date: opts.date, category_id: transfer.id, note: opts.note, payment_method: null, link_id: link };
  return [
    { ...base, amount: -opts.amount, account_id: opts.from },
    { ...base, amount: opts.amount, account_id: opts.to },
  ];
}

export async function createAccountAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const acc = await getAccounts(user);
  if (!acc.ready) return fail("Run the accounts migration in Supabase first.");

  const name = String(form.get("name") ?? "").trim().slice(0, 40);
  const kind = String(form.get("kind") ?? "bank") as AccountKind;
  const start = money(form, "starting_balance", true);
  const date = String(form.get("entry_date") ?? "");
  if (!name) return fail("Give the account a name.");
  if (!KINDS.includes(kind)) return fail("Pick an account type.");
  if (Number.isNaN(start)) return fail("Starting balance must be a number.");
  if (start && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail("Pick a valid date for the starting balance.");

  try {
    const created = await insertAccount(user, name, kind, acc.accounts.length);
    if (start) {
      // Older entries without an account ("Unassigned") are used first, so they aren't counted twice.
      // Whatever is left is an opening balance: it raises the total but isn't income.
      const available = Math.max(await unassignedBalance(user), 0);
      const fromUnassigned = start > 0 ? Math.min(start, available) : 0;
      const opening = start - fromUnassigned;
      const item = `Starting balance · ${name}`;
      const rows: EntryRow[] = [];
      if (fromUnassigned > 0) {
        const moved = await transferRows(user, { from: null, to: created.id, amount: fromUnassigned, date, item, note: "" });
        if (typeof moved === "string") return fail(moved);
        rows.push(...moved);
      }
      if (opening !== 0) {
        const { transfer } = await getSystemCategories();
        if (!transfer) return fail("Transfer category is missing. Run the accounts migration first.");
        rows.push({ item, entry_date: date, category_id: transfer.id, amount: opening, note: "opening balance", payment_method: null, account_id: created.id, link_id: randomUUID() });
      }
      await insertEntries(user, rows);
    }
  } catch (e) {
    return fail((e as Error).message);
  }
  refresh();
  return { ok: true, message: `Added ${name}` };
}

export async function updateAccountAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const id = Number(form.get("id"));
  const name = String(form.get("name") ?? "").trim().slice(0, 40);
  const kind = String(form.get("kind") ?? "") as AccountKind;
  const archive = form.get("archive") === "1";
  if (!Number.isFinite(id)) return fail("Missing account id.");
  try {
    if (archive) {
      const bal = await accountBalance(user, id);
      if (Math.abs(bal) > 0.004) return fail("Move the remaining balance out (Transfer) before archiving this account.");
      await updateAccount(user, id, { archived: true });
    } else {
      if (!name) return fail("Give the account a name.");
      if (!KINDS.includes(kind)) return fail("Pick an account type.");
      await updateAccount(user, id, { name, kind });
    }
  } catch (e) {
    return fail((e as Error).message);
  }
  refresh();
  return { ok: true, message: archive ? "Account archived" : "Account updated" };
}

/** The rows for moving money between two accounts, from the fields of a form. */
async function moveRows(user: string, acc: AccountsState, form: FormData): Promise<EntryRow[] | string> {
  const from = pickAccount(form.get("from_account_id"), acc);
  const to = pickAccount(form.get("to_account_id"), acc);
  const amount = money(form, "amount");
  const date = String(form.get("entry_date") ?? "");
  if (typeof from !== "number" || typeof to !== "number" || from === to) return "Pick two of your accounts.";
  if (!amount || Number.isNaN(amount)) return "Enter an amount.";
  if (!isDate(date)) return "Pick a valid date.";
  return transferRows(user, { from, to, amount, date, item: `Transfer · ${accountName(acc, from)} → ${accountName(acc, to)}`, note: String(form.get("note") ?? "").trim() });
}

export async function transferAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const acc = await getAccounts(user);
  if (!acc.ready) return fail("Run the accounts migration in Supabase first.");

  const from = pickAccount(form.get("from_account_id"), acc);
  const to = pickAccount(form.get("to_account_id"), acc);
  const amount = money(form, "amount");
  const date = String(form.get("entry_date") ?? "");
  const note = String(form.get("note") ?? "").trim();
  const fee = money(form, "fee");
  const feeCategoryId = Number(form.get("fee_category_id"));
  if (from === "invalid" || to === "invalid" || from === undefined || to === undefined) return fail("Pick valid accounts.");
  if (from === to) return fail("Pick two different accounts.");
  if (!amount || Number.isNaN(amount)) return fail("Enter an amount.");
  if (Number.isNaN(fee)) return fail("Fee must be a number.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail("Pick a valid date.");

  const route = `${accountName(acc, from)} → ${accountName(acc, to)}`;
  try {
    const rows = await transferRows(user, { from, to, amount, date, item: `Transfer · ${route}`, note });
    if (typeof rows === "string") return fail(rows);
    if (fee > 0) {
      // The fee is real spending from the source account, linked to the transfer so they're deleted together.
      const feeCat = (await getCategories()).find((c) => c.id === feeCategoryId && !c.is_income);
      if (!feeCat) return fail("Pick a category for the fee.");
      rows.push({ item: `Transfer fee · ${route}`, entry_date: date, category_id: feeCat.id, amount: -fee, note: "", payment_method: null, account_id: from, link_id: rows[0].link_id });
    }
    await insertEntries(user, rows);
  } catch (e) {
    return fail((e as Error).message);
  }
  refresh();
  return { ok: true, message: "Transfer saved" };
}

/** Moves one entry to another account, or corrects its amount, without the form. Only for entries that stand on their own. */
export async function patchEntryAction(id: number, patch: { account_id?: number; amount?: number }): Promise<ActionResult> {
  const user = await requireUser();
  const acc = await getAccounts(user);
  const { account_id, amount } = patch;
  if (account_id !== undefined && !acc.accounts.some((a) => a.id === account_id && a.kind !== "receivable")) return fail("Pick a valid account.");
  if (amount !== undefined && (!Number.isFinite(amount) || !amount)) return fail("Enter an amount.");
  try {
    const [row] = await getRows(user, { ids: [id] });
    if (!row) return fail("This entry no longer exists. Reload the page.");
    if (row.link_id || row.counterparty || row.reimbursed_by) return fail("Something else was saved together with this one. Change it under Entries.");
    await updateEntry(user, id, { ...(account_id === undefined ? {} : { account_id }), ...(amount === undefined ? {} : { amount: round2(amount) }) });
  } catch (e) {
    return fail((e as Error).message);
  }
  refresh();
  return { ok: true };
}

// ---------- balance check ----------

export type BalanceResult = {
  id: number;
  actual: number; // what the bank shows
  counted: number; // what the entries add up to
  gap: number;
  last: string | null; // the day it was last right
  logged: number; // entries on this account since then
  clues: Clue[];
};
type Asked = { id: number; actual: number; found?: number }; // found: how far apart they were at first, before you fixed anything

async function compare(user: string, acc: AccountsState, list: Asked[]): Promise<BalanceResult[]> {
  const [entries, checks] = await Promise.all([getEntries(user, acc.accounts), getChecks(user)]);
  const last = lastChecks(entries, checks);
  const results = list.map(({ id, actual }) => {
    const rows = entries.filter((e) => e.account_id === id);
    const counted = round2(rows.reduce((s, e) => s + e.amount, 0));
    const since = last.get(id)?.at ?? null;
    return { id, actual: round2(actual), counted, gap: round2(actual - counted), last: since && dateOf(since), logged: rows.filter((e) => !since || (e.created_at ?? "") > since).length, since };
  });
  const others = results.filter((r) => r.gap).map(({ id, gap }) => ({ id, gap }));
  const day = (iso: string) => formatDate(iso).replace(/ \d{4}$/, "");
  return results.map(({ since, ...r }) => ({
    ...r,
    clues: findClues({ account: acc.accounts.find((a) => a.id === r.id)!, gap: r.gap, since, others, entries, accounts: acc.accounts, today: todayISO(), fmt: (n) => formatCurrency(n, user), day }),
  }));
}

/** Compares what the bank shows with what the entries add up to. Accounts that match are remembered as checked. */
export async function checkBalancesAction(list: Asked[]): Promise<ActionResult & { results?: BalanceResult[] }> {
  const user = await requireUser();
  const acc = await getAccounts(user);
  const asked = list.filter((x) => Number.isFinite(x.actual) && acc.accounts.some((a) => a.id === x.id && a.kind !== "receivable"));
  if (!asked.length) return fail("Enter what your bank or app shows.");
  try {
    const results = await compare(user, acc, asked);
    // Compared again after fixing something else: the ones that matched the first time (found = 0) are already remembered.
    const match = asked.filter((x) => x.found !== 0 && results.some((r) => r.id === x.id && !r.gap));
    await saveChecks(user, match.map((x) => ({ account_id: x.id, actual: round2(x.actual), found: round2(x.found ?? 0), apart: 0 })));
    if (match.length) refresh();
    return { ok: true, results };
  } catch (e) {
    return fail((e as Error).message);
  }
}

/**
 * Ends a check that still has a difference. correct: adds a one-sided correction, which changes the balance but isn't income
 * or spending. Otherwise it's only remembered how far apart they were.
 */
export async function closeCheckAction(list: (Asked & { correct: boolean })[]): Promise<ActionResult> {
  const user = await requireUser();
  const acc = await getAccounts(user);
  const asked = list.filter((x) => Number.isFinite(x.actual) && acc.accounts.some((a) => a.id === x.id && a.kind !== "receivable"));
  if (!asked.length) return fail("Pick a valid account.");
  try {
    const { transfer } = await getSystemCategories();
    if (!transfer) return fail("Transfer category is missing. Run the accounts migration first.");
    const rows: EntryRow[] = [];
    const checks = [];
    for (const { id, actual, found, correct } of asked) {
      const gap = round2(actual - (await accountBalance(user, id)));
      if (correct && gap) rows.push({ item: `Balance adjustment · ${accountName(acc, id)}`, entry_date: todayISO(), category_id: transfer.id, amount: gap, note: "balance adjustment", payment_method: null, account_id: id, link_id: randomUUID() });
      checks.push({ account_id: id, actual: round2(actual), found: round2(found ?? gap), apart: correct ? 0 : gap });
    }
    await insertEntries(user, rows);
    await saveChecks(user, checks);
  } catch (e) {
    return fail((e as Error).message);
  }
  refresh();
  return { ok: true };
}

// ---------- the list from your bank ----------

export type Logged = { id: number; item: string; amount: number; date: string; category_id: number; alone: boolean }; // alone: nothing else was saved with it
export type ListCheck = {
  account_id: number;
  counted: number; // what the entries add up to
  logged: { row: number; as: Logged[] }[];
  close: { row: number; as: Logged }[]; // logged with another amount
  drafts: ListDraft[]; // not logged yet
  only: Logged[]; // logged on this account, but the bank doesn't show it
};

/** Puts transactions from a screenshot next to the entries of one account. Without an account it finds out which one it is. */
export async function matchListAction(rows: Seen[], head: string, accountId: number | null): Promise<ActionResult & { check?: ListCheck }> {
  const user = await requireUser();
  const clean = rows.slice(0, 300).filter((r) => Number.isFinite(r.amount) && r.amount && (r.date === null || isDate(r.date)));
  if (clean.length !== rows.length) return fail("This list couldn't be compared. Try the screenshot again.");
  try {
    const acc = await getAccounts(user);
    if (!acc.accounts.some((a) => a.kind !== "receivable")) return fail("Add an account first (Accounts), so there's something to compare with.");
    const [entries, categories, names] = await Promise.all([getEntries(user, acc.accounts), getCategories(), getBankNames(user)]);
    const context = formContext(entries, acc.accounts);
    const today = todayISO();
    const id = accountId ?? pickBankAccount(clean, head, entries, acc.accounts, context.defaultAccountId, today, names);
    const account = acc.accounts.find((a) => a.id === id && a.kind !== "receivable");
    if (!account) return fail("Pick a valid account.");

    const start = entries.find((e) => e.account_id === account.id && e.item.startsWith("Starting balance · "))?.entry_date ?? null;
    const result = matchList(clean, movements(entries, account.id), start, today, names);
    const logged = ({ entry: e, amount }: Movement): Logged => ({ id: e.id, item: e.item.replace(/^Transfer · /, ""), amount, date: e.entry_date, category_id: e.category_id, alone: !e.link_id && !e.counterparty && !e.reimbursed_by });
    return {
      ok: true,
      check: {
        account_id: account.id,
        counted: round2(entries.filter((e) => e.account_id === account.id).reduce((s, e) => s + e.amount, 0)),
        logged: result.rows.flatMap((r, row) => (r.state === "logged" ? [{ row, as: r.with.map(logged) }] : [])),
        close: result.rows.flatMap((r, row) => (r.state === "close" ? [{ row, as: logged(r.with[0]) }] : [])),
        drafts: drafts(clean, result.rows, { account, accounts: acc.accounts, categories, memory: context.memory, names, user, today }),
        only: result.only.map(logged),
      },
    };
  } catch (e) {
    return fail((e as Error).message);
  }
}

/** Adds what was missing (all or nothing), and remembers what you call the shops in the list. */
export async function saveListAction(entries: [string, string][][], names: { name: string; item: string; category_id: number }[]): Promise<ActionResult> {
  const user = await requireUser();
  let ids: number[] = [];
  try {
    if (entries.length) {
      const saved = await saveMany(user, entries);
      if (typeof saved === "string") return fail(saved);
      ids = saved;
    }
  } catch (e) {
    return fail((e as Error).message);
  }
  try {
    await saveBankNames(user, names.slice(0, 300).filter((n) => n.name && n.item && Number.isInteger(n.category_id)));
  } catch (e) {
    console.error("Remembering shop names failed:", (e as Error).message); // the entries are in, and that's what counts
  }
  refresh();
  return { ok: true, ids };
}

// ---------- friends: settle up ----------

/**
 * A friend paid you back. What you actually received moves from "Owed to me" into the account it landed in,
 * so that account's balance stays exact. Any difference either stays on the person, or is closed:
 * a shortfall becomes your spending, an overpayment becomes income.
 */
export async function settleUpAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const acc = await getAccounts(user);
  if (!acc.ready) return fail("Run the accounts migration in Supabase first.");
  const receivables = acc.accounts.filter((a) => a.kind === "receivable");
  if (!receivables.length) return fail("Nobody owes you anything yet.");

  const person = cleanName(String(form.get("person") ?? ""));
  const received = money(form, "amount", true); // negative = you paid them back
  const date = String(form.get("entry_date") ?? "");
  const resolve = String(form.get("resolve") ?? "keep") === "close" ? "close" : "keep";
  const note = String(form.get("note") ?? "").trim().slice(0, 200);
  if (!person) return fail("Pick who paid you back.");
  if (Number.isNaN(received)) return fail("Amount received must be a number.");
  if (!isDate(date)) return fail("Pick a valid date.");

  // "Bought me something": they paid you back with food or a drink instead of a transfer. No account moves.
  const inKind = form.get("via") === "thing";
  const what = String(form.get("what") ?? "").trim().slice(0, 200);
  if (inKind && (!what || received <= 0)) return fail(received <= 0 ? "Enter what it cost." : "What did they buy you?");
  const into = pickAccount(form.get("account_id"), acc);
  if (!inKind && received !== 0 && (typeof into !== "number" || receivables.some((r) => r.id === into))) return fail("Pick the account the money went into.");

  try {
    // Recomputed here, not trusted from the form.
    const key = personKey(person);
    const owed = round2((await receivableRows(user, receivables.map((r) => r.id))).filter((r) => r.counterparty && personKey(r.counterparty) === key).reduce((s, r) => s + r.amount, 0));
    // The page may be out of date (another tab, a bill added since). Never settle an amount you weren't shown.
    if (Math.abs(owed) < 0.005) return fail(`${person} has already settled up, so nothing was saved.`);
    if (Math.abs(round2(Number(form.get("owed_shown") ?? NaN)) - owed) >= 0.005 || !form.has("owed_shown")) return fail(`What ${person} owes has changed in the meantime. Check the new amount above and save again.`);
    const plan = planSettle(owed, received, resolve);
    if (typeof plan === "string") return fail(plan);

    const owedTo = receivables[0];
    const categories = await getCategories();
    const { transfer } = await getSystemCategories();
    if (!transfer) return fail("Transfer category is missing. Run the accounts migration first.");
    const link = randomUUID();
    const common = { entry_date: date, link_id: link, counterparty: person, payment_method: null };
    const rows: EntryRow[] = [];

    if (inKind) {
      const cat = categories.find((c) => c.id === Number(form.get("thing_category_id")) && !c.is_income && (c.kind ?? "normal") === "normal");
      if (!cat) return fail("Pick a category for what they bought you.");
      rows.push({ ...common, item: what, category_id: cat.id, amount: -plan.received, note: note || `paid by ${person}`, account_id: owedTo.id });
    } else if (plan.received !== 0) {
      const route = plan.received > 0 ? `${person} → ${accountName(acc, into as number)}` : `${accountName(acc, into as number)} → ${person}`;
      const t = { ...common, item: `Settle up · ${route}`, category_id: transfer.id, note };
      rows.push({ ...t, amount: -plan.received, account_id: owedTo.id }, { ...t, amount: plan.received, account_id: into as number });
    }
    if (plan.letGo > 0) {
      const cat = categories.find((c) => c.id === Number(form.get("category_id")) && !c.is_income && (c.kind ?? "normal") === "normal");
      if (!cat) return fail("Pick a category for the part you're letting go.");
      rows.push({ ...common, item: `Let go · ${person}`, category_id: cat.id, amount: -plan.letGo, note: note || `rest of what ${person} owed`, account_id: owedTo.id });
    }
    if (plan.extraIncome > 0) {
      const cat = categories.find((c) => c.is_income && (c.kind ?? "normal") === "normal");
      if (!cat) return fail("Add an income category first.");
      rows.push({ ...common, item: `Extra from ${person}`, category_id: cat.id, amount: plan.extraIncome, note: note || `${person} paid more than owed`, account_id: owedTo.id });
    }
    const ids = await insertEntries(user, rows);

    refresh();
    const left = plan.remaining;
    return {
      ok: true,
      ids,
      message: Math.abs(left) < 0.005 ? `${person} is settled` : left > 0 ? `Saved · ${person} still owes the rest` : `Saved · you now owe ${person} the extra`,
    };
  } catch (e) {
    return fail((e as Error).message);
  }
}

// ---------- dinas: the office pays you back ----------

/**
 * Records one office payout: a single total covering the ticked expenses plus your allowance.
 * Each expense goes back into the category and month it came from, so that month's budget recovers, while the
 * money itself is dated when it arrived, so account balances stay true. What's left over is the allowance.
 */
export async function recordPayoutAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const acc = await getAccounts(user);
  if (!acc.ready) return fail("Run the accounts migration in Supabase first.");
  const into = pickAccount(form.get("account_id"), acc);
  if (typeof into !== "number" || acc.accounts.find((a) => a.id === into)?.kind === "receivable") return fail("Pick the account the money went into.");
  const received = money(form, "amount");
  const date = String(form.get("entry_date") ?? "");
  const note = String(form.get("note") ?? "").trim().slice(0, 200);
  if (!isDate(date)) return fail("Pick the date the money arrived.");

  const ids = [...new Set(form.getAll("item").map(Number).filter(Number.isFinite))];
  try {
    // Amounts are read again here, not trusted from the form.
    const items = ids.length ? (await getRows(user, { ids })).filter((r) => r.reimbursable && !r.reimbursed_by && r.amount < 0) : [];
    if (items.length !== ids.length) return fail("Some of these expenses were changed or already paid back. Reload and try again.");
    const plan = planPayout(items.map((r) => ({ id: r.id, item: r.item, amount: r.amount, category_id: r.category_id, date: r.budget_date ?? r.entry_date })), received);
    if (typeof plan === "string") return fail(plan);

    const categories = (await getCategories(true)).filter((c) => (c.kind ?? "normal") === "normal");
    const nameOf = (id: number) => categories.find((c) => c.id === id)?.name ?? "expenses";
    const payout = items.length ? randomUUID() : undefined; // ties the payout together, so undoing one part undoes all of it
    const common = { entry_date: date, account_id: into, payment_method: null, link_id: payout };
    const rows: EntryRow[] = plan.groups
      .filter((g) => g.amount > 0)
      .map((g) => ({
        ...common,
        item: `Paid back by office · ${nameOf(g.category_id)}`,
        category_id: g.category_id,
        amount: g.amount,
        note: [note, g.items.map((i) => `${i.item} ${formatDate(i.date).replace(/ \d{4}$/, "")}`).join(", ")].filter(Boolean).join(" · ").slice(0, 500),
        budget_date: g.lastDate,
      }));
    if (plan.extra > 0) {
      const cat = categories.find((c) => c.id === Number(form.get("extra_category_id"))) ?? categories.find((c) => c.is_income);
      if (!cat) return fail("Pick what the allowance counts as.");
      // As income it counts when it arrives. In a spending category it lowers what the trip's month cost you.
      const tripDate = plan.groups.at(-1)?.lastDate ?? null;
      rows.push({ ...common, item: "Dinas allowance", category_id: cat.id, amount: plan.extra, note, budget_date: cat.is_income ? null : tripDate });
    }
    if (payout) await applyChanges(user, { insert: rows, update: items.map((r) => ({ id: r.id, reimbursed_by: payout, if_awaiting: true })) });
    else await insertEntries(user, rows);
  } catch (e) {
    return fail((e as Error).message);
  }
  refresh();
  return { ok: true, message: `Payout saved into ${accountName(acc, into)}` };
}

// ---------- plan: budgets & recurring ----------

export async function saveBudgetsAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const categories = (await getCategories()).filter((c) => !c.is_income && (c.kind ?? "normal") === "normal");
  const rows = categories.map((c) => ({ category_id: c.id, amount: money(form, `budget_${c.id}`) }));
  if (rows.some((r) => Number.isNaN(r.amount))) return fail("Budgets must be numbers.");
  try {
    await saveBudgets(user, rows);
  } catch (e) {
    return fail((e as Error).message);
  }
  refresh();
  return { ok: true, message: "Budgets saved" };
}

export async function createRecurringAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const isTransfer = String(form.get("direction") ?? "") === "Transfer";
  const day = Number(form.get("day_of_month"));
  const hour = Number(form.get("hour") ?? 0);
  if (!Number.isInteger(day) || day < 1 || day > 31) return fail("Pick a day between 1 and 31.");
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return fail("Pick a valid time.");
  const acc = await getAccounts(user);
  const accountId = pickAccount(form.get("account_id"), acc);
  if (accountId === "invalid") return fail("Pick a valid account.");

  let rule: { item: string; category_id: number; amount: number; to_account_id: number | null; note: string; payment_method: string | null };
  if (isTransfer) {
    // e.g. monthly savings: moves money between two accounts; not income or spending.
    const item = String(form.get("item") ?? "").trim();
    const amount = money(form, "amount");
    const toId = pickAccount(form.get("to_account_id"), acc);
    if (!item) return fail("Give it a name, e.g. Monthly savings.");
    if (!amount || Number.isNaN(amount)) return fail("Enter an amount.");
    if (typeof accountId !== "number" || typeof toId !== "number") return fail("Pick both accounts.");
    if (accountId === toId) return fail("Pick two different accounts.");
    const { transfer } = await getSystemCategories();
    if (!transfer) return fail("Transfer category is missing. Run the accounts migration first.");
    rule = { item, category_id: transfer.id, amount, to_account_id: toId, note: String(form.get("note") ?? "").trim(), payment_method: null };
  } else {
    // Same validation as a normal entry; the date isn't used for rules.
    const fields = new FormData();
    form.forEach((v, k) => fields.append(k, v));
    fields.set("entry_date", "2000-01-01");
    const b = parseBase(fields, user);
    if (typeof b === "string") return fail(b);
    const category = (await getCategories()).find((c) => c.id === b.category_id);
    if (!category) return fail("Pick a category.");
    rule = { item: b.item, category_id: b.category_id, amount: b.direction === "Income" ? b.gross : -b.gross, to_account_id: null, note: b.note, payment_method: b.pm };
  }

  // Unless "add this month now" is ticked, a day that has already passed this month starts next month.
  const today = todayISO();
  const month = today.slice(0, 7);
  const addNow = form.get("add_now") === "1";
  const passed = Number(today.slice(8, 10)) > day; // today itself still counts as due (from its time)

  try {
    await insertRecurring(user, {
      ...rule,
      account_id: accountId ?? null,
      day_of_month: day,
      hour,
      last_run_month: passed && !addNow ? month : null,
    });
    await runRecurring(user); // adds it now if it's due (or "add this month" was ticked)
  } catch (e) {
    return fail((e as Error).message);
  }
  refresh();
  return { ok: true, message: addNow && passed ? "Recurring entry saved and this month's entry added" : "Recurring entry saved" };
}

export async function toggleRecurringAction(id: number, active: boolean): Promise<ActionResult> {
  const user = await requireUser();
  try {
    await updateRecurring(user, id, { active });
    if (active) await runRecurring(user); // a resumed rule that's already due is added right away
  } catch (e) {
    return fail((e as Error).message);
  }
  refresh();
  return { ok: true, message: active ? "Resumed" : "Paused" };
}

export async function deleteRecurringAction(id: number): Promise<ActionResult> {
  const user = await requireUser();
  try {
    await deleteRecurring(user, id);
  } catch (e) {
    return fail((e as Error).message);
  }
  refresh();
  return { ok: true, message: "Recurring entry deleted (past entries are kept)" };
}

// ---------- from your bank and phone ----------

/** A transfer from the card, and the bank's fee as spending from the same account when there was one. */
async function moveWithFee(user: string, acc: AccountsState, form: FormData): Promise<EntryRow[] | string> {
  const rows = await moveRows(user, acc, form);
  if (typeof rows === "string") return rows;
  const fee = money(form, "fee");
  if (Number.isNaN(fee)) return "The fee must be a number.";
  if (fee > 0) {
    const cat = (await getCategories()).find((c) => c.id === Number(form.get("fee_category_id")) && !c.is_income && (c.kind ?? "normal") === "normal");
    if (!cat) return "Pick a category for the fee.";
    const from = rows[0];
    rows.push({ item: from.item.replace(/^Transfer · /, "Transfer fee · "), entry_date: from.entry_date, category_id: cat.id, amount: -fee, note: "", payment_method: null, account_id: from.account_id, link_id: from.link_id });
  }
  return rows;
}

const squashName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Adds one message from your bank or phone, as you set it on its card (the same fields as the Add page).
 * It's taken first, so a double tap or a second tab can't add it twice, and put back if saving fails.
 */
export async function addFromInboxAction(id: number, fields: [string, string][]): Promise<ActionResult> {
  const user = await requireUser();
  let item;
  try {
    item = await claimInbox(user, id);
  } catch (e) {
    return fail((e as Error).message);
  }
  if (!item) return fail("This one was already added or crossed out. Reload the page.");
  const putBack = async (error: string) => {
    await setInbox(user, id, { status: "new" }, "added").catch(() => undefined);
    return fail(error);
  };
  const form = new FormData();
  for (const [k, v] of fields) form.append(k, v);
  const direction = String(form.get("direction") ?? "");
  try {
    const acc = await getAccounts(user);
    let ids: number[];
    if (form.get("person")) {
      // A friend paying you back: exactly like Owed to me → They paid, whatever is left stays owed.
      form.set("resolve", "keep");
      const r = await settleUpAction(null, form);
      if (!r.ok) return putBack(r.error ?? "Couldn't save. Try again.");
      ids = r.ids ?? [];
    } else {
      const built = direction === "Transfer" ? await moveWithFee(user, acc, form) : await entryRows(user, acc, form);
      if (typeof built === "string") return putBack(built);
      ids = await insertEntries(user, "rows" in built ? built.rows : built);
    }
    await setInbox(user, id, { entry_ids: ids });

    // Next time: this hint is this account, and what the bank calls it is this item and category. Not worth failing over.
    const num = (k: string) => (form.get(k) ? Number(form.get(k)) : null);
    const hints: [string | null, number | null][] =
      direction === "Transfer" ? [[item.from_hint, num("from_account_id")], [item.to_hint, num("to_account_id")]]
      : direction === "Income" || form.get("person") ? [[item.to_hint, num("account_id")]]
      : [[item.from_hint, num("account_id")]];
    const named = !form.get("person") && direction !== "Transfer" && item.item.trim() && squashName(item.item) !== squashName(item.app) && !/^(top up|transfer$)/i.test(item.item.trim());
    await Promise.all([
      saveHints(user, hints.filter(([, a]) => a !== null && acc.accounts.some((x) => x.id === a && x.kind !== "receivable"))),
      named ? saveBankNames(user, [{ name: item.item, item: String(form.get("item") ?? "").trim(), category_id: Number(form.get("category_id")) }]) : undefined,
    ]).catch(() => undefined);
    refresh();
    return { ok: true, ids };
  } catch (e) {
    return putBack((e as Error).message);
  }
}

/** ✕: not something to add (a wrong reading, or the same money as another message). */
export async function dismissInboxAction(id: number): Promise<ActionResult> {
  const user = await requireUser();
  try {
    if (!(await setInbox(user, id, { status: "dismissed" }, "new"))) return fail("This one was already added or crossed out. Reload the page.");
  } catch (e) {
    return fail((e as Error).message);
  }
  refresh();
  return { ok: true };
}

/** Back to waiting: a crossed-out one you want after all, or one you added and want to undo (its entries are deleted). */
export async function restoreInboxAction(id: number): Promise<ActionResult> {
  const user = await requireUser();
  try {
    const item = await getInboxItem(user, id);
    if (!item || item.status === "new") return fail("This one is already waiting. Reload the page.");
    if (item.status === "dismissed") {
      if (!(await setInbox(user, id, { status: "new" }, "dismissed"))) return fail("It changed in the meantime. Reload the page.");
    } else {
      if (!item.entry_ids.length) return fail("Change what it became under Entries.");
      if (!(await setInbox(user, id, { status: "new", entry_ids: [] }, "added"))) return fail("It changed in the meantime. Reload the page.");
      try {
        await deleteEntries(user, item.entry_ids);
      } catch (e) {
        await setInbox(user, id, { status: "added", entry_ids: item.entry_ids }, "new").catch(() => undefined);
        return fail((e as Error).message);
      }
    }
  } catch (e) {
    return fail((e as Error).message);
  }
  refresh();
  return { ok: true };
}
