-- Budget app core: ledgers (a private budget per user, one shared budget per household), accounts,
-- categories (two levels), transactions (signed amounts: negative = money out), splits and transfers.
-- Money is numeric(14,2); the API passes it as strings. Applied as migration `0009_budget`.

begin;

-- ---------------------------------------------------------------------------
-- Ledgers
-- ---------------------------------------------------------------------------
create table public.budget_ledgers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 60),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Set = the household's shared budget; null = private to owner_id. A deleted household's budget
  -- goes back to whoever created it (so a user can have several private budgets).
  household_id uuid references public.households (id) on delete set null,
  currency text not null default 'PLN' check (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index budget_ledgers_owner_idx on public.budget_ledgers (owner_id) where household_id is null;
create unique index budget_ledgers_one_shared on public.budget_ledgers (household_id) where household_id is not null;

create trigger budget_ledgers_set_updated_at
  before update on public.budget_ledgers
  for each row execute function public.set_updated_at();

-- Ledgers the caller may use (RLS helper for every budget table).
create or replace function public.my_ledger_ids()
returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select id from public.budget_ledgers
  where (household_id is null and owner_id = (select auth.uid()))
     or household_id = public.my_household_id();
$$;

-- ---------------------------------------------------------------------------
-- Accounts, categories
-- ---------------------------------------------------------------------------
create table public.budget_accounts (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.budget_ledgers (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 60),
  kind text not null default 'checking' check (kind in ('checking', 'savings', 'cash', 'card', 'other')),
  currency text not null default 'PLN' check (currency ~ '^[A-Z]{3}$'),
  opening_balance numeric(14, 2) not null default 0,
  -- Whose account it is, in a shared budget (null = joint).
  owner_id uuid references auth.users (id) on delete set null,
  archived boolean not null default false,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, ledger_id)
);

create index budget_accounts_ledger_idx on public.budget_accounts (ledger_id, position);
create trigger budget_accounts_set_updated_at
  before update on public.budget_accounts
  for each row execute function public.set_updated_at();

create table public.budget_categories (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.budget_ledgers (id) on delete cascade,
  parent_id uuid,
  name text not null check (char_length(trim(name)) between 1 and 60),
  kind text not null check (kind in ('expense', 'income')),
  color text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  archived boolean not null default false,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, ledger_id),
  -- The parent is a category of the same budget; deleting it deletes its subcategories.
  foreign key (parent_id, ledger_id) references public.budget_categories (id, ledger_id) on delete cascade
);

create unique index budget_categories_name_key on public.budget_categories
  (ledger_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(trim(name)));
create index budget_categories_parent_idx on public.budget_categories (parent_id, ledger_id);
create trigger budget_categories_set_updated_at
  before update on public.budget_categories
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Transactions and splits
-- ---------------------------------------------------------------------------
create table public.budget_transactions (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.budget_ledgers (id) on delete cascade,
  account_id uuid not null,
  date date not null,
  amount numeric(14, 2) not null check (amount <> 0),
  description text not null default '' check (char_length(description) <= 500),
  payee text not null default '' check (char_length(payee) <= 200),
  -- Null when uncategorized, split (see splits) or a transfer.
  category_id uuid,
  paid_by uuid references auth.users (id) on delete set null,
  status text not null default 'actual' check (status in ('actual', 'planned')),
  notes text not null default '' check (char_length(notes) <= 2000),
  -- Both sides of a transfer between own accounts share it; transfers are neither income nor spending.
  transfer_id uuid,
  import_id uuid,
  dedupe_hash text,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, ledger_id),
  foreign key (account_id, ledger_id) references public.budget_accounts (id, ledger_id) on delete cascade,
  foreign key (category_id, ledger_id) references public.budget_categories (id, ledger_id) on delete set null (category_id),
  constraint transfers_have_no_category check (transfer_id is null or category_id is null)
);

create index budget_transactions_ledger_date_idx on public.budget_transactions (ledger_id, date desc, id desc);
create index budget_transactions_account_idx on public.budget_transactions (account_id, ledger_id);
create index budget_transactions_category_idx on public.budget_transactions (category_id, ledger_id);
create index budget_transactions_transfer_idx on public.budget_transactions (transfer_id) where transfer_id is not null;
create unique index budget_transactions_dedupe_key on public.budget_transactions (account_id, dedupe_hash)
  where dedupe_hash is not null;
create trigger budget_transactions_set_updated_at
  before update on public.budget_transactions
  for each row execute function public.set_updated_at();

create table public.budget_transaction_splits (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null,
  transaction_id uuid not null,
  category_id uuid,
  amount numeric(14, 2) not null check (amount <> 0),
  note text not null default '' check (char_length(note) <= 200),
  position integer not null default 0,
  foreign key (transaction_id, ledger_id) references public.budget_transactions (id, ledger_id) on delete cascade,
  foreign key (category_id, ledger_id) references public.budget_categories (id, ledger_id) on delete set null (category_id)
);

