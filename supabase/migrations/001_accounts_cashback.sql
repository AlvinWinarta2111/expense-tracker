-- EMS: accounts, transfers, cashback & points
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.
-- Everything is additive (new table, nullable columns, two hidden categories),
-- so the existing Streamlit app keeps working against the same database.

-- 1) Accounts: bank accounts, e-wallets, cash, points wallets, credit cards / PayLater
create table if not exists public.accounts (
  id          bigint generated always as identity primary key,
  user_id     text not null,
  name        text not null,
  kind        text not null default 'bank'
              check (kind in ('bank', 'ewallet', 'cash', 'points', 'credit')),
  archived    boolean not null default false,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  unique (user_id, name)
);

-- 2) Entries: which account the money moved in, and a link that groups related rows
--    (a transfer's two legs, or a bill with its cashback / points-payment rows).
alter table public.entries
  add column if not exists account_id bigint references public.accounts(id) on delete set null,
  add column if not exists link_id uuid;

create index if not exists entries_account_idx on public.entries(account_id);
create index if not exists entries_link_idx on public.entries(link_id);

-- 3) Category kind + two system categories.
--    They are archived so they don't appear in the normal category dropdown (in either app).
--    is_income = false on both keeps the old Streamlit maths consistent:
--      Transfer legs cancel out (-x and +x), Cashback reduces "spent" like your old manual method.
alter table public.categories
  add column if not exists kind text not null default 'normal'
  check (kind in ('normal', 'transfer', 'cashback'));

insert into public.categories (name, is_income, color, archived, sort_order, kind) values
  ('Transfer', false, '#8A8A84', true, 900, 'transfer'),
  ('Cashback', false, '#1F5A45', true, 901, 'cashback')
on conflict (name) do update set kind = excluded.kind, archived = true;

-- 4) Let the app's key use the new table. Since 2026, Supabase no longer grants new tables
--    in "public" to the API roles automatically; without this you get
--    "permission denied for table accounts".
grant select, insert, update, delete on table public.accounts to anon;
grant usage, select on all sequences in schema public to anon;

-- 5) Only if Row Level Security is ON for your entries table:
--    give accounts the same policy you gave entries. Example (adjust to match yours):
-- alter table public.accounts enable row level security;
-- create policy "app access" on public.accounts for all to anon using (true) with check (true);
