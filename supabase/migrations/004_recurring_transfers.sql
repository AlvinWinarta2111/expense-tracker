-- EMS update 4: recurring transfers (e.g. monthly savings) and an earliest time for recurring entries.
-- Additive and safe to run twice.

-- Set for transfer rules: money moves from account_id to to_account_id (amount = the positive amount moved).
alter table public.recurring
  add column if not exists to_account_id bigint references public.accounts(id) on delete set null;

-- Earliest hour (Asia/Jakarta, 0-23) on the due day, e.g. 15 for a salary that arrives around 3pm.
alter table public.recurring
  add column if not exists hour int not null default 0 check (hour between 0 and 23);
