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
  deleteEntries,
  ensureReceivable,
  receivableRows,
  getAccounts,
  getCategories,
  getSystemCategories,
  insertAccount,
  insertEntries,
  todayISO,
  unassignedBalance,
  updateAccount,
  updateEntry,
  type EntryRow,
} from "@/lib/data";
import type { AccountKind, AccountsState } from "@/lib/types";
import { cleanName, parseShares, personKey, planSettle, round2, splitBill, type Share } from "@/lib/split";

export type SavedSummary = {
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
  others: Share[]; // paid for other people: they owe you this
};

export type ActionResult = { ok: boolean; error?: string; saved?: SavedSummary; message?: string };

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
  const entry_date = String(form.get("entry_date") ?? "");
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

// ---------- entries ----------

export async function addEntryAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const b = parseBase(form, user);
  if (typeof b === "string") return fail(b);

  const acc = await getAccounts(user);
  const accountId = pickAccount(form.get("account_id"), acc);
  if (accountId === "invalid") return fail("Pick a valid account.");

  const cashback = b.direction === "Expense" ? money(form, "cashback") : 0;
  const points = b.direction === "Expense" ? money(form, "points_used") : 0;
  if (Number.isNaN(cashback) || Number.isNaN(points)) return fail("Cashback and points must be numbers.");
  if ((cashback || points) && !acc.ready) return fail("Cashback and points need accounts. Run the accounts migration first.");
  if (points > b.gross) return fail("Points used can't be more than the bill.");

  const pointsAccount = points ? pickAccount(form.get("points_account_id"), acc) : null;
  const cashbackAccount = cashback ? pickAccount(form.get("cashback_account_id"), acc) : null;
  if (points && typeof pointsAccount !== "number") return fail("Pick which account the points were paid from.");
  if (cashback && typeof cashbackAccount !== "number") return fail("Pick which account the cashback went into.");

  // "Top up first": money moved into the paying account right before paying (e.g. bank → e-wallet).
  const topup = b.direction === "Expense" ? money(form, "topup_amount") : 0;
  if (Number.isNaN(topup)) return fail("Top-up amount must be a number.");
  const topupAccount = topup ? pickAccount(form.get("topup_account_id"), acc) : null;
  if (topup) {
    if (!acc.ready) return fail("Top-ups need accounts. Run the accounts migration first.");
    if (typeof accountId !== "number") return fail("Pick the account you paid from, so the top-up has somewhere to go.");
    if (typeof topupAccount !== "number") return fail("Pick which account the top-up came from.");
    if (topupAccount === accountId) return fail("The top-up has to come from a different account than the one you paid from.");
  }

  // "Paid for others": their shares go to "Owed to me" instead of your spending.
  const shares = b.direction === "Expense" ? parseShares(form.getAll("share_name").map(String), form.getAll("share_amount").map(String)) : [];
  if (typeof shares === "string") return fail(shares);
  if (shares.length && !acc.ready) return fail("Paying for others needs accounts. Run the accounts migration first.");
  const split = splitBill(b.gross, points, shares);
  if (typeof split === "string") return fail(split);

  // Everything saved by one action shares a link_id, so deleting any of it deletes all of it.
  const link = cashback || points || topup || shares.length ? randomUUID() : undefined;
  const common = { entry_date: b.entry_date, link_id: link };
  const rows: EntryRow[] = [];

  if (topup > 0) {
    const { transfer } = await getSystemCategories();
    if (!transfer) return fail("Transfer category is missing. Run the accounts migration first.");
    const t = { ...common, item: `Transfer · ${accountName(acc, topupAccount as number)} → ${accountName(acc, accountId as number)}`, category_id: transfer.id, note: `top-up for ${b.item}`, payment_method: null };
    rows.push({ ...t, amount: -topup, account_id: topupAccount as number }, { ...t, amount: topup, account_id: accountId as number });
  }

  if (b.direction === "Income") {
    rows.push({ ...common, item: b.item, category_id: b.category_id, amount: b.gross, note: b.note, payment_method: b.pm, account_id: accountId });
  } else {
    // The bill is stored at full price, split by what actually paid for it,
    // minus the part you paid for other people (that goes to "Owed to me" below).
    if (split.mineFromCash > 0) {
      rows.push({ ...common, item: b.item, category_id: b.category_id, amount: -split.mineFromCash, note: b.note, payment_method: b.pm, account_id: accountId });
    }
    if (shares.length) {
      const { transfer } = await getSystemCategories();
      if (!transfer) return fail("Transfer category is missing. Run the accounts migration first.");
      let owedTo;
      try {
        owedTo = await ensureReceivable(user, acc);
      } catch (e) {
        return fail(`Couldn't set up "Owed to me": ${(e as Error).message}. Run supabase/migrations/005_paid_for_others.sql first.`);
      }
      for (const s of shares) {
        const t = { ...common, item: `Paid for ${s.name} · ${b.item}`, category_id: transfer.id, note: b.note, payment_method: null, counterparty: s.name };
        rows.push({ ...t, amount: -s.amount, account_id: accountId }, { ...t, amount: s.amount, account_id: owedTo.id });
      }
    }
    if (points > 0) {
      rows.push({
        ...common,
        item: b.item,
        category_id: b.category_id,
        amount: -points,
        note: [b.note, "paid with points"].filter(Boolean).join(" · "),
        payment_method: null,
        account_id: pointsAccount as number,
      });
    }
    if (cashback > 0) {
      const { cashback: cbCat } = await getSystemCategories();
      if (!cbCat) return fail("Cashback category is missing. Run the accounts migration first.");
      rows.push({ ...common, item: `Cashback · ${b.item}`, category_id: cbCat.id, amount: cashback, note: "", payment_method: null, account_id: cashbackAccount as number });
    }
  }

  try {
    await insertEntries(user, rows);
  } catch (e) {
    return fail((e as Error).message);
  }
  refresh();
  return {
    ok: true,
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
    },
  };
}

