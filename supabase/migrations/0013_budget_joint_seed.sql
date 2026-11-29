-- A shared budget starts with a joint account and a "Deposits" income category (members' money put
-- into the joint account). Applied as migration `0013_budget_joint_seed`.

begin;

create or replace function public.budget_seed(p_ledger uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  parent uuid;
  item record;
  shared boolean := exists (select 1 from public.budget_ledgers where id = p_ledger and household_id is not null);
begin
  insert into public.budget_accounts (ledger_id, name, kind, position)
    values (p_ledger, case when shared then 'Joint account' else 'Main account' end, 'checking', 0);
  for item in
    select * from (values
      ('Home', 'expense', '#56a8f5', array['Rent', 'Utilities', 'Internet & phone', 'Furnishings'], 0),
      ('Food', 'expense', '#4cc9a0', array['Groceries', 'Eating out'], 1),
      ('Transport', 'expense', '#f2c14e', array['Fuel', 'Public transport', 'Car'], 2),
      ('Health', 'expense', '#f27fb2', array['Doctor', 'Pharmacy'], 3),
      ('Personal', 'expense', '#9b87f5', array['Clothes', 'Hobbies', 'Subscriptions'], 4),
      ('Family & gifts', 'expense', '#ffa36c', array['Gifts', 'Kids'], 5),
      ('Fees & taxes', 'expense', '#3bbfc9', array['Bank fees', 'Taxes', 'Insurance'], 6),
      ('Other spending', 'expense', '#ff7a6b', array[]::text[], 7),
      ('Salary', 'income', '#4cc9a0', array[]::text[], 0),
      ('Other income', 'income', '#56a8f5', array[]::text[], 1)
    ) as v(name, kind, color, children, pos)
  loop
    insert into public.budget_categories (ledger_id, name, kind, color, position)
      values (p_ledger, item.name, item.kind, item.color, item.pos) returning id into parent;
    insert into public.budget_categories (ledger_id, parent_id, name, kind, color, position)
      select p_ledger, parent, c.name, item.kind, item.color, c.n - 1
      from unnest(item.children) with ordinality as c(name, n);
  end loop;
  if shared then
    insert into public.budget_categories (ledger_id, name, kind, color, position)
      values (p_ledger, 'Deposits', 'income', '#9b87f5', 2);
  end if;
end;
$$;

revoke all on function public.budget_seed(uuid) from public, anon, authenticated;

commit;
