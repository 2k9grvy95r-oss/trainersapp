-- Club section, phase 1 (Nico, 2026-12-05): club functions, volunteer events with a
-- shift roster (tasks x time blocks, as in the club app TTC Sint-Truiden uses today),
-- a to-do list per event (draaiboek), evaluation, templates, and meal orders paid by
-- bank transfer with a structured message.
--   * Club functions (chair, treasurer, volunteer coordinator, ...) are given by the club
--     manager. They are not profiles in the switcher; they open parts of the club section.
--   * Everything is per club: each club makes its own events, tasks and menus.
--   * Volunteers without an account sign up with a personal link (token) sent by e-mail.
--   * Meal orders: an open order link per event; no online payment (bank transfer).

-- ---------------------------------------------------------------------------
-- 1. Club functions
-- ---------------------------------------------------------------------------
create table public.club_function (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  user_id uuid not null references public.profile (id) on delete cascade,
  function text not null check (function in (
    'chair', 'secretary', 'treasurer', 'board_member', 'volunteer_coordinator', 'event_manager',
    'interclub_manager', 'captain', 'materials', 'integrity_officer')),
  valid_from date not null default current_date,
  valid_to date,
  created_at timestamptz not null default now(),
  unique (club_id, user_id, function)
);
create index on public.club_function (user_id);

