-- EMS update 5: "Paid for others" and "Settle up".
-- Additive and safe to run twice.
--
-- When you pay a bill that includes other people's shares, their part is moved into a hidden
-- "Owed to me" account (kind 'receivable') instead of being counted as your spending.
-- When they pay you back, Settle up moves what you actually received from "Owed to me" into the
-- account it landed in, so bank balances stay exact even when the amount doesn't match.

-- 1) Allow the new account kind.
alter table public.accounts drop constraint if exists accounts_kind_check;
alter table public.accounts
  add constraint accounts_kind_check
  check (kind in ('bank', 'ewallet', 'cash', 'points', 'credit', 'receivable'));

-- 2) Who an entry is with (the friend who owes you, or who paid you back). Null for ordinary entries.
alter table public.entries add column if not exists counterparty text;
create index if not exists entries_counterparty_idx
  on public.entries (user_id, counterparty)
  where counterparty is not null;
