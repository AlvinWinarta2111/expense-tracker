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
  getAccounts,
  getCategories,
  getSystemCategories,
  insertAccount,
  insertEntries,
  markReimbursed,
  supabase,
  todayISO,
  unassignedBalance,
  updateAccount,
  updateEntry,
  type EntryRow,
} from "@/lib/data";
import { allowanceTotals, type AllowanceCounts } from "@/lib/reimburse";
import type { AccountKind, AccountsState } from "@/lib/types";

export type SavedSummary = {
  item: string;
  amount: number; // signed, full bill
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

  // Everything saved by one action shares a link_id, so deleting any of it deletes all of it.
  const link = cashback || points || topup ? randomUUID() : undefined;
  const common = { entry_date: b.entry_date, link_id: link };
  // Office pays it back (dinas): flag the expense rows so they show as awaiting reimbursement.
  const reimbursable = b.direction === "Expense" && form.get("reimbursable") === "on" ? true : undefined;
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
    // The bill is stored at full price, split by what actually paid for it.
    const cashPart = b.gross - points;
    if (cashPart > 0) {
      rows.push({ ...common, item: b.item, category_id: b.category_id, amount: -cashPart, note: b.note, payment_method: b.pm, account_id: accountId, reimbursable });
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
        reimbursable,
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
      amount: b.direction === "Income" ? b.gross : -b.gross,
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
  // Only sent when it's ticked or was ticked before, so editing works before the reimbursements migration.
  const ticked = b.direction === "Expense" && form.get("reimbursable") === "on";
  const reimbursable = ticked || form.get("was_reimbursable") === "1" ? ticked : undefined;
  try {
    await updateEntry(user, id, {
      reimbursable,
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

// ---------- reimbursements (dinas) ----------

const count = (form: FormData, field: string) => {
  const n = Number(String(form.get(field) ?? "").trim() || 0);
  return Number.isInteger(n) && n >= 0 && n <= 366 ? n : NaN;
};

/**
 * Records one office payout: pays back the ticked dinas expenses and the daily allowance.
 * Each part goes back into the category it came from, dated when the money arrived (so balances are right)
 * but counted toward the trip's month (budget_date), so that month's budget recovers.
 */
export async function recordReimbursementAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const acc = await getAccounts(user);
  if (!acc.ready) return fail("Reimbursements need accounts.");
  const accountId = pickAccount(form.get("account_id"), acc);
  if (typeof accountId !== "number") return fail("Pick the account the money arrived in.");
  const received = String(form.get("entry_date") ?? "");
  const tripDate = String(form.get("trip_date") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(received)) return fail("Pick the date the money arrived.");
  const note = String(form.get("note") ?? "").trim().slice(0, 200);

  const counts: AllowanceCounts = { breakfast: count(form, "breakfast"), lunch: count(form, "lunch"), dinner: count(form, "dinner"), pocket: count(form, "pocket") };
  if (Object.values(counts).some(Number.isNaN)) return fail("Allowance counts must be whole numbers.");
  const allowance = allowanceTotals(counts);
  if ((allowance.meals || allowance.pocket) && !/^\d{4}-\d{2}-\d{2}$/.test(tripDate)) return fail("Pick the trip's last day for the allowance.");

  const ids = form.getAll("item").map(Number).filter(Number.isFinite);
  type Pending = { id: number; item: string; amount: number; category_id: number; entry_date: string; budget_date: string | null };
  let items: Pending[] = [];
  if (ids.length) {
    const { data, error } = await supabase()
      .from("entries")
      .select("id, item, amount, category_id, entry_date, budget_date")
      .eq("user_id", user)
      .eq("reimbursable", true)
      .is("reimbursed_by", null)
      .lt("amount", 0)
      .in("id", ids);
    if (error) return fail(error.message);
    items = ((data ?? []) as (Omit<Pending, "amount"> & { amount: number | string })[]).map((r) => ({ ...r, amount: Number(r.amount) }));
    if (items.length !== ids.length) return fail("Some of those items were already reimbursed or changed. Reload and try again.");
  }

  const categories = await getCategories(true);
  const catById = new Map(categories.map((c) => [c.id, c]));
  const mealCat = catById.get(Number(form.get("meal_category_id")));
  const pocketCat = catById.get(Number(form.get("pocket_category_id")));
  if (allowance.meals && (!mealCat || (mealCat.kind ?? "normal") !== "normal")) return fail("Pick a category for the meal allowance.");
  if (allowance.pocket && (!pocketCat || (pocketCat.kind ?? "normal") !== "normal")) return fail("Pick a category for the pocket money.");

  const payout = randomUUID();
  const base = { entry_date: received, account_id: accountId, link_id: payout, payment_method: null };
  const rows: EntryRow[] = [];

  // One row per category and month, so each month's budget gets back exactly what it spent.
  const groups = new Map<string, Pending[]>();
  for (const it of items) {
    const statDate = it.budget_date ?? it.entry_date;
    const key = `${it.category_id}|${statDate.slice(0, 7)}`;
    groups.set(key, [...(groups.get(key) ?? []), it]);
  }
  for (const group of groups.values()) {
    const cat = catById.get(group[0].category_id);
    const lastDate = group.map((g) => g.budget_date ?? g.entry_date).sort().at(-1)!;
    const list = group.map((g) => `${g.item} ${g.entry_date.slice(8)}/${g.entry_date.slice(5, 7)}`).join(", ");
    rows.push({
      ...base,
      item: `Reimbursement · ${cat?.name ?? "dinas"}`,
      category_id: group[0].category_id,
      amount: group.reduce((s, g) => s - g.amount, 0),
      note: [note, list].filter(Boolean).join(" · ").slice(0, 500),
      budget_date: lastDate,
    });
  }
  const parts = (["breakfast", "lunch", "dinner"] as const).filter((k) => counts[k]).map((k) => `${counts[k]} ${k}`).join(", ");
  if (allowance.meals) {
    rows.push({ ...base, item: "Dinas allowance · meals", category_id: mealCat!.id, amount: allowance.meals, note: [note, parts].filter(Boolean).join(" · "), budget_date: tripDate });
  }
  if (allowance.pocket) {
    rows.push({ ...base, item: "Dinas allowance · pocket money", category_id: pocketCat!.id, amount: allowance.pocket, note: [note, `${counts.pocket} day${counts.pocket === 1 ? "" : "s"}`].filter(Boolean).join(" · "), budget_date: tripDate });
  }
  if (!rows.length) return fail("Tick at least one expense or enter the allowance.");

  const total = rows.reduce((s, r) => s + r.amount, 0);
  const expected = money(form, "received_amount");
  if (Number.isNaN(expected)) return fail("Amount received must be a number.");
  if (expected && Math.abs(expected - total) > 0.5) {
    return fail(
      `You received ${expected.toLocaleString("id-ID")} but the ticked items and allowance add up to ${total.toLocaleString("id-ID")} ` +
        `(${expected > total ? "+" : "−"}${Math.abs(expected - total).toLocaleString("id-ID")}). Fix the ticks or meal counts, or clear "Amount received" to save anyway.`,
    );
  }

  try {
    await insertEntries(user, rows);
    if (items.length) {
      const marked = await markReimbursed(user, items.map((i) => i.id), payout);
      if (marked !== items.length) {
        throw new Error("Some items were reimbursed at the same time. Nothing was saved, reload and try again.");
      }
    }
  } catch (e) {
    // Undo a half-saved payout (also un-marks any expenses it marked).
    await rollbackPayout(user, payout);
    return fail((e as Error).message);
  }
  refresh();
  return { ok: true, message: `Recorded ${total.toLocaleString("id-ID")} from the office into ${accountName(acc, accountId)}` };
}

async function rollbackPayout(user: string, payout: string) {
  try {
    const { data } = await supabase().from("entries").select("id").eq("user_id", user).eq("link_id", payout);
    const ids = (data ?? []).map((r: { id: number }) => r.id);
    if (ids.length) await deleteEntries(user, ids);
    else await supabase().from("entries").update({ reimbursed_by: null }).eq("user_id", user).eq("reimbursed_by", payout);
  } catch (e) {
    console.error("reimbursement rollback failed:", (e as Error).message);
  }
}