-- Users linked to a club: staff with a role, players with a login, parents of players.
create function public.club_member_users(p_club uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select user_id from public.role_assignment
  where club_id = p_club and public.in_range(valid_from, valid_to)
  union select user_id from public.player where club_id = p_club and active and user_id is not null
  union select pc.parent_id from public.parent_child pc join public.player p on p.id = pc.player_id
  where p.club_id = p_club and p.active
  union select user_id from public.club_function
  where club_id = p_club and public.in_range(valid_from, valid_to)
$$;
revoke execute on function public.club_member_users(uuid) from public, anon, authenticated;

-- Is the chosen profile linked to this club (staff of the club, player, parent of a player)?
create function public.in_club(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or public.is_club_member(p_club)
    or (public.ctx_free() and exists (
      select 1 from public.club_function
      where club_id = p_club and user_id = auth.uid() and public.in_range(valid_from, valid_to)))
$$;

-- Does the logged-in user hold one of these functions in the club (within the chosen profile)?
create function public.has_club_function(p_club uuid, p_functions text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.club_function
    where club_id = p_club and user_id = auth.uid() and function = any (p_functions)
      and public.in_range(valid_from, valid_to))
    and (public.ctx_free() or p_club in (select public.my_club_ids()))
$$;

create function public.can_manage_club_functions(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or public.has_club_role(p_club, array['club_manager']::public.app_role[])
$$;

-- Volunteer work: club manager, chair and volunteer coordinator manage everything.
create function public.can_manage_volunteering(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_manage_club_functions(p_club)
    or public.has_club_function(p_club, array['chair', 'volunteer_coordinator'])
$$;

revoke execute on function public.in_club(uuid) from public, anon;
revoke execute on function public.has_club_function(uuid, text[]) from public, anon;
revoke execute on function public.can_manage_club_functions(uuid) from public, anon;
revoke execute on function public.can_manage_volunteering(uuid) from public, anon;
grant execute on function public.in_club(uuid) to authenticated;
grant execute on function public.has_club_function(uuid, text[]) to authenticated;
grant execute on function public.can_manage_club_functions(uuid) to authenticated;
grant execute on function public.can_manage_volunteering(uuid) to authenticated;

alter table public.club_function enable row level security;
create policy club_function_read on public.club_function for select to authenticated
  using (user_id = auth.uid() or public.in_club(club_id));
create policy club_function_insert on public.club_function for insert to authenticated
  with check (public.can_manage_club_functions(club_id));
create policy club_function_update on public.club_function for update to authenticated
  using (public.can_manage_club_functions(club_id)) with check (public.can_manage_club_functions(club_id));
create policy club_function_delete on public.club_function for delete to authenticated
  using (public.can_manage_club_functions(club_id));
grant select, insert, update, delete on public.club_function to authenticated;

-- Functions of a club with names (profile names are not readable for everybody).
create function public.club_functions(p_club uuid)
returns table (id uuid, user_id uuid, function text, name text, email text, valid_from date, valid_to date)
language sql stable security definer set search_path = public as $$
  select f.id, f.user_id, f.function,
         coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)),
         case when public.can_manage_club_functions(p_club) then p.email end,
         f.valid_from, f.valid_to
  from public.club_function f join public.profile p on p.id = f.user_id
  where f.club_id = p_club and (public.in_club(p_club) or public.can_manage_club_functions(p_club))
  order by f.function, 4
$$;
revoke execute on function public.club_functions(uuid) from public, anon;
grant execute on function public.club_functions(uuid) to authenticated;

-- Give a function by e-mail address (the person must have logged in once).
create function public.assign_club_function(p_club uuid, p_email text, p_function text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid;
  v_id uuid;
begin
  if not public.can_manage_club_functions(p_club) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select id into v_user from public.profile where lower(email) = lower(trim(p_email)) limit 1;
  if v_user is null then
    raise exception 'unknown user' using errcode = 'P0002';
  end if;
  insert into public.club_function (club_id, user_id, function) values (p_club, v_user, p_function)
  on conflict (club_id, user_id, function) do update set valid_to = null
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.assign_club_function(uuid, text, text) from public, anon;
grant execute on function public.assign_club_function(uuid, text, text) to authenticated;

-- My clubs with my functions (for the club tile on the home and volunteer pages).
create function public.my_club_functions()
returns table (club_id uuid, club text, functions text[], manage_volunteers boolean)
language sql stable security definer set search_path = public as $$
  select c.id, c.name,
         coalesce(array(select f.function from public.club_function f
                        where f.club_id = c.id and f.user_id = auth.uid() and public.in_range(f.valid_from, f.valid_to)
                        order by 1), '{}'),
         public.can_manage_volunteering(c.id)
  from public.club c
  where c.id in (select public.my_club_ids())
     or (public.ctx_free() and c.id in (select f.club_id from public.club_function f where f.user_id = auth.uid()))
  order by c.name
$$;
revoke execute on function public.my_club_functions() from public, anon;
grant execute on function public.my_club_functions() to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Bank details of a club (used for meal orders now, membership fees later)
-- ---------------------------------------------------------------------------
create table public.club_finance (
  club_id uuid primary key references public.club (id) on delete cascade,
  iban text,
  bic text,
  account_name text,
  updated_at timestamptz not null default now()
);
create function public.can_manage_club_money(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_manage_club_functions(p_club) or public.has_club_function(p_club, array['chair', 'treasurer'])
$$;
revoke execute on function public.can_manage_club_money(uuid) from public, anon;
grant execute on function public.can_manage_club_money(uuid) to authenticated;
alter table public.club_finance enable row level security;
create policy club_finance_read on public.club_finance for select to authenticated using (public.in_club(club_id));
create policy club_finance_write on public.club_finance for all to authenticated
  using (public.can_manage_club_money(club_id)) with check (public.can_manage_club_money(club_id));
grant select, insert, update, delete on public.club_finance to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Volunteer events
-- ---------------------------------------------------------------------------
create table public.volunteer_event (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  title text not null,
  details text,
  starts_on date not null,
  ends_on date not null,
  is_template boolean not null default false,
  registration_open boolean not null default false,   -- volunteers can sign up
  allow_when_full boolean not null default false,     -- sign up for blocks that are already full
  manager_id uuid references public.profile (id) on delete set null,  -- event manager (trekker)
  orders_open boolean not null default false,         -- meal orders via the order link
  order_token uuid not null unique default gen_random_uuid(),
  order_info text,                                    -- shown on the order form (place, take-away, ...)
  eval_strengths text,
  eval_improvements text,
  created_by uuid references public.profile (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);
create index on public.volunteer_event (club_id, starts_on);

create function public.can_manage_volunteer_event(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.volunteer_event e
    where e.id = p_event
      and (public.can_manage_volunteering(e.club_id)
           or (e.manager_id = auth.uid() and public.in_club(e.club_id))))
$$;
create function public.can_see_volunteer_event(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.volunteer_event e
    where e.id = p_event
      and (public.can_manage_volunteer_event(e.id)
           or (not e.is_template and (e.registration_open or e.orders_open) and public.in_club(e.club_id))))
$$;
revoke execute on function public.can_manage_volunteer_event(uuid) from public, anon;
revoke execute on function public.can_see_volunteer_event(uuid) from public, anon;
grant execute on function public.can_manage_volunteer_event(uuid) to authenticated;
grant execute on function public.can_see_volunteer_event(uuid) to authenticated;

alter table public.volunteer_event enable row level security;
create policy volunteer_event_read on public.volunteer_event for select to authenticated
  using (public.can_see_volunteer_event(id) or public.can_manage_volunteering(club_id));
create policy volunteer_event_insert on public.volunteer_event for insert to authenticated
  with check (public.can_manage_volunteering(club_id));
create policy volunteer_event_update on public.volunteer_event for update to authenticated
  using (public.can_manage_volunteer_event(id)) with check (public.can_manage_volunteer_event(id));
create policy volunteer_event_delete on public.volunteer_event for delete to authenticated
  using (public.can_manage_volunteering(club_id));
grant select, insert, update, delete on public.volunteer_event to authenticated;

create table public.volunteer_task (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.volunteer_event (id) on delete cascade,
  name text not null,
  sort integer not null default 0
);
create index on public.volunteer_task (event_id);

create table public.volunteer_slot (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.volunteer_event (id) on delete cascade,
  day date not null,
  starts_at time not null,
  ends_at time not null,
  check (ends_at > starts_at)
);
create index on public.volunteer_slot (event_id, day, starts_at);

-- How many volunteers a task needs in a time block (the roster cell).
create table public.volunteer_need (
  event_id uuid not null references public.volunteer_event (id) on delete cascade,
  slot_id uuid not null references public.volunteer_slot (id) on delete cascade,
  task_id uuid not null references public.volunteer_task (id) on delete cascade,
  needed integer not null check (needed > 0),
  primary key (slot_id, task_id)
);
create index on public.volunteer_need (event_id);

-- Draaiboek: what has to be done before the event (days_before = 84 for "T-12 weeks").
create table public.volunteer_todo (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.volunteer_event (id) on delete cascade,
  title text not null,
  days_before integer not null default 0,
  owner text,
  status text not null default 'open' check (status in ('open', 'busy', 'done')),
  note text,
  sort integer not null default 0
);
create index on public.volunteer_todo (event_id);

-- Helpers without an account (or before they have one): signed up through a personal link.
create table public.volunteer_guest (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  name text not null,
  email text,
  phone text,
  token uuid not null unique default gen_random_uuid(),
  created_by uuid references public.profile (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.volunteer_guest (club_id);

create table public.volunteer_signup (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.volunteer_event (id) on delete cascade,
  slot_id uuid not null references public.volunteer_slot (id) on delete cascade,
  task_id uuid not null references public.volunteer_task (id) on delete cascade,
  user_id uuid references public.profile (id) on delete cascade,
  guest_id uuid references public.volunteer_guest (id) on delete cascade,
  assigned_by uuid references public.profile (id) on delete set null, -- null = signed up themselves
  created_at timestamptz not null default now(),
  check (num_nonnulls(user_id, guest_id) = 1)
);
create unique index volunteer_signup_user on public.volunteer_signup (slot_id, task_id, user_id) where user_id is not null;
create unique index volunteer_signup_guest on public.volunteer_signup (slot_id, task_id, guest_id) where guest_id is not null;
create index on public.volunteer_signup (event_id);
create index on public.volunteer_signup (user_id);
create index on public.volunteer_signup (guest_id);

-- Interests a club asks on its volunteer form (each club its own list).
create table public.volunteer_interest (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  name text not null,
  sort integer not null default 0,
  unique (club_id, name)
);

-- The volunteer form (fiche): interests, availability, skills. Members only.
create table public.volunteer_profile (
  club_id uuid not null references public.club (id) on delete cascade,
  user_id uuid not null references public.profile (id) on delete cascade,
  interests uuid[] not null default '{}',
  availability text,
  skills text,
  phone text,
  updated_at timestamptz not null default now(),
  primary key (club_id, user_id)
);

-- Rules for the child tables: managers write; members read what belongs to an open event.
alter table public.volunteer_task enable row level security;
alter table public.volunteer_slot enable row level security;
alter table public.volunteer_need enable row level security;
alter table public.volunteer_todo enable row level security;
alter table public.volunteer_guest enable row level security;
alter table public.volunteer_signup enable row level security;
alter table public.volunteer_interest enable row level security;
alter table public.volunteer_profile enable row level security;

create policy volunteer_task_read on public.volunteer_task for select to authenticated using (public.can_see_volunteer_event(event_id));
create policy volunteer_task_write on public.volunteer_task for all to authenticated
  using (public.can_manage_volunteer_event(event_id)) with check (public.can_manage_volunteer_event(event_id));
create policy volunteer_slot_read on public.volunteer_slot for select to authenticated using (public.can_see_volunteer_event(event_id));
create policy volunteer_slot_write on public.volunteer_slot for all to authenticated
  using (public.can_manage_volunteer_event(event_id)) with check (public.can_manage_volunteer_event(event_id));
create policy volunteer_need_read on public.volunteer_need for select to authenticated using (public.can_see_volunteer_event(event_id));
create policy volunteer_need_write on public.volunteer_need for all to authenticated
  using (public.can_manage_volunteer_event(event_id)) with check (public.can_manage_volunteer_event(event_id));
create policy volunteer_todo_all on public.volunteer_todo for all to authenticated
  using (public.can_manage_volunteer_event(event_id)) with check (public.can_manage_volunteer_event(event_id));
create policy volunteer_guest_all on public.volunteer_guest for all to authenticated
  using (public.can_manage_volunteering(club_id)) with check (public.can_manage_volunteering(club_id));
-- Signups: own rows, and managers of the event. Signing up goes through volunteer_sign_up().
create policy volunteer_signup_read on public.volunteer_signup for select to authenticated
  using (user_id = auth.uid() or public.can_manage_volunteer_event(event_id));
create policy volunteer_signup_manage on public.volunteer_signup for insert to authenticated
  with check (public.can_manage_volunteer_event(event_id) and assigned_by = auth.uid());
create policy volunteer_signup_delete on public.volunteer_signup for delete to authenticated
  using (public.can_manage_volunteer_event(event_id)
         or (user_id = auth.uid() and exists (select 1 from public.volunteer_slot s where s.id = slot_id and s.day >= current_date)));
create policy volunteer_interest_read on public.volunteer_interest for select to authenticated using (public.in_club(club_id));
create policy volunteer_interest_write on public.volunteer_interest for all to authenticated
  using (public.can_manage_volunteering(club_id)) with check (public.can_manage_volunteering(club_id));
create policy volunteer_profile_own on public.volunteer_profile for all to authenticated
  using (user_id = auth.uid() or public.can_manage_volunteering(club_id))
  with check (user_id = auth.uid() and public.in_club(club_id));

grant select, insert, update, delete on public.volunteer_task, public.volunteer_slot, public.volunteer_need,
  public.volunteer_todo, public.volunteer_guest, public.volunteer_interest, public.volunteer_profile to authenticated;
grant select, insert, delete on public.volunteer_signup to authenticated;

-- Copy an event (as a new edition, or to/from a template). Days move with the start date.
create function public.copy_volunteer_event(p_event uuid, p_starts_on date, p_title text, p_template boolean)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  e public.volunteer_event;
  v_new uuid;
  v_shift integer;
begin
  select * into e from public.volunteer_event where id = p_event;
  if not found or not public.can_manage_volunteering(e.club_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  v_shift := p_starts_on - e.starts_on;
  insert into public.volunteer_event (club_id, title, details, starts_on, ends_on, is_template, allow_when_full, order_info)
  values (e.club_id, coalesce(nullif(trim(p_title), ''), e.title), e.details, p_starts_on, e.ends_on + v_shift,
          coalesce(p_template, false), e.allow_when_full, e.order_info)
  returning id into v_new;

  create temp table _task_map on commit drop as
    select t.id as old_id, gen_random_uuid() as new_id, t.name, t.sort from public.volunteer_task t where t.event_id = p_event;
  insert into public.volunteer_task (id, event_id, name, sort) select new_id, v_new, name, sort from _task_map;
  create temp table _slot_map on commit drop as
    select s.id as old_id, gen_random_uuid() as new_id, s.day, s.starts_at, s.ends_at from public.volunteer_slot s where s.event_id = p_event;
  insert into public.volunteer_slot (id, event_id, day, starts_at, ends_at)
    select new_id, v_new, day + v_shift, starts_at, ends_at from _slot_map;
  insert into public.volunteer_need (event_id, slot_id, task_id, needed)
    select v_new, sm.new_id, tm.new_id, n.needed
    from public.volunteer_need n join _slot_map sm on sm.old_id = n.slot_id join _task_map tm on tm.old_id = n.task_id;
  insert into public.volunteer_todo (event_id, title, days_before, owner, note, sort)
    select v_new, title, days_before, owner, note, sort from public.volunteer_todo where event_id = p_event;
  insert into public.event_menu_item (event_id, name, price_cents, sort)
    select v_new, name, price_cents, sort from public.event_menu_item where event_id = p_event and active;
  insert into public.event_order_shift (event_id, label, sort)
    select v_new, label, sort from public.event_order_shift where event_id = p_event;
  drop table _task_map;
  drop table _slot_map;
  return v_new;
end;
$$;

-- The roster of an event with counts and names. Members see first + last names per block,
-- never contact details; managers also see the e-mail and phone of guests.
create function public.volunteer_board(p_event uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_manage boolean;
  v jsonb;
begin
  if not public.can_see_volunteer_event(p_event) then
    return null;
  end if;
  v_manage := public.can_manage_volunteer_event(p_event);
  select jsonb_build_object(
    'manage', v_manage,
    'tasks', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.sort, t.name)
                       from public.volunteer_task t where t.event_id = p_event), '[]'),
    'slots', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'day', s.day, 'from', to_char(s.starts_at, 'HH24:MI'),
                                                           'to', to_char(s.ends_at, 'HH24:MI')) order by s.day, s.starts_at)
                       from public.volunteer_slot s where s.event_id = p_event), '[]'),
    'needs', coalesce((select jsonb_agg(jsonb_build_object('slot', n.slot_id, 'task', n.task_id, 'needed', n.needed))
                       from public.volunteer_need n where n.event_id = p_event), '[]'),
    'signups', coalesce((select jsonb_agg(jsonb_build_object(
                          'id', su.id, 'slot', su.slot_id, 'task', su.task_id,
                          'mine', su.user_id = auth.uid(),
                          'guest', su.guest_id is not null,
                          'name', coalesce(g.name, nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)),
                          'contact', case when v_manage then coalesce(g.email, p.email) end,
                          'phone', case when v_manage then g.phone end,
                          'assigned', su.assigned_by is not null) order by su.created_at)
                        from public.volunteer_signup su
                        left join public.profile p on p.id = su.user_id
                        left join public.volunteer_guest g on g.id = su.guest_id
                        where su.event_id = p_event), '[]'))
  into v;
  return v;
end;
$$;
revoke execute on function public.volunteer_board(uuid) from public, anon;
revoke execute on function public.copy_volunteer_event(uuid, date, text, boolean) from public, anon;
grant execute on function public.volunteer_board(uuid) to authenticated;
grant execute on function public.copy_volunteer_event(uuid, date, text, boolean) to authenticated;

-- Shared check for signing up (member or guest): open, needed, room left.
create function public.volunteer_check_room(p_event uuid, p_slot uuid, p_task uuid) returns void
language plpgsql stable security definer set search_path = public as $$
declare
  e public.volunteer_event;
  v_needed integer;
  v_taken integer;
begin
  select * into e from public.volunteer_event where id = p_event;
  if not found or e.is_template or not e.registration_open then
    raise exception 'closed' using errcode = '42501';
  end if;
  select needed into v_needed from public.volunteer_need where event_id = p_event and slot_id = p_slot and task_id = p_task;
  if v_needed is null then
    raise exception 'not needed' using errcode = '22023';
  end if;
  if exists (select 1 from public.volunteer_slot where id = p_slot and day < current_date) then
    raise exception 'past' using errcode = '22023';
  end if;
  select count(*) into v_taken from public.volunteer_signup where slot_id = p_slot and task_id = p_task;
  if v_taken >= v_needed and not e.allow_when_full then
    raise exception 'full' using errcode = '23P01';
  end if;
end;
$$;
revoke execute on function public.volunteer_check_room(uuid, uuid, uuid) from public, anon, authenticated;

-- A member signs up for a task in a time block.
create function public.volunteer_sign_up(p_slot uuid, p_task uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_event uuid;
  v_club uuid;
  v_id uuid;
begin
  select s.event_id, e.club_id into v_event, v_club
  from public.volunteer_slot s join public.volunteer_event e on e.id = s.event_id where s.id = p_slot;
  if v_event is null or not public.in_club(v_club) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform public.volunteer_check_room(v_event, p_slot, p_task);
  insert into public.volunteer_signup (event_id, slot_id, task_id, user_id)
  values (v_event, p_slot, p_task, auth.uid())
  on conflict do nothing
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.volunteer_sign_up(uuid, uuid) from public, anon;
grant execute on function public.volunteer_sign_up(uuid, uuid) to authenticated;

-- My shifts (all clubs), for "Mijn shifts" and the home page.
create function public.my_volunteer_shifts()
returns table (signup_id uuid, event_id uuid, event text, club text, day date, starts_at text, ends_at text, task text)
language sql stable security definer set search_path = public as $$
  select su.id, e.id, e.title, c.name, s.day, to_char(s.starts_at, 'HH24:MI'), to_char(s.ends_at, 'HH24:MI'), t.name
  from public.volunteer_signup su
  join public.volunteer_event e on e.id = su.event_id
  join public.club c on c.id = e.club_id
  join public.volunteer_slot s on s.id = su.slot_id
  join public.volunteer_task t on t.id = su.task_id
  where su.user_id = auth.uid() and s.day >= current_date - 1
  order by s.day, s.starts_at
$$;
revoke execute on function public.my_volunteer_shifts() from public, anon;
grant execute on function public.my_volunteer_shifts() to authenticated;

-- People of the club a coordinator can put on the roster (members with a login).
create function public.volunteer_people(p_club uuid) returns table (user_id uuid, name text)
language sql stable security definer set search_path = public as $$
  select p.id, coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1))
  from public.club_member_users(p_club) u join public.profile p on p.id = u
  where public.can_manage_volunteering(p_club)
  order by 2
