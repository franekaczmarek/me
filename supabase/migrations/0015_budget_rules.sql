-- Categorisation rules learned from imports: a merchant key (normalised words found in a transaction's
-- description or payee) → category. Applied as migration `0015_budget_rules`.

begin;

create table public.budget_rules (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null,
  -- Normalised words (lower case, letters and digits) to look for, e.g. "biedronka".
  pattern text not null check (char_length(pattern) between 3 and 100),
  category_id uuid not null,
  -- How many times it was confirmed or applied.
  hits integer not null default 1 check (hits >= 0),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (ledger_id, pattern),
  foreign key (category_id, ledger_id) references public.budget_categories (id, ledger_id) on delete cascade
);

create index budget_rules_category_idx on public.budget_rules (category_id, ledger_id);
create index budget_rules_created_by_idx on public.budget_rules (created_by);
create trigger budget_rules_set_updated_at
  before update on public.budget_rules
  for each row execute function public.set_updated_at();

alter table public.budget_rules enable row level security;
revoke all on public.budget_rules from anon;
grant select, insert, update, delete on public.budget_rules to authenticated;
create policy "Ledger access" on public.budget_rules
  for all to authenticated
  using (ledger_id in (select public.my_ledger_ids())) with check (ledger_id in (select public.my_ledger_ids()));

commit;
