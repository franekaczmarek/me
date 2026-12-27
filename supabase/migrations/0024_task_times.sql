-- Tasks can have an hour: placed in a chores block of the week plan, or set by hand.
-- Applied as migration `0024_task_times`. Wrapped in a transaction: all or nothing.

begin;

-- Local time, like calendar events. Moving a task to another day without giving a time clears it (in the API).
alter table public.todo_tasks add column planned_time time;
alter table public.todo_tasks
  add constraint planned_time_needs_date check (planned_time is null or planned_date is not null);

commit;