create index budget_splits_transaction_idx on public.budget_transaction_splits (transaction_id, ledger_id);
create index budget_splits_category_idx on public.budget_transaction_splits (category_id, ledger_id);

-- Balance of each account of a ledger: opening balance + actual transactions (RLS applies).
create or replace function public.budget_account_balances(p_ledger uuid)
returns table (account_id uuid, balance numeric)
language sql stable security invoker
set search_path = ''
as $$
  select a.id, a.opening_balance + coalesce(sum(t.amount) filter (where t.status = 'actual'), 0)
  from public.budget_accounts a
  left join public.budget_transactions t on t.account_id = a.id and t.ledger_id = a.ledger_id
  where a.ledger_id = p_ledger
  group by a.id, a.opening_balance;
$$;

-- ---------------------------------------------------------------------------
-- Creating budgets with a starter set of categories and an account
-- ---------------------------------------------------------------------------
create or replace function public.budget_seed(p_ledger uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  parent uuid;
  item record;
begin
  insert into public.budget_accounts (ledger_id, name, kind, position) values (p_ledger, 'Main account', 'checking', 0);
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
end;
$$;

-- The caller's (first) private budget, created with starter categories the first time.
create or replace function public.budget_ensure_private_ledger()
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  lid uuid;
begin
  if uid is null then
    raise exception 'Not logged in' using errcode = 'HH401';
  end if;
  -- One request at a time per user, so two first visits don't create two budgets.
  perform pg_advisory_xact_lock(hashtext('budget:' || uid::text));
  select id into lid from public.budget_ledgers
    where owner_id = uid and household_id is null order by created_at limit 1;
  if lid is null then
    insert into public.budget_ledgers (name, owner_id) values ('My budget', uid) returning id into lid;
    perform public.budget_seed(lid);
  end if;
  return lid;
end;
$$;

-- The household's shared budget (one per household).
create or replace function public.budget_create_shared_ledger(p_name text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  hid uuid := public.my_household_id();
  lid uuid;
begin
  if hid is null then
    raise exception 'Join or create a household first' using errcode = 'HH409';
  end if;
  if exists (select 1 from public.budget_ledgers where household_id = hid) then
    raise exception 'Your household already has a shared budget' using errcode = 'HH409';
  end if;
  insert into public.budget_ledgers (name, owner_id, household_id) values (trim(p_name), (select auth.uid()), hid)
    returning id into lid;
  perform public.budget_seed(lid);
  return lid;
end;
$$;

revoke all on function public.my_ledger_ids(), public.budget_seed(uuid), public.budget_ensure_private_ledger(),
  public.budget_create_shared_ledger(text), public.budget_account_balances(uuid) from public, anon;
revoke execute on function public.budget_seed(uuid) from authenticated;
grant execute on function public.my_ledger_ids(), public.budget_ensure_private_ledger(),
  public.budget_create_shared_ledger(text), public.budget_account_balances(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RLS: a budget and everything in it is open to its owner (private) or the household (shared).
-- ---------------------------------------------------------------------------
alter table public.budget_ledgers enable row level security;
alter table public.budget_accounts enable row level security;
alter table public.budget_categories enable row level security;
alter table public.budget_transactions enable row level security;
alter table public.budget_transaction_splits enable row level security;

revoke all on public.budget_ledgers, public.budget_accounts, public.budget_categories,
  public.budget_transactions, public.budget_transaction_splits from anon;
grant select, update (name, currency), delete on public.budget_ledgers to authenticated;
grant select, insert, update, delete on public.budget_accounts, public.budget_categories,
  public.budget_transactions, public.budget_transaction_splits to authenticated;

create policy "Owner or household" on public.budget_ledgers
  for all to authenticated
  using ((household_id is null and owner_id = (select auth.uid())) or household_id = (select public.my_household_id()))
  with check ((household_id is null and owner_id = (select auth.uid())) or household_id = (select public.my_household_id()));

create policy "Ledger access" on public.budget_accounts
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));
create policy "Ledger access" on public.budget_categories
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));
create policy "Ledger access" on public.budget_transactions
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));
create policy "Ledger access" on public.budget_transaction_splits
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));

-- Covering indexes for user foreign keys (Supabase performance advisor; applied as `0009b_fk_indexes`).
create index budget_accounts_owner_idx on public.budget_accounts (owner_id) where owner_id is not null;
create index budget_transactions_paid_by_idx on public.budget_transactions (paid_by) where paid_by is not null;
create index budget_transactions_created_by_idx on public.budget_transactions (created_by);
create index household_invites_created_by_idx on public.household_invites (created_by);
create index household_invites_used_by_idx on public.household_invites (used_by) where used_by is not null;
create index households_created_by_idx on public.households (created_by);

commit;
