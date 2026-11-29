-- Shared budgets: whose share each transaction is, and settlements between members.
-- Applied as migration `0012_budget_settle_up`.

begin;

-- equal = split equally among the household's members; payer = only the payer's; custom = the shares table.
alter table public.budget_transactions
  add column share_mode text not null default 'equal' check (share_mode in ('equal', 'payer', 'custom'));

create table public.budget_transaction_shares (
  ledger_id uuid not null,
  transaction_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Same sign as the transaction; the shares add up to its amount.
  amount numeric(14, 2) not null,
  primary key (transaction_id, user_id),
  foreign key (transaction_id, ledger_id) references public.budget_transactions (id, ledger_id) on delete cascade
);

create index budget_transaction_shares_user_idx on public.budget_transaction_shares (user_id);
create index budget_transaction_shares_ledger_idx on public.budget_transaction_shares (transaction_id, ledger_id);

-- Money one member gave another to even things out (not spending, not income).
create table public.budget_settlements (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.budget_ledgers (id) on delete cascade,
  from_user_id uuid not null references auth.users (id) on delete cascade,
  to_user_id uuid not null references auth.users (id) on delete cascade,
  amount numeric(14, 2) not null check (amount > 0),
  date date not null,
  note text not null default '' check (char_length(note) <= 200),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint settlements_between_two check (from_user_id <> to_user_id)
);

create index budget_settlements_ledger_date_idx on public.budget_settlements (ledger_id, date desc);
create index budget_settlements_from_idx on public.budget_settlements (from_user_id);
create index budget_settlements_to_idx on public.budget_settlements (to_user_id);
create index budget_settlements_created_by_idx on public.budget_settlements (created_by);

alter table public.budget_transaction_shares enable row level security;
alter table public.budget_settlements enable row level security;
revoke all on public.budget_transaction_shares, public.budget_settlements from anon;
grant select, insert, update, delete on public.budget_transaction_shares, public.budget_settlements to authenticated;

create policy "Ledger access" on public.budget_transaction_shares
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));
create policy "Ledger access" on public.budget_settlements
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));

commit;
