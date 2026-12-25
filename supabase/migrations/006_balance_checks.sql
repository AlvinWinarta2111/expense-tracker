-- EMS update 7: remember when an account's balance was compared with the bank, and how the bank spells your shops.
-- Additive and safe to run twice. The app works without it, it just doesn't remember.

-- 1) One row per check. found: how far apart the bank and your entries were when you typed the bank's balance.
--    apart: what was left of that when you finished (0 = they match).
create table if not exists public.balance_checks (
  id          bigint generated always as identity primary key,
  user_id     text not null,
  account_id  bigint not null references public.accounts(id) on delete cascade,
  actual      numeric(14,2) not null,
  found       numeric(14,2) not null default 0,
  apart       numeric(14,2) not null default 0,
  checked_at  timestamptz not null default now()
);
create index if not exists balance_checks_latest_idx on public.balance_checks (user_id, account_id, checked_at desc);

-- 2) "KOPI KENANGAN AEON" in the bank's list is what you call "Kopken".
create table if not exists public.bank_names (
  user_id      text not null,
  name         text not null,   -- the bank's text, lower case, letters only
  item         text not null,
  category_id  bigint references public.categories(id) on delete set null,
  updated_at   timestamptz not null default now(),
  primary key (user_id, name)
);

-- 3) Only the app's server may use them, like the other tables.
alter table public.balance_checks enable row level security;
alter table public.bank_names     enable row level security;
revoke all on table public.balance_checks, public.bank_names from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on table public.balance_checks, public.bank_names from anon, authenticated';
  end if;
end $$;
grant select, insert, update, delete on table public.balance_checks, public.bank_names to service_role;
grant usage, select on all sequences in schema public to service_role;

notify pgrst, 'reload schema';