$$;
revoke execute on function public.volunteer_people(uuid) from public, anon;
grant execute on function public.volunteer_people(uuid) to authenticated;

-- Shifts per volunteer this season (thank-you evening).
create function public.volunteer_counts(p_club uuid, p_from date)
returns table (name text, guest boolean, shifts integer, events integer)
language sql stable security definer set search_path = public as $$
  select coalesce(g.name, nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)), su.guest_id is not null,
         count(*)::integer, count(distinct su.event_id)::integer
  from public.volunteer_signup su
  join public.volunteer_event e on e.id = su.event_id
  join public.volunteer_slot s on s.id = su.slot_id
  left join public.profile p on p.id = su.user_id
  left join public.volunteer_guest g on g.id = su.guest_id
  where e.club_id = p_club and s.day >= p_from and public.can_manage_volunteering(p_club)
  group by 1, 2
  order by 3 desc, 1
$$;
revoke execute on function public.volunteer_counts(uuid, date) from public, anon;
grant execute on function public.volunteer_counts(uuid, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Guests: personal link without login
-- ---------------------------------------------------------------------------
create function public.guest_volunteer_view(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  g public.volunteer_guest;
begin
  select * into g from public.volunteer_guest where token = p_token;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'name', g.name,
    'club', (select name from public.club where id = g.club_id),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'title', e.title, 'details', e.details, 'starts_on', e.starts_on, 'ends_on', e.ends_on,
        'allow_when_full', e.allow_when_full,
        'tasks', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.sort, t.name)
                           from public.volunteer_task t where t.event_id = e.id), '[]'),
        'slots', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'day', s.day, 'from', to_char(s.starts_at, 'HH24:MI'),
                                                               'to', to_char(s.ends_at, 'HH24:MI')) order by s.day, s.starts_at)
                           from public.volunteer_slot s where s.event_id = e.id), '[]'),
        'needs', coalesce((select jsonb_agg(jsonb_build_object('slot', n.slot_id, 'task', n.task_id, 'needed', n.needed,
                                 'taken', (select count(*) from public.volunteer_signup x where x.slot_id = n.slot_id and x.task_id = n.task_id)))
                           from public.volunteer_need n where n.event_id = e.id), '[]'),
        'mine', coalesce((select jsonb_agg(jsonb_build_object('id', su.id, 'slot', su.slot_id, 'task', su.task_id))
                          from public.volunteer_signup su where su.event_id = e.id and su.guest_id = g.id), '[]'))
        order by e.starts_on)
      from public.volunteer_event e
      where e.club_id = g.club_id and not e.is_template and e.ends_on >= current_date
        and (e.registration_open or exists (select 1 from public.volunteer_signup su where su.event_id = e.id and su.guest_id = g.id))
    ), '[]'));
