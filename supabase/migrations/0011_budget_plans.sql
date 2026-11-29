-- Budget plan per month and top-level category, and the month's actual figures computed in SQL.
-- Applied as migration `0011_budget_plans`.

begin;

create table public.budget_month_plans (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null,
  -- First day of the month.
  month date not null check (extract(day from month) = 1),
  category_id uuid not null,
  -- Always positive: a spending limit, or the income expected.
  amount numeric(14, 2) not null check (amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (ledger_id, month, category_id),
  foreign key (category_id, ledger_id) references public.budget_categories (id, ledger_id) on delete cascade,
  foreign key (ledger_id) references public.budget_ledgers (id) on delete cascade
);

create index budget_month_plans_category_idx on public.budget_month_plans (category_id, ledger_id);
create trigger budget_month_plans_set_updated_at
  before update on public.budget_month_plans
  for each row execute function public.set_updated_at();

alter table public.budget_month_plans enable row level security;
revoke all on public.budget_month_plans from anon;
grant select, insert, update, delete on public.budget_month_plans to authenticated;
create policy "Ledger access" on public.budget_month_plans
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));

-- Money moved in [p_from, p_to): actual, non-transfer transactions; split ones by their parts.
-- One row per top-level category (null = uncategorized): income and spending (spending positive).
create or replace function public.budget_category_totals(p_ledger uuid, p_from date, p_to date)
returns table (category_id uuid, income numeric, spending numeric)
language sql stable security invoker
set search_path = ''
as $$
  with moves as (
    select t.category_id, t.amount
    from public.budget_transactions t
    where t.ledger_id = p_ledger and t.date >= p_from and t.date < p_to and t.status = 'actual' and t.transfer_id is null
      and not exists (select 1 from public.budget_transaction_splits s where s.transaction_id = t.id)
    union all
    select s.category_id, s.amount
    from public.budget_transaction_splits s
    join public.budget_transactions t on t.id = s.transaction_id and t.ledger_id = s.ledger_id
    where t.ledger_id = p_ledger and t.date >= p_from and t.date < p_to and t.status = 'actual' and t.transfer_id is null
  )
  select coalesce(c.parent_id, c.id) as category_id,
         coalesce(sum(m.amount) filter (where m.amount > 0), 0) as income,
         coalesce(-sum(m.amount) filter (where m.amount < 0), 0) as spending
  from moves m
  left join public.budget_categories c on c.id = m.category_id
  group by 1;
$$;

-- Income and spending per month in [p_from, p_to), counted like the month summary: by the category's
-- kind (refunds lower spending), split ones by their parts, uncategorized by sign; no transfers or plans.
-- (Applied as `0011b_budget_monthly_totals_net`, replacing a first version that counted by sign only.)
create or replace function public.budget_monthly_totals(p_ledger uuid, p_from date, p_to date)
returns table (month date, income numeric, spending numeric)
language sql stable security invoker
set search_path = ''
as $$
  with moves as (
    select t.date, t.category_id, t.amount
    from public.budget_transactions t
    where t.ledger_id = p_ledger and t.date >= p_from and t.date < p_to and t.status = 'actual' and t.transfer_id is null
      and not exists (select 1 from public.budget_transaction_splits s where s.transaction_id = t.id)
    union all
    select t.date, s.category_id, s.amount
    from public.budget_transaction_splits s
    join public.budget_transactions t on t.id = s.transaction_id and t.ledger_id = s.ledger_id
    where t.ledger_id = p_ledger and t.date >= p_from and t.date < p_to and t.status = 'actual' and t.transfer_id is null
  )
  select date_trunc('month', m.date)::date,
         coalesce(sum(case when c.kind = 'income' then m.amount when c.kind is null and m.amount > 0 then m.amount end), 0),
         coalesce(sum(case when c.kind = 'expense' then -m.amount when c.kind is null and m.amount < 0 then -m.amount end), 0)
  from moves m
  left join public.budget_categories c on c.id = m.category_id
  group by 1
  order by 1;
$$;

revoke all on function public.budget_category_totals(uuid, date, date), public.budget_monthly_totals(uuid, date, date)
  from public, anon;
grant execute on function public.budget_category_totals(uuid, date, date), public.budget_monthly_totals(uuid, date, date)
  to authenticated;

commit;
