-- Week plan in the calendar: a template of blocks per weekday (sleep, work, meals, study, chores …)
-- that holds for a period, plus changes of single days. Always private to its owner.
-- Applied as migration `0023_calendar_plans`. Wrapped in a transaction: all or nothing.

begin;

create extension if not exists btree_gist with schema extensions;

create table public.calendar_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 100),
  starts_on date not null,
  -- null = until further notice.
  ends_on date check (ends_on >= starts_on),
  -- Answers of the plan form; the blocks are laid out from them.
  form jsonb not null check (jsonb_typeof(form) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (id, user_id),
  -- One plan at a time.
  constraint calendar_plans_no_overlap
    exclude using gist (user_id with =, daterange(starts_on, ends_on, '[]') with &&)
);

create trigger calendar_plans_set_updated_at
  before update on public.calendar_plans
  for each row execute function public.set_updated_at();

create table public.calendar_plan_blocks (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- ISO 1 = Monday … 7 = Sunday.
  weekday smallint not null check (weekday between 1 and 7),
  -- Names the block within its weekday, so laying the plan out again keeps its id (and changed days).
  key text not null check (char_length(key) between 1 and 200),
  kind text not null check (kind in ('sleep', 'work', 'prep', 'commute', 'meal', 'study', 'reading', 'activity', 'chores', 'leisure', 'other')),
  title text not null check (char_length(trim(title)) between 1 and 100),
  -- Minutes from midnight; a night's sleep is two blocks.
  start_min smallint not null check (start_min between 0 and 1439),
  end_min smallint not null check (end_min between 1 and 1440),
  -- At a fixed time (false = placed wherever it fitted).
  fixed boolean not null default true,

  check (end_min > start_min),
  unique (plan_id, weekday, key),
  unique (id, plan_id),
  foreign key (plan_id, user_id) references public.calendar_plans (id, user_id) on delete cascade
);

create index calendar_plan_blocks_user_idx on public.calendar_plan_blocks (user_id);

-- What is different on a single day: a block at another time or left out (no times), or an extra block (no block_id).
create table public.calendar_plan_overrides (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day date not null,
  block_id uuid,
  kind text check (kind in ('sleep', 'work', 'prep', 'commute', 'meal', 'study', 'reading', 'activity', 'chores', 'leisure', 'other')),
  title text check (char_length(trim(title)) between 1 and 100),
  start_min smallint check (start_min between 0 and 1439),
  end_min smallint check (end_min between 1 and 1440),

  check ((start_min is null) = (end_min is null) and (start_min is null or end_min > start_min)),
  check (block_id is not null or (kind is not null and title is not null and start_min is not null)),
  unique (block_id, day),
  foreign key (plan_id, user_id) references public.calendar_plans (id, user_id) on delete cascade,
  foreign key (block_id, plan_id) references public.calendar_plan_blocks (id, plan_id) on delete cascade
);

create index calendar_plan_overrides_plan_idx on public.calendar_plan_overrides (plan_id, day);
create index calendar_plan_overrides_user_idx on public.calendar_plan_overrides (user_id);

alter table public.calendar_plans enable row level security;
alter table public.calendar_plan_blocks enable row level security;
alter table public.calendar_plan_overrides enable row level security;

revoke all on public.calendar_plans, public.calendar_plan_blocks, public.calendar_plan_overrides from anon;
grant select, insert, update, delete
  on public.calendar_plans, public.calendar_plan_blocks, public.calendar_plan_overrides to authenticated;

create policy "Owner access" on public.calendar_plans
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Owner access" on public.calendar_plan_blocks
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Owner access" on public.calendar_plan_overrides
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Saves a plan with its blocks in one go. A plan still running when this one starts ends the day before.
-- p_id null = a new plan. Runs as the caller, so RLS applies.
create function public.calendar_save_plan(
  p_id uuid, p_name text, p_starts_on date, p_ends_on date, p_form jsonb, p_blocks jsonb
) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  v_id uuid := p_id;
begin
  update public.calendar_plans
    set ends_on = p_starts_on - 1
    where user_id = (select auth.uid()) and id is distinct from p_id
      and starts_on < p_starts_on and (ends_on is null or ends_on >= p_starts_on);

  if v_id is null then
    insert into public.calendar_plans (name, starts_on, ends_on, form)
      values (p_name, p_starts_on, p_ends_on, p_form)
      returning id into v_id;
  else
    update public.calendar_plans
      set name = p_name, starts_on = p_starts_on, ends_on = p_ends_on, form = p_form
      where id = v_id;
    if not found then
      return null;
    end if;
  end if;

  delete from public.calendar_plan_blocks b
    where b.plan_id = v_id and not exists (
      select 1 from jsonb_to_recordset(p_blocks) as n(weekday smallint, key text)
      where n.weekday = b.weekday and n.key = b.key
    );
  insert into public.calendar_plan_blocks (plan_id, weekday, key, kind, title, start_min, end_min, fixed)
    select v_id, n.weekday, n.key, n.kind, n.title, n.start_min, n.end_min, n.fixed
    from jsonb_to_recordset(p_blocks) as n(
      weekday smallint, key text, kind text, title text, start_min smallint, end_min smallint, fixed boolean
    )
    on conflict (plan_id, weekday, key) do update
      set kind = excluded.kind, title = excluded.title,
          start_min = excluded.start_min, end_min = excluded.end_min, fixed = excluded.fixed;
  return v_id;
end;
$$;

revoke all on function public.calendar_save_plan(uuid, text, date, date, jsonb, jsonb) from public, anon;
grant execute on function public.calendar_save_plan(uuid, text, date, date, jsonb, jsonb) to authenticated;

commit;