end;
$$;

create function public.guest_volunteer_sign_up(p_token uuid, p_slot uuid, p_task uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  g public.volunteer_guest;
  v_event uuid;
  v_id uuid;
begin
  select * into g from public.volunteer_guest where token = p_token;
  select s.event_id into v_event from public.volunteer_slot s join public.volunteer_event e on e.id = s.event_id
  where s.id = p_slot and e.club_id = g.club_id;
  if g.id is null or v_event is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform public.volunteer_check_room(v_event, p_slot, p_task);
  insert into public.volunteer_signup (event_id, slot_id, task_id, guest_id)
  values (v_event, p_slot, p_task, g.id)
  on conflict do nothing
  returning id into v_id;
  return v_id;
end;
$$;

create function public.guest_volunteer_cancel(p_token uuid, p_signup uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  delete from public.volunteer_signup su
  using public.volunteer_guest g, public.volunteer_slot s
  where su.id = p_signup and su.guest_id = g.id and g.token = p_token
    and s.id = su.slot_id and s.day >= current_date;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;
revoke execute on function public.guest_volunteer_view(uuid) from public;
revoke execute on function public.guest_volunteer_sign_up(uuid, uuid, uuid) from public;
revoke execute on function public.guest_volunteer_cancel(uuid, uuid) from public;
grant execute on function public.guest_volunteer_view(uuid) to anon, authenticated;
grant execute on function public.guest_volunteer_sign_up(uuid, uuid, uuid) to anon, authenticated;
grant execute on function public.guest_volunteer_cancel(uuid, uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Mail to people without an account (guest links, order confirmations)
-- ---------------------------------------------------------------------------
create table public.guest_mail (
  id uuid primary key default gen_random_uuid(),
  club_id uuid references public.club (id) on delete cascade,
  to_email text not null,
  subject text not null,
  body text not null,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  failed boolean not null default false
);
create index guest_mail_pending on public.guest_mail (created_at) where sent_at is null and not failed;
alter table public.guest_mail enable row level security;
create policy guest_mail_read on public.guest_mail for select to authenticated using (public.can_manage_volunteering(club_id));
grant select on public.guest_mail to authenticated;

create function public.request_guest_mail() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_url text := (select value from public.app_setting where key = 'site_url');
begin
  if v_url is not null and to_regproc('net.http_post') is not null then
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 5000)'
      using v_url || '/api/notify',
            jsonb_build_object('guest_mail', new.id),
            jsonb_build_object('Content-Type', 'application/json',
                               'x-dispatch-secret', public.vault_secret('notify_dispatch_secret'));
  end if;
  return new;
exception when others then
  return new;
end;
$$;
revoke execute on function public.request_guest_mail() from public, anon, authenticated;
create trigger guest_mail_deliver after insert on public.guest_mail
  for each row execute function public.request_guest_mail();

create function public.dispatch_guest_mail(p_secret text, p_mail uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  m public.guest_mail;
begin
  perform public.check_dispatch_secret(p_secret);
  select * into m from public.guest_mail where id = p_mail and sent_at is null and not failed;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'id', m.id, 'to', m.to_email, 'subject', m.subject, 'body', m.body,
    'smtp', case when (select value from public.app_setting where key = 'smtp_host') is not null then jsonb_build_object(
      'host', (select value from public.app_setting where key = 'smtp_host'),
      'port', (select value from public.app_setting where key = 'smtp_port')::integer,
      'user', (select value from public.app_setting where key = 'smtp_user'),
      'from', (select value from public.app_setting where key = 'smtp_from'),
      'password', public.vault_secret('smtp_password')) end);
end;
$$;
create function public.pending_guest_mails(p_secret text) returns setof uuid
language plpgsql security definer set search_path = public as $$
begin
  perform public.check_dispatch_secret(p_secret);
  return query select id from public.guest_mail
    where sent_at is null and not failed and created_at > now() - interval '1 day' and created_at < now() - interval '2 minutes'
    order by created_at limit 25;
end;
$$;
create function public.mark_guest_mail(p_secret text, p_mail uuid, p_ok boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.check_dispatch_secret(p_secret);
  update public.guest_mail set sent_at = case when p_ok then now() end, failed = not p_ok where id = p_mail;
end;
$$;
revoke execute on function public.dispatch_guest_mail(text, uuid) from public;
revoke execute on function public.pending_guest_mails(text) from public;
revoke execute on function public.mark_guest_mail(text, uuid, boolean) from public;
grant execute on function public.dispatch_guest_mail(text, uuid) to anon, authenticated;
grant execute on function public.pending_guest_mails(text) to anon, authenticated;
grant execute on function public.mark_guest_mail(text, uuid, boolean) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Calls and reminders
-- ---------------------------------------------------------------------------
create or replace function public.default_email(p_kind text) returns boolean
language sql immutable as $$
  select p_kind in ('consent_requested', 'consent_expiring', 'join_request', 'join_approved',
                    'erasure_requested', 'selected', 'training_cancelled', 'training_planned', 'app_error',
                    'club_manager_request', 'club_manager_approved', 'club_manager_rejected', 'monthly_report',
                    'volunteer_call', 'volunteer_reminder')
$$;

-- Send the call for helpers: a notification to every member with a login, and an e-mail
-- with the personal link to the chosen guests. Returns how many people were reached.
create function public.volunteer_send_call(p_event uuid, p_kind text, p_guests uuid[], p_members boolean, p_message text)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  e public.volunteer_event;
  v_club text;
  v_site text := rtrim(coalesce((select value from public.app_setting where key = 'site_url'), ''), '/');
  v_count integer := 0;
  v_n integer;
begin
  select * into e from public.volunteer_event where id = p_event;
  if not found or not public.can_manage_volunteer_event(p_event) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_kind not in ('call', 'reminder', 'thanks') then
    raise exception 'bad kind' using errcode = '22023';
  end if;
  select name into v_club from public.club where id = e.club_id;
  if p_members then
    insert into public.notification (user_id, kind, payload)
    select u, 'volunteer_call',
           jsonb_build_object('event_id', e.id, 'event', e.title, 'club', v_club, 'date', e.starts_on,
                              'call', p_kind, 'message', left(coalesce(p_message, ''), 300))
    from public.club_member_users(e.club_id) u
    where u is not null
      and (p_kind = 'call' or exists (select 1 from public.volunteer_signup su where su.event_id = e.id and su.user_id = u)
           or (p_kind = 'reminder' and not exists (select 1 from public.volunteer_signup su where su.event_id = e.id and su.user_id = u)));
    get diagnostics v_n = row_count;
    v_count := v_count + v_n;
  end if;
  insert into public.guest_mail (club_id, to_email, subject, body)
  select e.club_id, g.email,
         v_club || ': ' || e.title,
         'Dag ' || g.name || E',\n\n'
           || case p_kind
                when 'thanks' then 'Bedankt om te helpen bij ' || e.title || '!'
                when 'reminder' then 'Herinnering: we zoeken nog helpers voor ' || e.title || ' (' || to_char(e.starts_on, 'DD/MM/YYYY') || ').'
                else 'We zoeken helpers voor ' || e.title || ' (' || to_char(e.starts_on, 'DD/MM/YYYY') || ').' end
           || case when coalesce(trim(p_message), '') <> '' then E'\n\n' || trim(p_message) else '' end
           || case when p_kind <> 'thanks' then E'\n\nKies hier je shift (zonder in te loggen):\n' || v_site || '/v/' || g.token else '' end
           || E'\n\n--\n' || v_club
  from public.volunteer_guest g
  where g.id = any (coalesce(p_guests, '{}')) and g.club_id = e.club_id and coalesce(g.email, '') <> '';
  get diagnostics v_n = row_count;
  return v_count + v_n;
end;
$$;
revoke execute on function public.volunteer_send_call(uuid, text, uuid[], boolean, text) from public, anon;
grant execute on function public.volunteer_send_call(uuid, text, uuid[], boolean, text) to authenticated;

-- Every evening: remind tomorrow's volunteers (members by notification, guests by e-mail).
create function public.queue_volunteer_reminders() returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_site text := rtrim(coalesce((select value from public.app_setting where key = 'site_url'), ''), '/');
  v_n integer;
  v_m integer;
begin
  insert into public.notification (user_id, kind, payload)
  select su.user_id, 'volunteer_reminder',
         jsonb_build_object('event_id', e.id, 'event', e.title, 'date', s.day,
                            'time', to_char(s.starts_at, 'HH24:MI') || '-' || to_char(s.ends_at, 'HH24:MI'), 'note', t.name)
  from public.volunteer_signup su
  join public.volunteer_slot s on s.id = su.slot_id
  join public.volunteer_task t on t.id = su.task_id
  join public.volunteer_event e on e.id = su.event_id
  where su.user_id is not null and s.day = current_date + 1;
  get diagnostics v_n = row_count;
  insert into public.guest_mail (club_id, to_email, subject, body)
  select e.club_id, g.email, c.name || ': ' || e.title || ' morgen',
         'Dag ' || g.name || E',\n\nMorgen help je bij ' || e.title || ': ' || t.name || ', '
           || to_char(s.starts_at, 'HH24:MI') || '-' || to_char(s.ends_at, 'HH24:MI') || E'.\nBedankt!\n\n'
           || 'Je shifts: ' || v_site || '/v/' || g.token || E'\n\n--\n' || c.name
  from public.volunteer_signup su
  join public.volunteer_guest g on g.id = su.guest_id
  join public.volunteer_slot s on s.id = su.slot_id
  join public.volunteer_task t on t.id = su.task_id
  join public.volunteer_event e on e.id = su.event_id
  join public.club c on c.id = e.club_id
  where coalesce(g.email, '') <> '' and s.day = current_date + 1;
  get diagnostics v_m = row_count;
  return v_n + v_m;
end;
$$;
revoke execute on function public.queue_volunteer_reminders() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      create extension if not exists pg_cron;
      perform cron.schedule('volunteer-reminders', '0 17 * * *', 'select public.queue_volunteer_reminders()');
    exception when others then
      raise notice 'pg_cron not available (%): no volunteer reminders', sqlerrm;
    end;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Meal orders (eat days): menu, shifts, orders paid by transfer
-- ---------------------------------------------------------------------------
create table public.event_menu_item (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.volunteer_event (id) on delete cascade,
  name text not null,
  price_cents integer not null check (price_cents >= 0),
  sort integer not null default 0,
  active boolean not null default true
);
create index on public.event_menu_item (event_id);

create table public.event_order_shift (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.volunteer_event (id) on delete cascade,
  label text not null,                 -- e.g. "Middag 11u30-14u30" or "Afhalen"
  sort integer not null default 0
);
create index on public.event_order_shift (event_id);

create sequence public.payment_reference_seq start 1000;

-- Belgian structured message (+++123/4567/89012+++): 10 digits + check digits (mod 97).
create function public.structured_message(p_base bigint) returns text
language sql immutable as $$
  with b as (select lpad((p_base % 10000000000)::text, 10, '0') as d),
       c as (select d, case when (d::bigint % 97) = 0 then 97 else d::bigint % 97 end as chk from b)
  select '+++' || substr(d, 1, 3) || '/' || substr(d, 4, 4) || '/' || substr(d, 8, 3) || lpad(chk::text, 2, '0') || '+++' from c
$$;

create table public.event_order (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.volunteer_event (id) on delete cascade,
  shift_id uuid references public.event_order_shift (id) on delete set null,
  name text not null,
  email text,
  phone text,
  note text,
  user_id uuid references public.profile (id) on delete set null,
  total_cents integer not null default 0,
  reference text not null unique default public.structured_message(nextval('public.payment_reference_seq')),
  paid_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.event_order (event_id);

create table public.event_order_line (
  order_id uuid not null references public.event_order (id) on delete cascade,
  item_id uuid not null references public.event_menu_item (id) on delete restrict,
  quantity integer not null check (quantity > 0),
  price_cents integer not null,
  primary key (order_id, item_id)
);

create function public.can_manage_event_orders(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_manage_volunteer_event(p_event)
    or exists (select 1 from public.volunteer_event e where e.id = p_event and public.can_manage_club_money(e.club_id))
$$;
revoke execute on function public.can_manage_event_orders(uuid) from public, anon;
grant execute on function public.can_manage_event_orders(uuid) to authenticated;

alter table public.event_menu_item enable row level security;
alter table public.event_order_shift enable row level security;
alter table public.event_order enable row level security;
alter table public.event_order_line enable row level security;
create policy event_menu_item_read on public.event_menu_item for select to authenticated
  using (public.can_see_volunteer_event(event_id) or public.can_manage_event_orders(event_id));
create policy event_menu_item_write on public.event_menu_item for all to authenticated
  using (public.can_manage_volunteer_event(event_id)) with check (public.can_manage_volunteer_event(event_id));
create policy event_order_shift_read on public.event_order_shift for select to authenticated
  using (public.can_see_volunteer_event(event_id) or public.can_manage_event_orders(event_id));
create policy event_order_shift_write on public.event_order_shift for all to authenticated
  using (public.can_manage_volunteer_event(event_id)) with check (public.can_manage_volunteer_event(event_id));
create policy event_order_read on public.event_order for select to authenticated
  using (user_id = auth.uid() or public.can_manage_event_orders(event_id));
create policy event_order_update on public.event_order for update to authenticated
  using (public.can_manage_event_orders(event_id)) with check (public.can_manage_event_orders(event_id));
create policy event_order_line_read on public.event_order_line for select to authenticated
  using (exists (select 1 from public.event_order o where o.id = order_id
                 and (o.user_id = auth.uid() or public.can_manage_event_orders(o.event_id))));
grant select, insert, update, delete on public.event_menu_item, public.event_order_shift to authenticated;
grant select, update on public.event_order to authenticated;
grant select on public.event_order_line to authenticated;

-- The public order form (no login needed): event, menu, shifts and the club's account.
create function public.order_form(p_token uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'event_id', e.id, 'title', e.title, 'details', e.details, 'info', e.order_info,
    'starts_on', e.starts_on, 'ends_on', e.ends_on, 'open', e.orders_open and e.ends_on >= current_date,
    'club', c.name, 'iban', f.iban, 'account_name', coalesce(f.account_name, c.name),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'price_cents', i.price_cents) order by i.sort, i.name)
                       from public.event_menu_item i where i.event_id = e.id and i.active), '[]'),
    'shifts', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'label', s.label) order by s.sort, s.label)
                        from public.event_order_shift s where s.event_id = e.id), '[]'))
  from public.volunteer_event e
  join public.club c on c.id = e.club_id
  left join public.club_finance f on f.club_id = e.club_id
  where e.order_token = p_token and not e.is_template
