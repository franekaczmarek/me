-- Recurring bills and income in the Budget app, their occurrences, and generic links from to-do
-- tasks to the app that made them (source_app + source_ref). Applied as `0010_budget_recurring`.

begin;

-- ---------------------------------------------------------------------------
-- To-do tasks made by another app (e.g. "Pay rent" for a budget bill occurrence)
-- ---------------------------------------------------------------------------
alter table public.todo_tasks
  add column source_app text check (source_app ~ '^[a-z]{2,20}$'),
  add column source_ref text check (char_length(source_ref) <= 100),
  add constraint todo_tasks_source_pair check ((source_app is null) = (source_ref is null));

-- Not partial: PostgREST upserts (on_conflict) need a plain unique index; NULL pairs never collide.
create unique index todo_tasks_source_key on public.todo_tasks (source_app, source_ref);

-- ---------------------------------------------------------------------------
-- Recurring items
-- ---------------------------------------------------------------------------
create table public.budget_recurring (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.budget_ledgers (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 100),
  -- Signed like transactions: negative = a bill, positive = income.
  amount numeric(14, 2) not null check (amount <> 0),
  account_id uuid not null,
  category_id uuid,
  payee text not null default '' check (char_length(payee) <= 200),
  frequency text not null check (frequency in ('weekly', 'monthly', 'yearly')),
  -- Every N weeks / months / years.
  every integer not null default 1 check (every between 1 and 24),
  starts_on date not null,
  ends_on date,
  -- Make a to-do task for each occurrence, lead_days before it's due.
  create_task boolean not null default true,
  lead_days integer not null default 3 check (lead_days between 0 and 60),
  -- In a shared budget: who the task is for (null = anyone).
  assignee_id uuid references auth.users (id) on delete set null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, ledger_id),
  foreign key (account_id, ledger_id) references public.budget_accounts (id, ledger_id) on delete cascade,
  foreign key (category_id, ledger_id) references public.budget_categories (id, ledger_id) on delete set null (category_id),
  constraint budget_recurring_dates check (ends_on is null or ends_on >= starts_on)
);

create index budget_recurring_ledger_idx on public.budget_recurring (ledger_id);
create index budget_recurring_account_idx on public.budget_recurring (account_id, ledger_id);
create index budget_recurring_category_idx on public.budget_recurring (category_id, ledger_id);
create index budget_recurring_assignee_idx on public.budget_recurring (assignee_id) where assignee_id is not null;
create trigger budget_recurring_set_updated_at
  before update on public.budget_recurring
  for each row execute function public.set_updated_at();

create table public.budget_recurring_occurrences (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null,
  recurring_id uuid not null,
  due_date date not null,
  amount numeric(14, 2) not null check (amount <> 0),
  status text not null default 'planned' check (status in ('planned', 'paid', 'skipped')),
  -- The transaction recording the payment (when paid).
  transaction_id uuid,
  -- The reminder in To-do (its id; the task points back with source_app 'budget').
  task_id uuid,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (recurring_id, due_date),
  foreign key (recurring_id, ledger_id) references public.budget_recurring (id, ledger_id) on delete cascade,
  foreign key (transaction_id, ledger_id) references public.budget_transactions (id, ledger_id) on delete set null (transaction_id)
);

create index budget_occurrences_ledger_due_idx on public.budget_recurring_occurrences (ledger_id, due_date);
create index budget_occurrences_transaction_idx on public.budget_recurring_occurrences (transaction_id, ledger_id)
  where transaction_id is not null;
create trigger budget_recurring_occurrences_set_updated_at
  before update on public.budget_recurring_occurrences
  for each row execute function public.set_updated_at();

alter table public.budget_recurring enable row level security;
alter table public.budget_recurring_occurrences enable row level security;
revoke all on public.budget_recurring, public.budget_recurring_occurrences from anon;
grant select, insert, update, delete on public.budget_recurring, public.budget_recurring_occurrences to authenticated;

create policy "Ledger access" on public.budget_recurring
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));
create policy "Ledger access" on public.budget_recurring_occurrences
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));

commit;
