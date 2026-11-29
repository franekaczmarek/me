-- Households: users who share part of their data (e.g. partners). A user belongs to at most one.
-- Joining happens through single-use invite codes that expire after 7 days.
-- Creating, joining, leaving and removing members go through security-definer functions:
-- they must be atomic, and someone outside a household can't see its invites under RLS.
-- Errors raised here use SQLSTATE 'HH' + an HTTP status (HH403, HH404, HH409); the backend maps them.
-- Applied as migration `0007_households`.

begin;

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 60),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger households_set_updated_at
  before update on public.households
  for each row execute function public.set_updated_at();

create table public.household_members (
  household_id uuid not null references public.households (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  color text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id),
  unique (user_id) -- at most one household per user
);

create table public.household_invites (
  code text primary key
    default replace(replace(encode(extensions.gen_random_bytes(12), 'base64'), '+', '-'), '/', '_'),
  household_id uuid not null references public.households (id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_by uuid references auth.users (id) on delete set null,
  used_at timestamptz
);

create index household_invites_household_idx on public.household_invites (household_id);

-- ---------------------------------------------------------------------------
-- Helpers for RLS (security definer: they read household_members past its own policies).
-- ---------------------------------------------------------------------------
create or replace function public.my_household_id()
returns uuid
language sql stable security definer
set search_path = ''
as $$
  select household_id from public.household_members where user_id = (select auth.uid());
$$;

create or replace function public.is_household_member(hid uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.household_members where household_id = hid and user_id = (select auth.uid())
  );
$$;

create or replace function public.is_household_owner(hid uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.household_members
    where household_id = hid and user_id = (select auth.uid()) and role = 'owner'
  );
$$;

-- First palette colour no member of the household uses yet (coral, sky, mint, lavender, …).
create or replace function public.household_next_color(hid uuid)
returns text
language sql stable security definer
set search_path = ''
as $$
  select coalesce(
    (select c from unnest(array['#ff7a6b', '#56a8f5', '#4cc9a0', '#9b87f5', '#f2c14e', '#f27fb2', '#3bbfc9', '#ffa36c'])
       with ordinality as p(c, n)
     where c not in (select color from public.household_members where household_id = hid)
     order by n limit 1),
    '#ff7a6b'
  );
$$;

-- ---------------------------------------------------------------------------
-- Actions
-- ---------------------------------------------------------------------------
create or replace function public.create_household(p_name text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  hid uuid;
begin
  if uid is null then
    raise exception 'Not logged in' using errcode = 'HH401';
  end if;
  if public.my_household_id() is not null then
    raise exception 'You are already in a household' using errcode = 'HH409';
  end if;
  insert into public.households (name, created_by) values (trim(p_name), uid) returning id into hid;
  insert into public.household_members (household_id, user_id, role, color)
    values (hid, uid, 'owner', public.household_next_color(hid));
  return hid;
end;
$$;

create or replace function public.join_household(p_code text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  invite public.household_invites;
  current_hid uuid := public.my_household_id();
begin
  if uid is null then
    raise exception 'Not logged in' using errcode = 'HH401';
  end if;
  select * into invite from public.household_invites where code = p_code for update;
  if not found or invite.used_by is not null or invite.expires_at < now() then
    raise exception 'This invite link is invalid, used or expired' using errcode = 'HH404';
  end if;
  if current_hid = invite.household_id then
    raise exception 'You are already in this household' using errcode = 'HH409';
  elsif current_hid is not null then
    raise exception 'Leave your current household first' using errcode = 'HH409';
  end if;
  insert into public.household_members (household_id, user_id, role, color)
    values (invite.household_id, uid, 'member', public.household_next_color(invite.household_id));
  update public.household_invites set used_by = uid, used_at = now() where code = p_code;
  return invite.household_id;
end;
$$;

-- Leaving as the last member deletes the household; an owner leaving hands ownership
-- to the member who joined first.
create or replace function public.leave_household()
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  hid uuid := public.my_household_id();
  was_owner boolean;
begin
  if hid is null then
    raise exception 'You are not in a household' using errcode = 'HH404';
  end if;
  delete from public.household_members where household_id = hid and user_id = uid
    returning role = 'owner' into was_owner;
  if not exists (select 1 from public.household_members where household_id = hid) then
    delete from public.households where id = hid;
  elsif was_owner then
    update public.household_members set role = 'owner'
    where household_id = hid
      and user_id = (select user_id from public.household_members where household_id = hid order by joined_at limit 1);
  end if;
end;
$$;

create or replace function public.remove_household_member(p_user_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  hid uuid := public.my_household_id();
begin
  if hid is null or not public.is_household_owner(hid) then
    raise exception 'Only the household owner can remove members' using errcode = 'HH403';
  end if;
  if p_user_id = (select auth.uid()) then
    raise exception 'Leave the household instead of removing yourself' using errcode = 'HH409';
  end if;
  delete from public.household_members where household_id = hid and user_id = p_user_id;
  if not found then
    raise exception 'Member not found' using errcode = 'HH404';
  end if;
end;
$$;

-- Members of my household with their name and email (other users' rows are otherwise hidden).
create or replace function public.household_member_list()
returns table (user_id uuid, role text, color text, joined_at timestamptz, display_name text, email text)
language sql stable security definer
set search_path = ''
as $$
  select m.user_id, m.role, m.color, m.joined_at, p.display_name, u.email::text
  from public.household_members m
  join auth.users u on u.id = m.user_id
  left join public.profiles p on p.id = m.user_id
  where m.household_id = public.my_household_id()
  order by m.joined_at;
$$;

-- What an invite leads to, for the "Join …?" page. No rows when the code isn't usable.
create or replace function public.household_invite_preview(p_code text)
returns table (household_id uuid, household_name text, invited_by text, member_count int, expires_at timestamptz)
language sql stable security definer
set search_path = ''
as $$
  select h.id, h.name, coalesce(p.display_name, split_part(u.email::text, '@', 1)),
         (select count(*)::int from public.household_members m where m.household_id = h.id),
         i.expires_at
  from public.household_invites i
  join public.households h on h.id = i.household_id
  left join auth.users u on u.id = i.created_by
  left join public.profiles p on p.id = i.created_by
  where i.code = p_code and i.used_by is null and i.expires_at >= now();
$$;

revoke all on function public.my_household_id(), public.is_household_member(uuid), public.is_household_owner(uuid),
  public.household_next_color(uuid), public.create_household(text), public.join_household(text),
  public.leave_household(), public.remove_household_member(uuid), public.household_member_list(),
  public.household_invite_preview(text)
  from public, anon;
-- Supabase grants execute to `authenticated` directly; the colour helper is internal.
revoke execute on function public.household_next_color(uuid) from authenticated;
grant execute on function public.my_household_id(), public.is_household_member(uuid), public.is_household_owner(uuid),
  public.create_household(text), public.join_household(text), public.leave_household(),
  public.remove_household_member(uuid), public.household_member_list(), public.household_invite_preview(text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- RLS: members see their household; only the owner renames it; everyone picks their own colour.
-- ---------------------------------------------------------------------------
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.household_invites enable row level security;

revoke all on public.households, public.household_members, public.household_invites from anon, authenticated;
grant select, update (name) on public.households to authenticated;
grant select, update (color) on public.household_members to authenticated;
grant select, insert (household_id), delete on public.household_invites to authenticated;

create policy "Members read" on public.households
  for select to authenticated using (public.is_household_member(id));
create policy "Owner renames" on public.households
  for update to authenticated
  using (public.is_household_owner(id)) with check (public.is_household_owner(id));

create policy "Members read" on public.household_members
  for select to authenticated using (public.is_household_member(household_id));
create policy "Own colour" on public.household_members
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "Members read" on public.household_invites
  for select to authenticated using (public.is_household_member(household_id));
create policy "Members invite" on public.household_invites
  for insert to authenticated
  with check (public.is_household_member(household_id) and created_by = (select auth.uid()));
create policy "Members revoke" on public.household_invites
  for delete to authenticated using (public.is_household_member(household_id));

commit;