$$;

-- Place an order. p_lines = [{"item": uuid, "quantity": n}]. Returns the reference and total.
create function public.place_order(p_token uuid, p_name text, p_email text, p_phone text, p_shift uuid,
                                   p_lines jsonb, p_note text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  e public.volunteer_event;
  v_order public.event_order;
  v_total integer;
  v_iban text;
  v_club text;
  v_site text := rtrim(coalesce((select value from public.app_setting where key = 'site_url'), ''), '/');
begin
  select * into e from public.volunteer_event where order_token = p_token and not is_template;
  if not found or not e.orders_open or e.ends_on < current_date then
    raise exception 'closed' using errcode = '42501';
  end if;
  if coalesce(trim(p_name), '') = '' then
    raise exception 'name' using errcode = '22023';
  end if;
  if p_shift is not null and not exists (select 1 from public.event_order_shift where id = p_shift and event_id = e.id) then
    raise exception 'shift' using errcode = '22023';
  end if;
  if exists (select 1 from public.event_order_shift where event_id = e.id) and p_shift is null then
    raise exception 'shift' using errcode = '22023';
  end if;
  insert into public.event_order (event_id, shift_id, name, email, phone, note, user_id)
  values (e.id, p_shift, left(trim(p_name), 120), nullif(left(trim(coalesce(p_email, '')), 200), ''),
          nullif(left(trim(coalesce(p_phone, '')), 40), ''), nullif(left(trim(coalesce(p_note, '')), 500), ''), auth.uid())
  returning * into v_order;
  insert into public.event_order_line (order_id, item_id, quantity, price_cents)
  select v_order.id, i.id, sum((l ->> 'quantity')::integer), i.price_cents
  from jsonb_array_elements(coalesce(p_lines, '[]')) l
  join public.event_menu_item i on i.id = (l ->> 'item')::uuid and i.event_id = e.id and i.active
  where (l ->> 'quantity')::integer between 1 and 99
  group by i.id, i.price_cents;
  select coalesce(sum(quantity * price_cents), 0) into v_total from public.event_order_line where order_id = v_order.id;
  if v_total = 0 and not exists (select 1 from public.event_order_line where order_id = v_order.id) then
    raise exception 'empty' using errcode = '22023';
  end if;
  update public.event_order set total_cents = v_total where id = v_order.id;
  select f.iban, c.name into v_iban, v_club from public.club c left join public.club_finance f on f.club_id = c.id where c.id = e.club_id;
  if v_order.email is not null then
    insert into public.guest_mail (club_id, to_email, subject, body)
    values (e.club_id, v_order.email, v_club || ': bestelling ' || e.title,
            'Dag ' || v_order.name || E',\n\nBedankt voor je bestelling voor ' || e.title || E'.\n'
            || (select string_agg(l.quantity || ' x ' || i.name, E'\n' order by i.sort) from public.event_order_line l
                join public.event_menu_item i on i.id = l.item_id where l.order_id = v_order.id)
            || E'\n\nTotaal: EUR ' || to_char(v_total / 100.0, 'FM999990.00')
            || case when v_total > 0 and v_iban is not null
                    then E'\nBetaal met een overschrijving naar ' || v_iban || ' met de mededeling ' || v_order.reference || '.'
                    else '' end
            || E'\n\n--\n' || v_club);
  end if;
  return jsonb_build_object('reference', v_order.reference, 'total_cents', v_total, 'iban', v_iban, 'club', v_club);
end;
$$;
revoke execute on function public.order_form(uuid) from public;
revoke execute on function public.place_order(uuid, text, text, text, uuid, jsonb, text) from public;
grant execute on function public.order_form(uuid) to anon, authenticated;
grant execute on function public.place_order(uuid, text, text, text, uuid, jsonb, text) to anon, authenticated;

-- Orders of an event with their lines (managers and treasurer), and totals per item and shift.
create function public.event_orders(p_event uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_manage_event_orders(p_event) then
    return null;
  end if;
  return jsonb_build_object(
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
        'id', o.id, 'name', o.name, 'email', o.email, 'phone', o.phone, 'note', o.note,
        'shift', s.label, 'total_cents', o.total_cents, 'reference', o.reference,
        'paid', o.paid_at is not null, 'cancelled', o.cancelled_at is not null, 'created_at', o.created_at,
        'lines', (select jsonb_agg(jsonb_build_object('item', i.name, 'quantity', l.quantity) order by i.sort)
                  from public.event_order_line l join public.event_menu_item i on i.id = l.item_id where l.order_id = o.id))
        order by o.created_at)
      from public.event_order o left join public.event_order_shift s on s.id = o.shift_id
      where o.event_id = p_event), '[]'),
    'totals', coalesce((select jsonb_agg(jsonb_build_object('shift', x.shift, 'item', x.item, 'quantity', x.q) order by x.shift, x.item)
      from (select coalesce(s.label, '-') shift, i.name item, sum(l.quantity) q
            from public.event_order o
            join public.event_order_line l on l.order_id = o.id
            join public.event_menu_item i on i.id = l.item_id
            left join public.event_order_shift s on s.id = o.shift_id
            where o.event_id = p_event and o.cancelled_at is null
            group by 1, 2) x), '[]'));
