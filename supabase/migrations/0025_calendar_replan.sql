-- The self-adjusting week plan: ticks on blocks, the ranking of kinds, and a log of automatic changes
-- that can be undone. Always private to its owner.
-- Applied as migration `0025_calendar_replan`. Wrapped in a transaction: all or nothing.

begin;

alter table public.calendar_plan_blocks
  -- Goes before the whole ranking (high) or after it (low).
  add column importance text not null default 'normal' check (importance in ('low', 'normal', 'high')),
  add unique (id, user_id);

alter table public.calendar_plan_overrides
  -- An extra block that stands in for a template block missed (or moved away) on `source_day`.
  add column source_block_id uuid,
  add column source_day date,
  add check ((source_block_id is null) = (source_day is null)),
  add check (source_block_id is null or block_id is null),
  -- Each missed block is made up for once.
  add unique (source_block_id, source_day),
  add unique (id, user_id),
  add foreign key (source_block_id, user_id) references public.calendar_plan_blocks (id, user_id) on delete cascade;

-- Blocks ticked off: a template block on a day, or an extra one.
create table public.calendar_plan_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  block_id uuid,
  day date,
  override_id uuid,
  created_at timestamptz not null default now(),

  check ((block_id is null) = (day is null)),
  check ((block_id is null) <> (override_id is null)),
  unique (block_id, day),
  unique (override_id),
  foreign key (block_id, user_id) references public.calendar_plan_blocks (id, user_id) on delete cascade,
  foreign key (override_id, user_id) references public.calendar_plan_overrides (id, user_id) on delete cascade
);
create index calendar_plan_checks_user_idx on public.calendar_plan_checks (user_id);

create table public.calendar_priorities (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  -- Kinds, the most important first.
  ranking text[] not null default array['chores', 'study', 'activity', 'reading', 'leisure']
    check (ranking @> array['chores', 'study', 'activity', 'reading', 'leisure'] and cardinality(ranking) = 5),
  auto boolean not null default true,
  -- Local time it was switched on; things missed earlier are left alone.
  since timestamp not null
);

create table public.calendar_plan_changes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Changes made together are undone together.
  group_id uuid not null,
  seq smallint not null,
  -- The thing at its old place. Unique, so nothing is moved from one place twice: not by two open tabs,
  -- and not again after the user has undone it.
  key text not null check (char_length(key) between 1 and 200),
  kind text not null,
  title text not null,
  from_day date not null,
  from_min smallint not null,
  -- null = there was no room.
  to_day date,
  to_min smallint,
  reason text not null,
  -- [{type, id, day, before, after}], see calendar_plan_step.
  ops jsonb not null check (jsonb_typeof(ops) = 'array'),
  created_at timestamptz not null default now(),
  seen_at timestamptz,
  undone_at timestamptz,

  unique (user_id, key)
);
create index calendar_plan_changes_group_idx on public.calendar_plan_changes (group_id);

alter table public.calendar_plan_checks enable row level security;
alter table public.calendar_priorities enable row level security;
alter table public.calendar_plan_changes enable row level security;

revoke all on public.calendar_plan_checks, public.calendar_priorities, public.calendar_plan_changes from anon;
grant select, insert, update, delete
  on public.calendar_plan_checks, public.calendar_priorities, public.calendar_plan_changes to authenticated;

create policy "Owner access" on public.calendar_plan_checks
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Owner access" on public.calendar_priorities
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Owner access" on public.calendar_plan_changes
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- One step of a change, forwards or back. False (and nothing done) when the thing isn't as `p_from` says any
-- more, or is ticked off. JSON null = no row. Runs as the caller, so RLS applies.
--   block: the change of block `id` on `day`: {start_min, end_min} (nulls = left out)
--   extra: the extra block `id`: {plan_id, day, kind, title, start_min, end_min, source_block_id, source_day}
--   task:  the task `id`: {planned_date, planned_time, postponed_count}
create function public.calendar_plan_step(p_op jsonb, p_from jsonb, p_to jsonb) returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare
  v_id uuid := (p_op ->> 'id')::uuid;
  v_day date := (p_op ->> 'day')::date;
  v_now public.calendar_plan_overrides;
