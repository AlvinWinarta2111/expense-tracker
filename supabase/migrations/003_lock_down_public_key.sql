-- EMS update 3: remove all access for the publishable (anon) key.
--
-- RUN THIS ONLY AFTER the app on Vercel uses the SECRET key (sb_secret_...) as SUPABASE_KEY
-- and you've checked the app still loads. Before that, it would lock the app out.
--
-- After this, the publishable key can't read or change anything. Only the app's
-- server (secret key) and you in the Supabase dashboard can.

-- 1) Make sure RLS is on everywhere
alter table public.entries    enable row level security;
alter table public.categories enable row level security;
alter table public.accounts   enable row level security;

-- 2) Drop every policy on the app's tables (they only existed to let the anon key in)
do $$
declare p record;
begin
  for p in
    select schemaname, tablename, policyname from pg_policies
    where schemaname = 'public'
      and tablename in ('entries', 'categories', 'accounts', 'budgets', 'recurring', 'login_attempts')
  loop
    execute format('drop policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
  end loop;
end $$;

-- 3) Remove table permissions from the public roles
revoke all on table public.entries, public.categories, public.accounts,
                    public.budgets, public.recurring, public.login_attempts
  from anon, authenticated;

-- 4) The Streamlit-era backup table, if you still have it
do $$
begin
  if to_regclass('public.entries_backup_2026_11_30') is not null then
    execute 'alter table public.entries_backup_2026_11_30 enable row level security';
    execute 'revoke all on table public.entries_backup_2026_11_30 from anon, authenticated';
  end if;
end $$;
