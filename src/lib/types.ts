export type CategoryKind = "normal" | "transfer" | "cashback";

export type Category = {
  id: number;
  name: string;
  is_income: boolean;
  color: string;
  archived: boolean;
  sort_order: number;
  kind?: CategoryKind; // missing before the accounts migration
};

export type AccountKind = "bank" | "ewallet" | "cash" | "points" | "credit";

export type Account = {
  id: number;
  user_id: string;
  name: string;
  kind: AccountKind;
  archived: boolean;
  sort_order: number;
};

/** ready = false means the accounts migration hasn't been run yet; the app then works without accounts. */
export type AccountsState = { ready: boolean; accounts: Account[] };

export type Entry = {
  id: number;
  item: string;
  entry_date: string; // YYYY-MM-DD
  category_id: number;
  amount: number; // positive = money in, negative = money out
  note: string | null;
  payment_method: string | null;
  category_name: string | null;
  category_color: string | null;
  is_income: boolean;
  kind: CategoryKind; // normal entry, transfer leg, or cashback
  account_id: number | null;
  account_name: string | null;
  link_id: string | null;
  reimbursable: boolean; // office pays this back (dinas)
  reimbursed_by: string | null; // payout link_id once paid back
  budget_date: string | null; // date it counts toward for stats/budgets; null = entry_date
  running_balance: number;
  month: string; // YYYY-MM the entry counts toward for income/spending/budgets (budget_date ?? entry_date)
};