begin
  if p_op ->> 'type' = 'task' then
    update public.todo_tasks
      set planned_date = (p_to ->> 'planned_date')::date,
          planned_time = (p_to ->> 'planned_time')::time,
          postponed_count = coalesce((p_to ->> 'postponed_count')::integer, postponed_count)
      where id = v_id and status = 'open'
        and planned_date is not distinct from (p_from ->> 'planned_date')::date
        and planned_time is not distinct from (p_from ->> 'planned_time')::time;
    return found;
  end if;

  if p_op ->> 'type' = 'block' then
    if exists (select 1 from public.calendar_plan_checks where block_id = v_id and day = v_day) then
      return false;
    end if;
    select * into v_now from public.calendar_plan_overrides where block_id = v_id and day = v_day;
    if found <> (jsonb_typeof(p_from) = 'object')
       or v_now.start_min is distinct from (p_from ->> 'start_min')::smallint
       or v_now.end_min is distinct from (p_from ->> 'end_min')::smallint then
      return false;
    end if;
    if jsonb_typeof(p_to) = 'null' then
      delete from public.calendar_plan_overrides where id = v_now.id;
    else
      insert into public.calendar_plan_overrides (plan_id, block_id, day, start_min, end_min)
        select b.plan_id, b.id, v_day, (p_to ->> 'start_min')::smallint, (p_to ->> 'end_min')::smallint
        from public.calendar_plan_blocks b where b.id = v_id
        on conflict (block_id, day) do update set start_min = excluded.start_min, end_min = excluded.end_min;
    end if;
    return true;
  end if;

  if exists (select 1 from public.calendar_plan_checks where override_id = v_id) then
    return false;
  end if;
  select * into v_now from public.calendar_plan_overrides where id = v_id and block_id is null;
  if found <> (jsonb_typeof(p_from) = 'object')
     or v_now.day is distinct from (p_from ->> 'day')::date
     or v_now.start_min is distinct from (p_from ->> 'start_min')::smallint
     or v_now.end_min is distinct from (p_from ->> 'end_min')::smallint then
    return false;
  end if;
  if jsonb_typeof(p_to) = 'null' then
    delete from public.calendar_plan_overrides where id = v_id;
  else
    insert into public.calendar_plan_overrides
        (id, plan_id, day, kind, title, start_min, end_min, source_block_id, source_day)
      values (v_id, (p_to ->> 'plan_id')::uuid, (p_to ->> 'day')::date, p_to ->> 'kind', p_to ->> 'title',
        (p_to ->> 'start_min')::smallint, (p_to ->> 'end_min')::smallint,
        (p_to ->> 'source_block_id')::uuid, (p_to ->> 'source_day')::date)
      on conflict (id) do update
        set plan_id = excluded.plan_id, day = excluded.day,
            start_min = excluded.start_min, end_min = excluded.end_min;
  end if;
  return true;
end;
$$;

-- Saves automatic changes, all or none. False when the plan has changed since they were worked out, or another
-- tab was first.
create function public.calendar_apply_replan(p_changes jsonb) returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare
  v_change jsonb;
  v_op jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('calendar_replan:' || (select auth.uid())::text, 0));
  delete from public.calendar_plan_changes
    where user_id = (select auth.uid()) and created_at < now() - interval '30 days';
  begin
    for v_change in select * from jsonb_array_elements(p_changes) loop
      insert into public.calendar_plan_changes
          (group_id, seq, key, kind, title, from_day, from_min, to_day, to_min, reason, ops)
        values ((v_change ->> 'group_id')::uuid, (v_change ->> 'seq')::smallint, v_change ->> 'key',
          v_change ->> 'kind', v_change ->> 'title',
          (v_change ->> 'from_day')::date, (v_change ->> 'from_min')::smallint,
          (v_change ->> 'to_day')::date, (v_change ->> 'to_min')::smallint,
          v_change ->> 'reason', v_change -> 'ops');
      for v_op in select * from jsonb_array_elements(v_change -> 'ops') loop
        if not public.calendar_plan_step(v_op, v_op -> 'before', v_op -> 'after') then
          raise exception 'stale';
        end if;
      end loop;
    end loop;
  exception when raise_exception or unique_violation or foreign_key_violation then
    return false;
  end;
  return true;
end;
$$;

-- Puts back what a group of changes moved; things changed since then stay as they are.
-- Returns how many steps were put back, null when there is no such group (or it was undone before).
create function public.calendar_undo_replan(p_group uuid) returns integer
language plpgsql security invoker set search_path = ''
as $$
declare
  v_change public.calendar_plan_changes;
  v_op jsonb;
  v_any boolean := false;
  v_done integer := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('calendar_replan:' || (select auth.uid())::text, 0));
  for v_change in
    select * from public.calendar_plan_changes where group_id = p_group and undone_at is null order by seq desc
  loop
    v_any := true;
    for v_op in
      select o.value from jsonb_array_elements(v_change.ops) with ordinality as o(value, n) order by o.n desc
    loop
      if public.calendar_plan_step(v_op, v_op -> 'after', v_op -> 'before') then
        v_done := v_done + 1;
      end if;
    end loop;
  end loop;
  update public.calendar_plan_changes set undone_at = now() where group_id = p_group and undone_at is null;
  return case when v_any then v_done end;
end;
$$;

revoke all on function public.calendar_plan_step(jsonb, jsonb, jsonb) from public, anon;
revoke all on function public.calendar_apply_replan(jsonb) from public, anon;
revoke all on function public.calendar_undo_replan(uuid) from public, anon;
grant execute on function public.calendar_plan_step(jsonb, jsonb, jsonb) to authenticated;
grant execute on function public.calendar_apply_replan(jsonb) to authenticated;
grant execute on function public.calendar_undo_replan(uuid) to authenticated;

commit;
