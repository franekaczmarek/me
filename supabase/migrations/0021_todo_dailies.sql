-- To-do "Daily" card: tiny everyday things and habits (take pills, drink 2 l of water, no sweets).
-- Kept apart from todo_tasks, so they never touch the main statistics; always private to their owner.
-- Applied as migration `0021_todo_dailies`. Wrapped in a transaction: all or nothing.

begin;

create table public.todo_dailies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 200),
  -- Days it is due on, ISO 1 = Monday … 7 = Sunday.
  weekdays smallint[] not null default array[1, 2, 3, 4, 5, 6, 7]::smallint[]
    check (cardinality(weekdays) > 0 and weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]),
  -- Counted from this day on.
  starts_on date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (id, user_id)
);

create index todo_dailies_user_idx on public.todo_dailies (user_id, created_at);

create trigger todo_dailies_set_updated_at
  before update on public.todo_dailies
  for each row execute function public.set_updated_at();

-- One row per day a thing was done.
create table public.todo_daily_checks (
  daily_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day date not null,
  created_at timestamptz not null default now(),

  primary key (daily_id, day),
  -- The daily thing must belong to the same user; deleting it deletes its history.
  foreign key (daily_id, user_id) references public.todo_dailies (id, user_id) on delete cascade
);

create index todo_daily_checks_user_idx on public.todo_daily_checks (user_id);

alter table public.todo_dailies enable row level security;
alter table public.todo_daily_checks enable row level security;

revoke all on public.todo_dailies, public.todo_daily_checks from anon;
grant select, insert, update, delete on public.todo_dailies, public.todo_daily_checks to authenticated;

create policy "Owner access" on public.todo_dailies
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "Owner access" on public.todo_daily_checks
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

commit;
