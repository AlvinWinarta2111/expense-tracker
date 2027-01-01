-- EMS update 9: what your bank's emails and your phone's notifications say, waiting for you to add it or cross it out.
-- Additive and safe to run twice. The app works without it; the Inbox page just stays empty.

-- 1) One row per message that looked like money moving. Nothing becomes an entry until you tap Add.
create table if not exists public.inbox (
  id           bigint generated always as identity primary key,
  user_id      text not null,
  source       text not null check (source in ('email', 'phone')),
  ref          text not null,                     -- the bank's reference, or a fingerprint of the notification: the same message is kept once
  occurred_at  timestamptz not null,
  app          text not null default '',          -- "CIMB Niaga", "Seabank", "Gojek"
  text         text not null default '',          -- what it said, shortened; only the last digits of account numbers
  kind         text not null default 'unknown' check (kind in ('transfer', 'expense', 'income', 'unknown')),
  amount       numeric(14,2),                     -- null when it wasn't in rupiah (a card payment in USD)
  fee          numeric(14,2) not null default 0,
  from_hint    text,                              -- "CIMB ••••4321", "Seabank"
  to_hint      text,                              -- "GoPay"
  item         text not null default '',
  note         text not null default '',
  status       text not null default 'new' check (status in ('new', 'added', 'dismissed')),
  entry_ids    bigint[] not null default '{}',    -- the entries it became
  created_at   timestamptz not null default now(),
  unique (user_id, ref)
);
create index if not exists inbox_open_idx on public.inbox (user_id, status, occurred_at desc);

-- 2) "CIMB ••••4321" is your Octo Pay, "Go-Pay" is your GoPay: learned the first time you pick the account.
create table if not exists public.account_hints (
  user_id     text not null,
  hint        text not null,   -- lower case
  account_id  bigint not null references public.accounts(id) on delete cascade,
  updated_at  timestamptz not null default now(),
  primary key (user_id, hint)
);

-- 3) Only the app's server may use them, like the other tables.
alter table public.inbox         enable row level security;
alter table public.account_hints enable row level security;
revoke all on table public.inbox, public.account_hints from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on table public.inbox, public.account_hints from anon, authenticated';
  end if;
end $$;
grant select, insert, update, delete on table public.inbox, public.account_hints to service_role;
grant usage, select on all sequences in schema public to service_role;

notify pgrst, 'reload schema';
