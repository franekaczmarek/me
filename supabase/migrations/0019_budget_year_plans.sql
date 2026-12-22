-- Budget: the year plan, an average monthly amount per category (any level; a top-level figure is its
-- own amount plus its subcategories'), and actual totals per category without rolling up.
-- Applied as `0019_budget_year_plans`.
begin;

create table public.budget_year_plans (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.budget_ledgers (id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  category_id uuid not null,
  -- Average a month: a spending limit, or the income expected.
  monthly numeric(14, 2) not null check (monthly >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (ledger_id, year, category_id),
  foreign key (category_id, ledger_id) references public.budget_categories (id, ledger_id) on delete cascade
);
create index budget_year_plans_category_idx on public.budget_year_plans (category_id, ledger_id);
create trigger budget_year_plans_set_updated_at
  before update on public.budget_year_plans
  for each row execute function public.set_updated_at();

alter table public.budget_year_plans enable row level security;
revoke all on public.budget_year_plans from anon;
grant select, insert, update, delete on public.budget_year_plans to authenticated;
create policy "Ledger access" on public.budget_year_plans
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));

-- Like budget_category_totals, but per category as booked (subcategories not rolled up).
create or replace function public.budget_category_totals_detail(p_ledger uuid, p_from date, p_to date)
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
  select m.category_id,
         coalesce(sum(m.amount) filter (where m.amount > 0), 0) as income,
         coalesce(-sum(m.amount) filter (where m.amount < 0), 0) as spending
  from moves m
  group by 1;
$$;

revoke all on function public.budget_category_totals_detail(uuid, date, date) from public, anon;
grant execute on function public.budget_category_totals_detail(uuid, date, date) to authenticated;

commit;
