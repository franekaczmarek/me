-- Budget: loans with a repayment schedule (computed in Python: app/apps/budget/loan_schedule.py),
-- rate changes entered by the user, overpayments, and a recurring payment per loan whose amounts
-- follow the schedule. Applied as `0016_budget_loans`.
begin;

create table public.budget_loans (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.budget_ledgers (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 100),
  principal numeric(14, 2) not null check (principal > 0),
  -- Annual interest rate in percent at the start (later changes in budget_loan_rate_changes).
  rate numeric(6, 3) not null check (rate >= 0 and rate < 100),
  kind text not null default 'annuity' check (kind in ('annuity', 'decreasing')),
  -- The first installment's date; its day of the month (1-28) is the payment day.
  first_payment date not null check (extract(day from first_payment) <= 28),
  months integer not null check (months between 1 and 600),
  -- Installments are paid from this account, as spending in this category.
  account_id uuid not null,
  category_id uuid,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, ledger_id),
  foreign key (account_id, ledger_id) references public.budget_accounts (id, ledger_id) on delete cascade,
  foreign key (category_id, ledger_id) references public.budget_categories (id, ledger_id) on delete set null (category_id)
);
create index budget_loans_ledger on public.budget_loans (ledger_id);
create trigger budget_loans_updated_at
  before update on public.budget_loans
  for each row execute function public.set_updated_at();

create table public.budget_loan_rate_changes (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null,
  loan_id uuid not null,
  -- Applies to installments due on or after this date.
  from_date date not null,
  rate numeric(6, 3) not null check (rate >= 0 and rate < 100),
  created_at timestamptz not null default now(),
  unique (loan_id, from_date),
  foreign key (loan_id, ledger_id) references public.budget_loans (id, ledger_id) on delete cascade
);

create table public.budget_loan_overpayments (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null,
  loan_id uuid not null,
  date date not null,
  amount numeric(14, 2) not null check (amount > 0),
  effect text not null check (effect in ('shorten', 'lower')),
  -- The spending recorded for it (removed with it).
  transaction_id uuid,
  created_at timestamptz not null default now(),
  foreign key (loan_id, ledger_id) references public.budget_loans (id, ledger_id) on delete cascade,
  foreign key (transaction_id, ledger_id) references public.budget_transactions (id, ledger_id) on delete set null (transaction_id)
);
create index budget_loan_overpayments_loan on public.budget_loan_overpayments (loan_id);

-- A loan's installments as a recurring payment: amounts per due date come from the schedule.
alter table public.budget_recurring
  add column loan_id uuid unique,
  add column schedule jsonb,
  add constraint budget_recurring_loan foreign key (loan_id, ledger_id)
    references public.budget_loans (id, ledger_id) on delete cascade;

alter table public.budget_loans enable row level security;
alter table public.budget_loan_rate_changes enable row level security;
alter table public.budget_loan_overpayments enable row level security;
revoke all on public.budget_loans, public.budget_loan_rate_changes, public.budget_loan_overpayments from anon;
grant select, insert, update, delete on public.budget_loans, public.budget_loan_rate_changes, public.budget_loan_overpayments to authenticated;

create policy "Ledger access" on public.budget_loans
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));
create policy "Ledger access" on public.budget_loan_rate_changes
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));
create policy "Ledger access" on public.budget_loan_overpayments
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));

commit;