end;
$$;
revoke execute on function public.event_orders(uuid) from public, anon;
grant execute on function public.event_orders(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. TTC Sint-Truiden only: its own volunteer interests and two event templates,
--    taken from the club's own documents (draaiboeken DB-01/DB-02 and its club app).
--    Other clubs start empty. Skipped when the club is not in the database.
-- ---------------------------------------------------------------------------
do $$
declare
  v_club uuid;
  v_ev uuid;
begin
  select id into v_club from public.club
  where name ilike '%sint-truiden%' or name ilike '%st.-truiden%' or name ilike '%st-truiden%' or name ilike '%st truiden%'
  order by (name ilike '%ttc%' or name ilike '%tafeltennis%') desc, (tabt_code is not null) desc, length(name)
  limit 1;
  if v_club is null then
    raise notice 'TTC Sint-Truiden not found: no club templates';
    return;
  end if;
  raise notice 'club templates for %', (select name from public.club where id = v_club);

  insert into public.volunteer_interest (club_id, name, sort) values
    (v_club, 'Bar & kantine', 1), (v_club, 'Spaghettidag', 2), (v_club, 'Kersttornooi / B-tornooi', 3),
    (v_club, 'Après-ski', 4), (v_club, 'Jeugdwerking & vervoer', 5), (v_club, 'Logistiek & opbouw', 6),
    (v_club, 'Bestuur & communicatie', 7)
  on conflict do nothing;

  -- Spaghettidag: second Sunday of November, lunch 11:30-14:30 and dinner 17:00-20:30.
  insert into public.volunteer_event (club_id, title, starts_on, ends_on, is_template, order_info)
  values (v_club, 'Spaghettidag (sjabloon)', '2027-11-14', '2027-11-14', true, 'Ter plaatse eten of afhalen.')
  returning id into v_ev;
  insert into public.volunteer_task (event_id, name, sort) values
    (v_ev, 'Zaal klaarzetten', 1), (v_ev, 'Keuken', 2), (v_ev, 'Bediening', 3), (v_ev, 'Kassa & onthaal', 4),
    (v_ev, 'Toog', 5), (v_ev, 'Afwas', 6), (v_ev, 'Opruimen', 7);
  insert into public.volunteer_slot (event_id, day, starts_at, ends_at) values
    (v_ev, '2027-11-13', '10:00', '13:00'), (v_ev, '2027-11-14', '10:00', '14:30'),
    (v_ev, '2027-11-14', '14:30', '17:00'), (v_ev, '2027-11-14', '17:00', '21:00');
  insert into public.volunteer_need (event_id, slot_id, task_id, needed)
  select v_ev, s.id, t.id, x.n
  from (values ('2027-11-13'::date, '10:00'::time, 'Zaal klaarzetten', 6),
               ('2027-11-14', '10:00', 'Keuken', 4), ('2027-11-14', '10:00', 'Bediening', 4),
               ('2027-11-14', '10:00', 'Kassa & onthaal', 2), ('2027-11-14', '10:00', 'Toog', 2),
               ('2027-11-14', '14:30', 'Afwas', 4), ('2027-11-14', '14:30', 'Toog', 1),
               ('2027-11-14', '17:00', 'Keuken', 4), ('2027-11-14', '17:00', 'Bediening', 4),
               ('2027-11-14', '17:00', 'Kassa & onthaal', 2), ('2027-11-14', '17:00', 'Toog', 2),
               ('2027-11-14', '17:00', 'Opruimen', 6)) x(day, at, task, n)
  join public.volunteer_slot s on s.event_id = v_ev and s.day = x.day and s.starts_at = x.at
  join public.volunteer_task t on t.event_id = v_ev and t.name = x.task;
  insert into public.volunteer_todo (event_id, title, days_before, owner, sort) values
    (v_ev, 'Zaal reserveren, evenementenaanvraag stad en Unisono-aangifte', 84, 'Secretaris', 1),
    (v_ev, 'Menu en prijzen bepalen, budget opmaken, offertes leveranciers', 70, 'Eetdagcomité & penningmeester', 2),
    (v_ev, 'Eetkaarten, flyers en plaatsmatjes met sponsors laten drukken', 56, 'Communicatie', 3),
    (v_ev, 'Bestellingen openzetten en voorverkoop starten', 42, 'Bestuur', 4),
    (v_ev, 'Vrijwilligersrooster invullen en oproep versturen', 21, 'Vrijwilligerscoördinator', 5),
    (v_ev, 'Definitieve aantallen doorgeven, drank, wisselgeld en allergenenlijst', 7, 'Keuken & bar', 6),
    (v_ev, 'Zaal opbouwen, frigo''s vullen, kassa en betaalbord testen', 1, 'Opbouwploeg', 7),
    (v_ev, 'Afrekening en evaluatie bespreken op het bestuur', -14, 'Penningmeester', 8);
  insert into public.event_order_shift (event_id, label, sort) values
    (v_ev, 'Middag 11u30-14u30', 1), (v_ev, 'Avond 17u00-20u30', 2), (v_ev, 'Afhalen', 3);
  insert into public.event_menu_item (event_id, name, price_cents, sort) values
    (v_ev, 'Spaghetti volwassene', 1400, 1), (v_ev, 'Spaghetti kind', 900, 2), (v_ev, 'Dessert', 400, 3);

  -- Tournament weekend before Christmas (as the B-tornooi 2026 in the club app).
  insert into public.volunteer_event (club_id, title, starts_on, ends_on, is_template)
  values (v_club, 'Kersttornooi / B-tornooi (sjabloon)', '2027-12-18', '2027-12-19', true)
  returning id into v_ev;
  insert into public.volunteer_task (event_id, name, sort) values
    (v_ev, 'Opzetten tafels', 1), (v_ev, 'Klaarzetten toog', 2), (v_ev, 'Toog zaterdag', 3),
    (v_ev, 'Toog zondag', 4), (v_ev, 'Wedstrijdtafel', 5), (v_ev, 'Opruimen zaal', 6), (v_ev, 'Opruimen toog', 7);
  insert into public.volunteer_slot (event_id, day, starts_at, ends_at) values
    (v_ev, '2027-12-17', '20:00', '22:00'),
    (v_ev, '2027-12-18', '09:00', '12:30'), (v_ev, '2027-12-18', '11:30', '14:30'), (v_ev, '2027-12-18', '13:30', '16:30'),
    (v_ev, '2027-12-19', '09:00', '12:30'), (v_ev, '2027-12-19', '11:30', '14:30'), (v_ev, '2027-12-19', '13:30', '16:30'),
    (v_ev, '2027-12-19', '17:00', '21:00');
  insert into public.volunteer_need (event_id, slot_id, task_id, needed)
  select v_ev, s.id, t.id, x.n
  from (values ('2027-12-17'::date, '20:00'::time, 'Opzetten tafels', 8), ('2027-12-17', '20:00', 'Klaarzetten toog', 2),
               ('2027-12-18', '09:00', 'Toog zaterdag', 3), ('2027-12-18', '11:30', 'Toog zaterdag', 3),
               ('2027-12-18', '13:30', 'Toog zaterdag', 3),
               ('2027-12-19', '09:00', 'Toog zondag', 3), ('2027-12-19', '11:30', 'Toog zondag', 3),
               ('2027-12-19', '13:30', 'Toog zondag', 3),
               ('2027-12-19', '17:00', 'Opruimen zaal', 8), ('2027-12-19', '17:00', 'Opruimen toog', 3)) x(day, at, task, n)
  join public.volunteer_slot s on s.event_id = v_ev and s.day = x.day and s.starts_at = x.at
  join public.volunteer_task t on t.event_id = v_ev and t.name = x.task;
  insert into public.volunteer_todo (event_id, title, days_before, owner, sort) values
    (v_ev, 'Tornooiaanvraag en homologatie indienen; sporthal en kantine reserveren', 84, 'Secretaris / sportief', 1),
    (v_ev, 'Reglement, reeksen, prijzenpot en inschrijvingslink publiceren', 70, 'Tornooileider', 2),
    (v_ev, 'Uitnodigingen naar clubs en netwerkdrink sponsors voorbereiden', 56, 'Sponsorcel & secretaris', 3),
    (v_ev, 'Vrijwilligersrooster invullen en oproep versturen', 28, 'Vrijwilligerscoördinator', 4),
    (v_ev, 'Wedstrijdballen, bekers, dranken en versnaperingen bestellen', 14, 'Materiaal & kantine', 5),
    (v_ev, 'Inschrijvingen afsluiten, poules en tijdschema maken', 3, 'Tornooileider', 6),
    (v_ev, 'Evaluatie en afrekening bespreken op het bestuur', -14, 'Bestuur', 7);
end $$;
