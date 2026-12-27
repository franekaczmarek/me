-- One absence for the whole app: a day off says whether it is paid leave (or a holiday), sick leave or
-- unpaid leave. The calendar and To-do plan around it; Budget's pay forecast counts sick and unpaid days.
-- Applied as migration `0022_days_off_kind`.

alter table public.calendar_days_off
  add column kind text not null default 'day_off' check (kind in ('day_off', 'sick', 'unpaid'));
