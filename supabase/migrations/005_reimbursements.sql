-- EMS update 5: office reimbursements (dinas) and daily allowance.
-- Additive and safe to run twice.

-- Expense the office will pay back. Counts toward the budget until it's reimbursed.
alter table public.entries
  add column if not exists reimbursable boolean not null default false;

-- Set on a reimbursable expense once the payout is recorded: the payout's link_id.
alter table public.entries
  add column if not exists reimbursed_by uuid;

-- Date the entry counts toward for income/spending/budgets (null = entry_date).
-- A payout received in January for a December trip has entry_date in January (when the money arrived,
-- so account balances stay true) and budget_date in December (so December's budget recovers).
alter table public.entries
  add column if not exists budget_date date;

create index if not exists entries_pending_reimbursement
  on public.entries (user_id)
  where reimbursable and reimbursed_by is null;
