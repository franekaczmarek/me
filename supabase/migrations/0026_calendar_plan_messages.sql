-- The conversation about the week plan. An assistant message may carry a proposal: operations that change
-- nothing until the user applies them. Always private to its owner.
-- Applied as migration `0026_calendar_plan_messages`. Wrapped in a transaction: all or nothing.

begin;

create table public.calendar_plan_messages (
  id uuid primary key default gen_random_uuid(),
  -- The order of the conversation (a question and its answer are saved at once).
  seq bigint generated always as identity,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) between 1 and 10000),
  -- Checked operations with the state they were made for (see `plan_ops.py`).
  operations jsonb not null default '[]' check (jsonb_typeof(operations) = 'array'),
  warnings jsonb not null default '[]' check (jsonb_typeof(warnings) = 'array'),
  -- outdated = something changed before it was applied.
  status text not null default 'none' check (status in ('none', 'open', 'applied', 'discarded', 'outdated')),
  created_at timestamptz not null default now(),

  check ((status = 'none') = (operations = '[]'::jsonb)),
  check (role = 'assistant' or status = 'none')
);
create index calendar_plan_messages_user_idx on public.calendar_plan_messages (user_id, seq);

alter table public.calendar_plan_messages enable row level security;
revoke all on public.calendar_plan_messages from anon;
grant select, insert, update, delete on public.calendar_plan_messages to authenticated;
create policy "Owner access" on public.calendar_plan_messages
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

commit;
