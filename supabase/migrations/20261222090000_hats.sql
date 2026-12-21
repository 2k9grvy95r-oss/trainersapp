-- "Petten" (hats) with tasks, Nico 2026-12-21 (proposal B).
--
-- Someone no longer picks one of 13 separate profiles, but one of at most six hats: player,
-- parent, trainer, club, board (province, wing, federation) and admin. The roles and club
-- functions a person has are the tasks inside a hat: with the club hat on, a treasurer who
-- also leads tournaments sees both. Nobody gains or loses a right: role_assignment,
-- club_function and org_function stay the source, a hat only says which of them count now.
--
-- The app sends "x-hats: 1" next to "x-profile". Without it the old profile list still
-- works, so the version of the app that is live while this runs is not disturbed.

-- ---------------------------------------------------------------------------
-- 1. Which hat a task belongs to
-- ---------------------------------------------------------------------------
create function public.hat_role(p_role text) returns text
language sql immutable as $$
  select case
    when p_role in ('trainer', 'head_trainer', 'coach', 'provincial_trainer') then 'hat_trainer'
    when p_role in ('club_manager', 'tournament_leader') then 'hat_club'
    when p_role in ('provincial_manager', 'technical_director', 'national_technical_director') then 'hat_board'
    else p_role   -- player, parent, sparring, admin
  end
$$;

-- An old key ("trainer:<club>:") as the key of its hat ("hat_trainer:<club>:").
create function public.hat_key(p_key text) returns text
language sql immutable as $$
  select public.hat_role(split_part(p_key, ':', 1)) || substr(p_key, length(split_part(p_key, ':', 1)) + 1)
$$;

create function public.my_hats()
returns table (role text, scope_type text, scope_id uuid, scope_name text, player_id uuid, tasks text[])
language sql stable security definer set search_path = public as $$
  with held as (
    select public.hat_role(c.role) as role, c.scope_type, c.scope_id, c.scope_name, c.player_id, c.role as task
    from public.my_contexts() c
    union
    select 'hat_club', 'club', f.club_id, c.name, null::uuid, f.function
    from public.club_function f join public.club c on c.id = f.club_id
    where f.user_id = auth.uid() and public.in_range(f.valid_from, f.valid_to)
    union
    select 'hat_board', f.org_type, f.org_id, public.org_name(f.org_type, f.org_id), null::uuid, f.function
    from public.org_function f
    where f.user_id = auth.uid() and public.in_range(f.valid_from, f.valid_to)
  )
  select h.role, h.scope_type, h.scope_id, h.scope_name, h.player_id, array_agg(distinct h.task order by h.task)
  from held h
  group by 1, 2, 3, 4, 5
  order by array_position(array['admin', 'hat_trainer', 'hat_club', 'hat_board', 'player', 'sparring', 'parent'], h.role), 4, 5
$$;

-- ---------------------------------------------------------------------------
-- 2. The chosen hat
-- ---------------------------------------------------------------------------
create or replace function public.active_profile() returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_headers json;
  v_header text;
  v_hats boolean;
  v_who text;   -- user, with + when hats are used
  v_cache text;
  v_key text;
