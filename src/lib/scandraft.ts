// What a scanned bill fills in on the entry form. Tested in scandraft.test.ts.
import type { Bill } from "./bill.ts";
import type { FormContext } from "./context.ts";
import { parseQuick } from "./quickadd.ts";
import type { Account, Category } from "./types.ts";

export type ScanFields = { item: string; amount: number; date: string; category_id?: number; account_id?: number | null };

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * The shop you've been to before brings back its category and account, like in quick add. For a new one the dishes give
 * the category away. If the bill says it was paid with one of your accounts ("GoPay 139.000"), that one is used.
 */
export function scanFields(bill: Bill, ctx: { today: string; accounts: Account[]; categories: Category[]; context: FormContext }): ScanFields {
  const accounts = ctx.accounts.filter((a) => a.kind !== "receivable");
  const guess = (text: string) =>
    parseQuick(text, { today: ctx.today, accounts: [], categories: ctx.categories, memory: ctx.context.memory, people: [], defaultAccountId: null, wholeNumbersAreAmounts: false });
  const known = bill.merchant ? ctx.context.memory.find((m) => m.key === bill.merchant.toLowerCase()) : undefined;
  const shop = bill.merchant ? guess(bill.merchant) : null;
  const dishes = guess(bill.items.slice(0, 15).map((i) => i.name).join(" "));
  const category = [shop, dishes].find((g) => g?.categorySure && g.direction === "Expense")?.category_id;
  const paid = plain(bill.paidWith ?? "");
  const account = accounts.find((a) => a.kind !== "points" && plain(a.name).length > 2 && paid.includes(plain(a.name)));
  const usual = accounts.find((a) => a.id === known?.account_id);
  return {
    item: known?.item ?? (bill.merchant || "Bill"),
    amount: bill.total,
    date: bill.date ?? ctx.today,
    ...(category ? { category_id: category } : {}),
    ...(account ?? usual ? { account_id: (account ?? usual)!.id } : {}),
  };
}