export async function updateEntryAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const id = Number(form.get("id"));
  if (!Number.isFinite(id)) return fail("Missing entry id.");
  const b = parseBase(form, user);
  if (typeof b === "string") return fail(b);
  const acc = await getAccounts(user);
  const accountId = pickAccount(form.get("account_id"), acc);
  if (accountId === "invalid") return fail("Pick a valid account.");
  try {
    await updateEntry(user, id, {
      item: b.item,
      entry_date: b.entry_date,
      category_id: b.category_id,
      amount: b.direction === "Income" ? b.gross : -b.gross,
      note: b.note,
      payment_method: b.pm,
      account_id: accountId,
    });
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

const KINDS: AccountKind[] = ["bank", "ewallet", "cash", "points", "credit"];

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

export async function adjustBalanceAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const acc = await getAccounts(user);
  const id = Number(form.get("id"));
  const account = acc.accounts.find((a) => a.id === id);
  if (!account) return fail("Pick a valid account.");
  const actual = money(form, "actual_balance", true);
  const date = String(form.get("entry_date") ?? "");
  if (String(form.get("actual_balance") ?? "").trim() === "" || Number.isNaN(actual)) return fail("Enter the balance your bank/app shows.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail("Pick a valid date.");

  try {
    const current = await accountBalance(user, id);
    const diff = Math.round((actual - current) * 100) / 100;
    if (Math.abs(diff) < 0.005) return { ok: true, message: `${account.name} already matches` };
    const { transfer } = await getSystemCategories();
    if (!transfer) return fail("Transfer category is missing. Run the accounts migration first.");
    // A one-sided correction: changes the balance, but isn't income or spending.
    await insertEntries(user, [
      { item: `Balance adjustment · ${account.name}`, entry_date: date, category_id: transfer.id, amount: diff, note: "balance adjustment", payment_method: null, account_id: id, link_id: randomUUID() },
    ]);
  } catch (e) {
    return fail((e as Error).message);
  }
  refresh();
  return { ok: true, message: `${account.name} adjusted` };
}

// ---------- paid for others: settle up ----------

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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail("Pick a valid date.");

  const into = pickAccount(form.get("account_id"), acc);
  if (received !== 0 && (typeof into !== "number" || receivables.some((r) => r.id === into))) return fail("Pick the account the money went into.");

  try {
    // Recomputed here, not trusted from the form.
    const key = personKey(person);
    const owed = round2((await receivableRows(user, receivables.map((r) => r.id))).filter((r) => r.counterparty && personKey(r.counterparty) === key).reduce((s, r) => s + r.amount, 0));
    const plan = planSettle(owed, received, resolve);
    if (typeof plan === "string") return fail(plan);

    const owedTo = receivables[0];
    const categories = await getCategories();
    const { transfer } = await getSystemCategories();
    if (!transfer) return fail("Transfer category is missing. Run the accounts migration first.");
    const link = randomUUID();
    const common = { entry_date: date, link_id: link, counterparty: person, payment_method: null };
    const rows: EntryRow[] = [];

    if (plan.received !== 0) {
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
    await insertEntries(user, rows);

    refresh();
    const left = plan.remaining;
    return {
      ok: true,
      message: Math.abs(left) < 0.005 ? `${person} is settled` : left > 0 ? `Saved · ${person} still owes the rest` : `Saved · you now owe ${person} the extra`,
    };
  } catch (e) {
    return fail((e as Error).message);
  }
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