begin
  if v_uid is null then
    return null;
  end if;
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_headers := null;
  end;
  v_header := v_headers ->> 'x-profile';
  if v_header is null or v_header = '' then
    return null;
  end if;
  v_hats := coalesce(v_headers ->> 'x-hats', '') = '1';
  v_who := v_uid || case when v_hats then '+' else '' end;
  v_cache := current_setting('app.active_profile', true);
  if v_cache is not null and v_cache like v_header || '|' || v_who || '|%' then
    return split_part(v_cache, '|', 3);
  end if;

  if v_hats then
    select x.k into v_key from (
      select c.role || ':' || coalesce(c.scope_id::text, '') || ':' || coalesce(c.player_id::text, '') as k,
             row_number() over () as n
      from public.my_hats() c
    ) x
    order by (x.k = public.hat_key(v_header)) desc,
             coalesce(x.k = public.hat_key((select last_context #>> '{}' from public.profile where id = v_uid)), false) desc,
             x.n
    limit 1;
  else
    select x.k into v_key from (
      select c.role || ':' || coalesce(c.scope_id::text, '') || ':' || coalesce(c.player_id::text, '') as k,
             row_number() over () as n
      from public.my_contexts() c
    ) x
    order by (x.k = v_header) desc,
             coalesce(x.k = (select last_context #>> '{}' from public.profile where id = v_uid), false) desc,
             x.n
    limit 1;
  end if;

  v_key := coalesce(v_key, 'none::');
  perform set_config('app.active_profile', v_header || '|' || v_who || '|' || v_key, true);
  return v_key;
end;
$$;

-- A role counts when it is the chosen profile, or a task of the chosen hat at the same place.
create or replace function public.ra_ok(p_role public.app_role, p_club uuid, p_province uuid, p_wing uuid, p_federation uuid)
returns boolean
language sql stable as $$
  select public.ctx_free()
    or (public.ctx_role() in (p_role::text, public.hat_role(p_role::text))
        and public.ctx_scope() = coalesce(p_club, p_province, p_wing, p_federation))
$$;

-- How far an area reaches. A hat with several tasks reaches as far as its widest task.
create or replace function public.vis(p_area text) returns text
language sql stable security definer set search_path = public as $$
  select case
    when public.ctx_free() or public.ctx_role() = 'admin' then 'scope'
    when public.ctx_role() like 'hat\_%' then coalesce((
      select case when bool_or(coalesce(v.level, 'scope') = 'scope') then 'scope'
                  when bool_or(v.level = 'own') then 'own' else 'none' end
      from public.role_assignment ra
      left join public.profile_visibility v on v.role = ra.role::text and v.area = p_area
      where ra.user_id = auth.uid() and public.in_range(ra.valid_from, ra.valid_to)
        and public.ra_ok(ra.role, ra.club_id, ra.province_id, ra.wing_id, ra.federation_id)
      having count(*) > 0), 'none')
    else coalesce((select level from public.profile_visibility
                   where role = public.ctx_role() and area = p_area), 'scope')
  end
$$;

-- With the club hat on, the club of a function counts too, also without any other role there.
create or replace function public.my_club_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select club_id from public.role_assignment
  where user_id = (select auth.uid()) and club_id is not null and public.in_range(valid_from, valid_to)
    and public.ra_ok(role, club_id, province_id, wing_id, federation_id)
  union select club_id from public.player
  where user_id = (select auth.uid()) and active and public.self_ok(id)
  union select p.club_id from public.parent_child pc join public.player p on p.id = pc.player_id
  where pc.parent_id = (select auth.uid()) and public.family_ok(p.id)
  union select club_id from public.club_function
  where user_id = (select auth.uid()) and public.in_range(valid_from, valid_to)
    and (public.ctx_role() = 'none' or (public.ctx_role() = 'hat_club' and public.ctx_scope() = club_id))
$$;

-- ---------------------------------------------------------------------------
-- 3. "Mensen en taken": who does what in a club, province, wing or federation
-- ---------------------------------------------------------------------------
-- Functions for people who never logged in wait here, like roles do in public.invitation.
create table public.function_invitation (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  scope_type text not null check (scope_type in ('club', 'wing', 'federation')),
  scope_id uuid not null,
  function text not null,
  invited_by uuid references public.profile (id) on delete set null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz
);
create unique index function_invitation_open_unique on public.function_invitation
  (lower(email), scope_type, scope_id, function) where accepted_at is null;
-- Only through the functions below.
alter table public.function_invitation enable row level security;
revoke all on public.function_invitation from anon, authenticated;

create or replace function public.claim_invitations() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email is null then
    return new;
  end if;
  insert into public.role_assignment (user_id, role, federation_id, wing_id, province_id, club_id)
  select new.id, i.role, i.federation_id, i.wing_id, i.province_id, i.club_id
  from public.invitation i
  where lower(i.email) = lower(new.email) and i.accepted_at is null
  on conflict do nothing;
  update public.invitation set accepted_at = now()
  where lower(email) = lower(new.email) and accepted_at is null;

  insert into public.club_function (club_id, user_id, function)
  select i.scope_id, new.id, i.function from public.function_invitation i
  where lower(i.email) = lower(new.email) and i.accepted_at is null and i.scope_type = 'club'
    and exists (select 1 from public.club c where c.id = i.scope_id)
  on conflict (club_id, user_id, function) do update set valid_to = null;
  insert into public.org_function (org_type, org_id, user_id, function)
  select i.scope_type, i.scope_id, new.id, i.function from public.function_invitation i
  where lower(i.email) = lower(new.email) and i.accepted_at is null and i.scope_type <> 'club'
  on conflict (org_type, org_id, user_id, function) do update set valid_to = null;
  update public.function_invitation set accepted_at = now()
  where lower(email) = lower(new.email) and accepted_at is null;
  return new;
end;
$$;

-- Every task at a place, and whether I may give or take it.
create function public.place_tasks(p_type text, p_id uuid)
returns table (task text, is_role boolean, can_edit boolean)
language sql stable security definer set search_path = public as $$
  select r, true, public.can_assign_role(r::public.app_role,
           case when p_type = 'federation' then p_id end, case when p_type = 'wing' then p_id end,
           case when p_type = 'province' then p_id end, case when p_type = 'club' then p_id end)
  from unnest(case p_type
    when 'club' then array['trainer', 'head_trainer', 'coach', 'sparring', 'club_manager', 'tournament_leader']
    when 'province' then array['provincial_trainer', 'provincial_manager']
    when 'wing' then array['technical_director']
    when 'federation' then array['national_technical_director'] end) r
  union all
  select f, false, case when p_type = 'club' then public.can_manage_club_functions(p_id) else public.org_can_admin(p_type, p_id) end
  from unnest(case p_type
    when 'club' then array['chair', 'secretary', 'treasurer', 'board_member', 'volunteer_coordinator', 'event_manager',
                           'interclub_manager', 'captain', 'materials', 'integrity_officer']
    when 'wing' then array['chair', 'secretary', 'treasurer', 'board_member']
    when 'federation' then array['chair', 'secretary', 'treasurer', 'board_member'] end) f
$$;

-- One row per person with all tasks here. People who never logged in have no user_id yet.
create function public.place_people(p_type text, p_id uuid)
returns table (user_id uuid, name text, email text, tasks text[], waiting boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.place_tasks(p_type, p_id) t where t.can_edit) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
  with held as (
    select ra.user_id as uid, ra.role::text as task from public.role_assignment ra
    where coalesce(ra.club_id, ra.province_id, ra.wing_id, ra.federation_id) = p_id and public.in_range(ra.valid_from, ra.valid_to)
    union
    select f.user_id, f.function from public.club_function f
    where p_type = 'club' and f.club_id = p_id and public.in_range(f.valid_from, f.valid_to)
    union
    select f.user_id, f.function from public.org_function f
    where f.org_type = p_type and f.org_id = p_id and public.in_range(f.valid_from, f.valid_to)
  ), waiting as (
    select lower(i.email) as mail, i.role::text as task from public.invitation i
    where coalesce(i.club_id, i.province_id, i.wing_id, i.federation_id) = p_id and i.accepted_at is null
    union
    select lower(i.email), i.function from public.function_invitation i
    where i.scope_type = p_type and i.scope_id = p_id and i.accepted_at is null
  )
  select p.id, coalesce(nullif(p.full_name, ''), p.email), p.email, array_agg(h.task), false
  from held h join public.profile p on p.id = h.uid
  group by p.id, p.full_name, p.email
  union all
  select null::uuid, w.mail, w.mail, array_agg(w.task), true
  from waiting w group by w.mail
  order by 5, 2;
end;
$$;

-- Give someone exactly these tasks here. Tasks the caller may not edit stay as they are.
-- Returns 'saved', or 'invited' when the person still has to log in for the first time.
create function public.set_place_tasks(p_type text, p_id uuid, p_user uuid, p_email text, p_tasks text[])
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := p_user;
  v_email text := lower(trim(p_email));
  v_tasks text[] := coalesce(p_tasks, '{}');
  v_club uuid := case when p_type = 'club' then p_id end;
  v_province uuid := case when p_type = 'province' then p_id end;
  v_wing uuid := case when p_type = 'wing' then p_id end;
  v_federation uuid := case when p_type = 'federation' then p_id end;
  x record;
begin
  if not exists (select 1 from public.place_tasks(p_type, p_id) t where t.can_edit) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_user is not null then
    -- Only people this screen can list: with a task here, or a player of this club.
    if not exists (select 1 from public.place_people(p_type, p_id) pp where pp.user_id = v_user)
       and not exists (select 1 from public.player pl where pl.user_id = v_user and pl.club_id = v_club) then
      raise exception 'unknown user' using errcode = 'P0002';
    end if;
  else
    if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+$' then
      raise exception 'invalid_email' using errcode = '22023';
    end if;
    select id into v_user from public.profile where lower(email) = v_email;
  end if;

  -- Nobody locks themselves out of this screen by accident.
  if v_user = auth.uid() and not public.is_admin() and exists (
    select 1 from public.role_assignment ra
    where ra.user_id = v_user and ra.role = 'club_manager' and ra.club_id = v_club
      and public.in_range(ra.valid_from, ra.valid_to)) and not ('club_manager' = any (v_tasks)) then
    raise exception 'own task' using errcode = 'P0003';
  end if;

  for x in select t.task, t.is_role, t.task = any (v_tasks) as wanted
           from public.place_tasks(p_type, p_id) t where t.can_edit loop
    if v_user is null then
      if x.is_role and x.wanted then
        insert into public.invitation (email, role, federation_id, wing_id, province_id, club_id, invited_by)
        values (v_email, x.task::public.app_role, v_federation, v_wing, v_province, v_club, auth.uid()) on conflict do nothing;
      elsif x.is_role then
        delete from public.invitation i where lower(i.email) = v_email and i.role::text = x.task and i.accepted_at is null
          and coalesce(i.club_id, i.province_id, i.wing_id, i.federation_id) = p_id;
      elsif x.wanted then
        insert into public.function_invitation (email, scope_type, scope_id, function, invited_by)
        values (v_email, p_type, p_id, x.task, auth.uid()) on conflict do nothing;
      else
        delete from public.function_invitation i where lower(i.email) = v_email and i.scope_type = p_type and i.scope_id = p_id
          and i.function = x.task and i.accepted_at is null;
      end if;
    elsif x.is_role then
      if not x.wanted then
        delete from public.role_assignment ra where ra.user_id = v_user and ra.role::text = x.task
          and coalesce(ra.club_id, ra.province_id, ra.wing_id, ra.federation_id) = p_id;
      elsif not exists (
        select 1 from public.role_assignment ra where ra.user_id = v_user and ra.role::text = x.task
          and coalesce(ra.club_id, ra.province_id, ra.wing_id, ra.federation_id) = p_id
          and public.in_range(ra.valid_from, ra.valid_to)) then
        insert into public.role_assignment (user_id, role, federation_id, wing_id, province_id, club_id)
        values (v_user, x.task::public.app_role, v_federation, v_wing, v_province, v_club)
        on conflict (user_id, role, (coalesce(federation_id, wing_id, province_id, club_id)))
          do update set valid_from = current_date, valid_to = null;
      end if;
    elsif p_type = 'club' then
      if x.wanted then
        insert into public.club_function (club_id, user_id, function) values (p_id, v_user, x.task)
        on conflict (club_id, user_id, function) do update set valid_to = null;
      else
        delete from public.club_function f where f.club_id = p_id and f.user_id = v_user and f.function = x.task;
      end if;
    elsif x.wanted then
      insert into public.org_function (org_type, org_id, user_id, function) values (p_type, p_id, v_user, x.task)
      on conflict (org_type, org_id, user_id, function) do update set valid_to = null;
    else
      delete from public.org_function f where f.org_type = p_type and f.org_id = p_id and f.user_id = v_user and f.function = x.task;
    end if;
  end loop;
  return case when v_user is null then 'invited' else 'saved' end;
end;
$$;

revoke execute on function public.my_hats(), public.place_tasks(text, uuid), public.place_people(text, uuid),
  public.set_place_tasks(text, uuid, uuid, text, text[]) from public, anon;
grant execute on function public.my_hats(), public.place_tasks(text, uuid), public.place_people(text, uuid),
  public.set_place_tasks(text, uuid, uuid, text, text[]) to authenticated;
