-- Importing bank statements: remembered column layouts per bank header, and imports awaiting review.
-- The statement file itself is not stored, only the rows read from it. Applied as `0014_budget_imports`.

begin;

-- A bank's CSV layout, found once (by Claude) and reused for files with the same header.
create table public.budget_import_profiles (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.budget_ledgers (id) on delete cascade,
  fingerprint text not null check (char_length(fingerprint) = 32),
  bank text not null default '' check (char_length(bank) <= 60),
  header jsonb not null,
  mapping jsonb not null,
  created_at timestamptz not null default now(),
  unique (ledger_id, fingerprint)
);

create table public.budget_imports (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.budget_ledgers (id) on delete cascade,
  account_id uuid not null,
  file_name text not null default '' check (char_length(file_name) <= 200),
  bank text not null default '',
  status text not null default 'review' check (status in ('review', 'done')),
  -- The rows read from the file: index, date, amount, description, payee, dedupe_hash, duplicate.
  rows jsonb not null default '[]',
  skipped integer not null default 0,
  imported integer not null default 0,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  imported_at timestamptz,
  unique (id, ledger_id),
  foreign key (account_id, ledger_id) references public.budget_accounts (id, ledger_id) on delete cascade
);

create index budget_imports_ledger_idx on public.budget_imports (ledger_id, created_at desc);
create index budget_imports_account_idx on public.budget_imports (account_id, ledger_id);
create index budget_imports_created_by_idx on public.budget_imports (created_by);

-- PostgREST upserts (on_conflict) need a plain unique index; NULL hashes never collide.
-- (Applied as `0014b_transactions_dedupe_full_index`.)
drop index public.budget_transactions_dedupe_key;
create unique index budget_transactions_dedupe_key on public.budget_transactions (account_id, dedupe_hash);

-- Transactions point at the import that brought them (kept when the import record is removed).
alter table public.budget_transactions
  add constraint budget_transactions_import_fkey foreign key (import_id) references public.budget_imports (id) on delete set null;
create index budget_transactions_import_idx on public.budget_transactions (import_id) where import_id is not null;

alter table public.budget_import_profiles enable row level security;
alter table public.budget_imports enable row level security;
revoke all on public.budget_import_profiles, public.budget_imports from anon;
grant select, insert, update, delete on public.budget_import_profiles, public.budget_imports to authenticated;

create policy "Ledger access" on public.budget_import_profiles
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));
create policy "Ledger access" on public.budget_imports
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));

commit;
