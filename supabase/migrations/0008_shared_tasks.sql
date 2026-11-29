-- Sharing to-do tasks and calendar events with the household.
-- household_id null = private to user_id (the creator); set = shared with that household: every
-- member can read and change it (the creator too only while a member). Tasks can be assigned to
-- one member (assignee_id, null = anyone); completed_by records who ticked a task off.
-- Routine occurrences stay private. Applied as migration `0008_shared_tasks`.

begin;

-- ---------------------------------------------------------------------------
-- Tasks
-- ---------------------------------------------------------------------------
alter table public.todo_tasks
  add column household_id uuid references public.households (id) on delete set null,
  add column assignee_id uuid,
  add column completed_by uuid references auth.users (id) on delete set null,
  -- The assignee is a member of the task's household; leaving it unassigns their tasks.
  add constraint todo_tasks_assignee_member_fkey foreign key (household_id, assignee_id)
    references public.household_members (household_id, user_id) on delete set null (assignee_id),
  add constraint todo_tasks_routines_private check (routine_id is null or household_id is null);

create index todo_tasks_household_planned_idx on public.todo_tasks (household_id, planned_date)
  where household_id is not null;
create index todo_tasks_household_assignee_idx on public.todo_tasks (household_id, assignee_id)
  where assignee_id is not null;
create index todo_tasks_completed_by_idx on public.todo_tasks (completed_by) where completed_by is not null;

-- Who ticked it off: whoever sets status to done (cleared when reopened).
create or replace function public.todo_track_completed_by()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'done' and (tg_op = 'INSERT' or old.status is distinct from 'done') then
    new.completed_by = coalesce((select auth.uid()), new.completed_by);
  elsif new.status <> 'done' then
    new.completed_by = null;
  end if;
  return new;
end;
$$;

create trigger todo_tasks_track_completed_by
  before insert or update of status on public.todo_tasks
  for each row execute function public.todo_track_completed_by();

update public.todo_tasks set completed_by = user_id where status = 'done';

drop policy "Owner access" on public.todo_tasks;
create policy "Owner or household" on public.todo_tasks
  for all to authenticated
  using (
    (household_id is null and user_id = (select auth.uid()))
    or household_id = (select public.my_household_id())
  )
  with check (
    (household_id is null and user_id = (select auth.uid()))
    or household_id = (select public.my_household_id())
  );

-- ---------------------------------------------------------------------------
-- Calendar events
-- ---------------------------------------------------------------------------
alter table public.calendar_events
  add column household_id uuid references public.households (id) on delete set null;

create index calendar_events_household_start_idx on public.calendar_events (household_id, start_date)
  where household_id is not null;

drop policy "Owner access" on public.calendar_events;
create policy "Owner or household" on public.calendar_events
  for all to authenticated
  using (
    (household_id is null and user_id = (select auth.uid()))
    or household_id = (select public.my_household_id())
  )
  with check (
    (household_id is null and user_id = (select auth.uid()))
    or household_id = (select public.my_household_id())
  );

commit;
