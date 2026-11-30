-- Budget: investment accounts (IKE, IKZE, brokerage, deposits, bonds, crypto) tracked by their money
-- flows and values entered by hand; figures (value, gain, XIRR) are computed in Python
-- (app/apps/budget/portfolio.py). A deposit from (or withdrawal to) a budget account is also a
-- one-sided transfer in that account, marked with investment_id. Applied as `0017_budget_investments`.
begin;

create table public.budget_investments (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.budget_ledgers (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 100),
  kind text not null default 'brokerage'
    check (kind in ('ike', 'ikze', 'brokerage', 'deposit', 'bonds', 'crypto', 'other')),
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, ledger_id)
);
create index budget_investments_ledger on public.budget_investments (ledger_id);
create trigger budget_investments_updated_at
  before update on public.budget_investments
  for each row execute function public.set_updated_at();

create table public.budget_investment_entries (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null,
  investment_id uuid not null,
  date date not null,
  -- Money in/out of the investment, what it earned or cost, or its total value on that day.
  kind text not null check (kind in ('deposit', 'withdrawal', 'dividend', 'interest', 'fee', 'value')),
  amount numeric(14, 2) not null check (amount > 0 or (kind = 'value' and amount = 0)),
  -- The budget account the money came from / went to (deposits and withdrawals only).
  account_id uuid,
  transaction_id uuid,
  note text not null default '' check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  constraint budget_investment_entries_account check (account_id is null or kind in ('deposit', 'withdrawal')),
  foreign key (investment_id, ledger_id) references public.budget_investments (id, ledger_id) on delete cascade,
  foreign key (account_id, ledger_id) references public.budget_accounts (id, ledger_id) on delete set null (account_id),
  foreign key (transaction_id, ledger_id) references public.budget_transactions (id, ledger_id) on delete set null (transaction_id)
);
create index budget_investment_entries_investment on public.budget_investment_entries (investment_id, date);

alter table public.budget_transactions
  add column investment_id uuid,
  add constraint budget_transactions_investment foreign key (investment_id, ledger_id)
    references public.budget_investments (id, ledger_id) on delete set null (investment_id);

alter table public.budget_investments enable row level security;
alter table public.budget_investment_entries enable row level security;
revoke all on public.budget_investments, public.budget_investment_entries from anon;
grant select, insert, update, delete on public.budget_investments, public.budget_investment_entries to authenticated;

create policy "Ledger access" on public.budget_investments
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));
create policy "Ledger access" on public.budget_investment_entries
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));

commit;
