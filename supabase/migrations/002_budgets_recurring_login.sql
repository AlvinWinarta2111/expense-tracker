-- EMS update 2: monthly budgets, recurring entries, login attempt limits,
-- and access for the server-side secret key.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run. Safe to run twice.

-- 1) Monthly budget per category (same amount every month)
create table if not exists public.budgets (
  user_id      text not null,
  category_id  bigint not null references public.categories(id) on delete cascade,
  amount       numeric(14,2) not null check (amount > 0),
  primary key (user_id, category_id)
);

-- 2) Recurring entries (kos rent, subscriptions, salary...) created automatically each month
create table if not exists public.recurring (
  id              bigint generated always as identity primary key,
  user_id         text not null,
  item            text not null,
  category_id     bigint not null references public.categories(id),
  amount          numeric(14,2) not null,            -- positive = income, negative = expense
  account_id      bigint references public.accounts(id) on delete set null,
  day_of_month    int not null check (day_of_month between 1 and 31),
  note            text not null default '',
  payment_method  text,
  active          boolean not null default true,
  last_run_month  text,                               -- 'YYYY-MM' of the last month it was added
  created_at      timestamptz not null default now()
);

-- 3) Failed login tracking (for the lockout after repeated wrong passwords)
create table if not exists public.login_attempts (
  key          text primary key,
  fails        int not null default 0,
  first_fail   timestamptz not null default now(),
  locked_until timestamptz
);

-- 4) Lock the new tables to the server only: RLS on, no policies, no anon access.
alter table public.budgets        enable row level security;
alter table public.recurring      enable row level security;
alter table public.login_attempts enable row level security;

-- 5) The app's server uses the secret key (service_role). Newer Supabase projects
--    don't grant tables to it automatically, so grant every table the app uses.
grant select, insert, update, delete on table
  public.entries, public.categories, public.accounts,
  public.budgets, public.recurring, public.login_attempts
to service_role;
grant usage, select on all sequences in schema public to service_role;
