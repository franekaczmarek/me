-- Budget: a person's income plan for a year (salary, bonuses, absences; net pay is computed in Python,
-- app/apps/budget/payroll.py) and their contribution to a shared budget. Income plans are private to
-- their owner: a household only sees the contribution (percent and the amount it gives).
-- Applied as `0018_budget_income_plans`.
begin;

create table public.budget_income_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  pit2 boolean not null default true,
  kup_raised boolean not null default false,
  ppk boolean not null default false,
  ppk_employee_pct numeric(4, 2) not null default 2 check (ppk_employee_pct between 0.5 and 4),
  ppk_employer_pct numeric(4, 2) not null default 1.5 check (ppk_employer_pct between 1.5 and 4),
  -- Income categories of my private budget that count as actual pay (checked in Python).
  income_category_ids uuid[] not null default '{}',
  -- An account of my private budget that holds the frozen money (checked in Python).
  buffer_account_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, year),
  unique (id, user_id)
);
create trigger budget_income_plans_updated_at
  before update on public.budget_income_plans
  for each row execute function public.set_updated_at();

create table public.budget_income_items (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null,
  user_id uuid not null default auth.uid(),
  kind text not null check (kind in ('salary', 'bonus', 'net')),
  label text not null default '' check (char_length(label) <= 100),
  -- Gross (salary a month, bonus once) or net (net items).
  amount numeric(14, 2) not null check (amount > 0),
  from_month int not null default 1 check (from_month between 1 and 12),
  to_month int not null default 12 check (to_month between 1 and 12),
  -- Months a bonus is paid; empty = from_month only (bonus) or from–to (salary, net).
  months int[] not null default '{}' check (months <@ array[1,2,3,4,5,6,7,8,9,10,11,12]),
  creative_pct numeric(5, 2) not null default 0 check (creative_pct between 0 and 100),
  -- Pay from the same employer shares the PIT bracket counter.
  employer text not null default '' check (char_length(employer) <= 100),
  position int not null default 0,
  created_at timestamptz not null default now(),
  check (from_month <= to_month),
  foreign key (plan_id, user_id) references public.budget_income_plans (id, user_id) on delete cascade
);
create index budget_income_items_plan on public.budget_income_items (plan_id);

create table public.budget_income_absences (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null,
  user_id uuid not null default auth.uid(),
  month int not null check (month between 1 and 12),
  kind text not null check (kind in ('sick', 'unpaid')),
  days int not null check (days between 1 and 31),
  created_at timestamptz not null default now(),
  unique (plan_id, month, kind),
  foreign key (plan_id, user_id) references public.budget_income_plans (id, user_id) on delete cascade
);

-- What a member gives a shared budget in a year: percent of their average net pay, and the amount the
-- backend worked out from their income plan (the household sees only this).
create table public.budget_contributions (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.budget_ledgers (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  percent numeric(5, 2) not null check (percent between 0 and 100),
  monthly numeric(14, 2) not null default 0 check (monthly >= 0),
  updated_at timestamptz not null default now(),
  unique (ledger_id, user_id, year)
);
create trigger budget_contributions_updated_at
  before update on public.budget_contributions
  for each row execute function public.set_updated_at();

alter table public.budget_income_plans enable row level security;
alter table public.budget_income_items enable row level security;
alter table public.budget_income_absences enable row level security;
alter table public.budget_contributions enable row level security;
revoke all on public.budget_income_plans, public.budget_income_items, public.budget_income_absences,
  public.budget_contributions from anon;
grant select, insert, update, delete on public.budget_income_plans, public.budget_income_items,
  public.budget_income_absences, public.budget_contributions to authenticated;

create policy "Own income plans" on public.budget_income_plans
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Own income items" on public.budget_income_items
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Own absences" on public.budget_income_absences
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "Members read" on public.budget_contributions
  for select to authenticated using (ledger_id in (select public.my_ledger_ids()));
create policy "Own contribution" on public.budget_contributions
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and ledger_id in (select public.my_ledger_ids())
    and exists (select 1 from public.budget_ledgers l where l.id = ledger_id and l.household_id is not null)
  );

commit;
