-- EMS update 5: split bills ("Owed to me"), office reimbursements (dinas), savings accounts.
-- Additive and safe to run twice. Run it before deploying the app version that uses it.

-- 1) Two more account kinds.
--    savings    = money you don't want counted as "ready to spend"
--    receivable = the hidden "Owed to me" account: friends' shares of bills you paid sit here until they pay you back
alter table public.accounts drop constraint if exists accounts_kind_check;
alter table public.accounts
  add constraint accounts_kind_check
  check (kind in ('bank', 'ewallet', 'cash', 'points', 'credit', 'savings', 'receivable'));

-- 2) New columns on entries (all optional, existing rows keep working as they are).
alter table public.entries
  add column if not exists counterparty  text,                           -- the friend this entry is with
  add column if not exists reimbursable  boolean not null default false, -- the office pays this back
  add column if not exists reimbursed_by uuid,                           -- link_id of the payout that paid it back
  add column if not exists budget_date   date;                           -- counts toward this date's month for income/spending/budgets (null = entry_date)

-- budget_date example: a payout received in January for a December trip has entry_date in January
-- (account balances stay true) and budget_date in December (December's budget recovers).

create index if not exists entries_counterparty_idx
  on public.entries (user_id, counterparty) where counterparty is not null;
create index if not exists entries_awaiting_office_idx
  on public.entries (user_id) where reimbursable and reimbursed_by is null;

-- 3) Several row changes as one all-or-nothing step (a payout, editing a split, undoing either).
--    If anything doesn't match, nothing is saved.
--    p_insert: rows to add. p_update: [{"id": 1, <columns to change>}]; add "if_awaiting": true to require
--    that the row is still awaiting reimbursement. p_delete: ids to remove.
create or replace function public.ems_apply(
  p_user   text,
  p_insert jsonb    default '[]'::jsonb,
  p_update jsonb    default '[]'::jsonb,
  p_delete bigint[] default '{}'::bigint[]
) returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  u jsonb;
  n integer;
  total integer := 0;
begin
  if p_user is null or p_user = '' then
    raise exception 'Missing user.';
  end if;

  if coalesce(cardinality(p_delete), 0) > 0 then
    delete from public.entries where user_id = p_user and id = any (p_delete);
    get diagnostics n = row_count;
    if n <> (select count(distinct x) from unnest(p_delete) x) then
      raise exception 'Some of these entries were changed in the meantime. Reload and try again.';
    end if;
    total := total + n;
  end if;

  insert into public.entries
    (user_id, item, entry_date, category_id, amount, note, payment_method, account_id, link_id,
     counterparty, reimbursable, reimbursed_by, budget_date)
  select p_user, r.item, r.entry_date, r.category_id, r.amount, coalesce(r.note, ''), r.payment_method, r.account_id, r.link_id,
         r.counterparty, coalesce(r.reimbursable, false), r.reimbursed_by, r.budget_date
  from jsonb_to_recordset(coalesce(p_insert, '[]'::jsonb)) as r(
    item text, entry_date date, category_id bigint, amount numeric, note text, payment_method text, account_id bigint, link_id uuid,
    counterparty text, reimbursable boolean, reimbursed_by uuid, budget_date date);
  get diagnostics n = row_count;
  total := total + n;

  for u in select value from jsonb_array_elements(coalesce(p_update, '[]'::jsonb)) loop
    update public.entries e set
      item           = case when u ? 'item'           then u->>'item'                       else e.item end,
      entry_date     = case when u ? 'entry_date'     then (u->>'entry_date')::date         else e.entry_date end,
      category_id    = case when u ? 'category_id'    then (u->>'category_id')::bigint      else e.category_id end,
      amount         = case when u ? 'amount'         then (u->>'amount')::numeric          else e.amount end,
      note           = case when u ? 'note'           then u->>'note'                       else e.note end,
      payment_method = case when u ? 'payment_method' then u->>'payment_method'             else e.payment_method end,
      account_id     = case when u ? 'account_id'     then (u->>'account_id')::bigint       else e.account_id end,
      link_id        = case when u ? 'link_id'        then (u->>'link_id')::uuid            else e.link_id end,
      counterparty   = case when u ? 'counterparty'   then u->>'counterparty'               else e.counterparty end,
      reimbursable   = case when u ? 'reimbursable'   then (u->>'reimbursable')::boolean    else e.reimbursable end,
      reimbursed_by  = case when u ? 'reimbursed_by'  then (u->>'reimbursed_by')::uuid      else e.reimbursed_by end,
      budget_date    = case when u ? 'budget_date'    then (u->>'budget_date')::date        else e.budget_date end
    where e.user_id = p_user
      and e.id = (u->>'id')::bigint
      and (not coalesce((u->>'if_awaiting')::boolean, false) or (e.reimbursable and e.reimbursed_by is null));
    get diagnostics n = row_count;
    if n <> 1 then
      raise exception 'Some of these entries were changed in the meantime. Reload and try again.';
    end if;
    total := total + n;
  end loop;

  return total;
end;
$$;

-- Only the app's server key may call it.
revoke all on function public.ems_apply(text, jsonb, jsonb, bigint[]) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.ems_apply(text, jsonb, jsonb, bigint[]) from anon, authenticated';
  end if;
end $$;
grant execute on function public.ems_apply(text, jsonb, jsonb, bigint[]) to service_role;

-- 4) Tell the API about the new columns and function right away.
notify pgrst, 'reload schema';
