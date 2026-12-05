-- Show only what belongs to the profile chosen in the profile switcher.
--
-- The app sends the chosen profile with every request in the header
-- "x-profile" (role:scope_id:player_id, the same key as the ctx cookie, or "-"
-- for "the default profile"). The access functions below then count only that
-- one role. Without the header (nightly jobs, service role, SQL editor) nothing
-- changes. A profile can only ever see less than the person as a whole, never more.
--
-- On top of that, the admin sets per role how far each area reaches
-- (table profile_visibility, screen Beheer > Zichtbaarheid per profiel):
--   none  = nothing
--   own   = only your own: yourself / your child / the groups you train / the
--           matches you coach or of the players you train
--   scope = everything in the profile's club, province, wing or federation

-- ---------------------------------------------------------------------------
-- 1. The matrix
-- ---------------------------------------------------------------------------
create table public.profile_visibility (
  role text not null check (role in (
    'player', 'parent', 'sparring', 'trainer', 'head_trainer', 'coach', 'club_manager',
    'provincial_trainer', 'provincial_manager', 'technical_director', 'national_technical_director')),
  area text not null check (area in ('players', 'groups', 'matches', 'reports')),
  level text not null check (level in ('none', 'own', 'scope')),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profile (id) on delete set null,
  primary key (role, area)
);

-- Defaults: Nico's approved proposal (2026-12-05).
insert into public.profile_visibility (role, area, level) values
  ('player', 'players', 'own'), ('player', 'groups', 'own'), ('player', 'matches', 'own'), ('player', 'reports', 'own'),
  ('parent', 'players', 'own'), ('parent', 'groups', 'own'), ('parent', 'matches', 'own'), ('parent', 'reports', 'own'),
  ('sparring', 'players', 'own'), ('sparring', 'groups', 'own'), ('sparring', 'matches', 'none'), ('sparring', 'reports', 'none'),
  ('trainer', 'players', 'own'), ('trainer', 'groups', 'own'), ('trainer', 'matches', 'scope'), ('trainer', 'reports', 'own'),
  ('head_trainer', 'players', 'scope'), ('head_trainer', 'groups', 'scope'), ('head_trainer', 'matches', 'scope'), ('head_trainer', 'reports', 'scope'),
  ('coach', 'players', 'scope'), ('coach', 'groups', 'scope'), ('coach', 'matches', 'scope'), ('coach', 'reports', 'scope'),
  ('club_manager', 'players', 'scope'), ('club_manager', 'groups', 'scope'), ('club_manager', 'matches', 'scope'), ('club_manager', 'reports', 'scope'),
  ('provincial_trainer', 'players', 'own'), ('provincial_trainer', 'groups', 'own'), ('provincial_trainer', 'matches', 'own'), ('provincial_trainer', 'reports', 'own'),
  ('provincial_manager', 'players', 'scope'), ('provincial_manager', 'groups', 'scope'), ('provincial_manager', 'matches', 'scope'), ('provincial_manager', 'reports', 'scope'),
  ('technical_director', 'players', 'scope'), ('technical_director', 'groups', 'scope'), ('technical_director', 'matches', 'scope'), ('technical_director', 'reports', 'scope'),
  ('national_technical_director', 'players', 'scope'), ('national_technical_director', 'groups', 'scope'), ('national_technical_director', 'matches', 'scope'), ('national_technical_director', 'reports', 'scope');

alter table public.profile_visibility enable row level security;
create policy profile_visibility_select on public.profile_visibility for select to authenticated using (true);
create policy profile_visibility_write on public.profile_visibility for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select, update on public.profile_visibility to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The chosen profile
-- ---------------------------------------------------------------------------
-- The profile switcher always lists every profile, so my_contexts() must not use
-- the filtered is_admin() (that would also loop: is_admin -> active_profile -> my_contexts).
create function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profile where id = auth.uid()), false)
$$;

do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.my_contexts()'::regprocedure);
  n := replace(d, 'where public.is_admin()', 'where public.is_platform_admin()');
  if n = d then raise exception 'my_contexts: text not found'; end if;
  execute n;
end $$;

-- Returns the chosen profile key "role:scope_id:player_id", or null when the
-- request carries no x-profile header (then nothing is filtered).
-- Resolved like the app does: the header if it is one of my profiles, else the
-- last one saved on the profile, else the first. Cached for the transaction.
create function public.active_profile() returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_header text;
  v_cache text;
  v_key text;
begin
  if v_uid is null then
    return null;
  end if;
  begin
    v_header := nullif(current_setting('request.headers', true), '')::json ->> 'x-profile';
  exception when others then
    v_header := null;
  end;
  if v_header is null or v_header = '' then
    return null;
  end if;
  v_cache := current_setting('app.active_profile', true);
  if v_cache is not null and v_cache like v_header || '|' || v_uid || '|%' then
    return split_part(v_cache, '|', 3);
  end if;

  select k into v_key from (
    select c.role || ':' || coalesce(c.scope_id::text, '') || ':' || coalesce(c.player_id::text, '') as k,
           row_number() over () as n
    from public.my_contexts() c
  ) x
  order by (x.k = v_header) desc,
           coalesce(x.k = (select last_context #>> '{}' from public.profile where id = v_uid), false) desc,
           x.n
  limit 1;

  v_key := coalesce(v_key, 'none::');
  perform set_config('app.active_profile', v_header || '|' || v_uid || '|' || v_key, true);
  return v_key;
end;
$$;

create function public.ctx_free() returns boolean
language sql stable as $$ select public.active_profile() is null $$;

create function public.ctx_role() returns text
language sql stable as $$ select split_part(public.active_profile(), ':', 1) $$;

create function public.ctx_scope() returns uuid
language sql stable as $$ select nullif(split_part(public.active_profile(), ':', 2), '')::uuid $$;

create function public.ctx_player() returns uuid
language sql stable as $$ select nullif(split_part(public.active_profile(), ':', 3), '')::uuid $$;

-- How far an area reaches for the chosen profile: none / own / scope.
create function public.vis(p_area text) returns text
language sql stable security definer set search_path = public as $$
  select case
    when public.ctx_free() or public.ctx_role() = 'admin' then 'scope'
    else coalesce((select level from public.profile_visibility
                   where role = public.ctx_role() and area = p_area), 'scope')
  end
$$;

-- A role assignment counts only when it is the chosen profile.
create function public.ra_ok(p_role public.app_role, p_club uuid, p_province uuid, p_wing uuid, p_federation uuid)
returns boolean
language sql stable as $$
  select public.ctx_free()
    or (public.ctx_role() = p_role::text
        and public.ctx_scope() = coalesce(p_club, p_province, p_wing, p_federation))
$$;

-- My own player record counts only in my player profile, my child only in that parent profile.
create function public.self_ok(p_player uuid) returns boolean
language sql stable as $$
  select public.ctx_free() or (public.ctx_role() = 'player' and public.ctx_player() = p_player)
$$;

create function public.family_ok(p_player uuid) returns boolean
language sql stable as $$
  select public.ctx_free() or (public.ctx_role() = 'parent' and public.ctx_player() = p_player)
$$;

-- Does the chosen staff profile cover this club (its own club, or the province,
-- wing or federation the club is in)?
create function public.ctx_covers_club(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.ctx_free()
    or (public.ctx_role() not in ('player', 'parent', 'none') and (
      public.ctx_role() = 'admin'
      or exists (
        select 1 from public.club c
        left join public.province pr on pr.id = c.province_id
        left join public.wing w on w.id = pr.wing_id
        where c.id = p_club
          and public.ctx_scope() in (c.id, c.province_id, pr.wing_id, w.federation_id))))
$$;

-- Is this group part of the chosen staff profile? A club group belongs to the club
-- profile, a provincial selection to the province profile, a wing selection to the wing.
create function public.ctx_covers_group(p_group uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.ctx_free()
    or (public.ctx_role() not in ('player', 'parent', 'none') and (
      public.ctx_role() = 'admin'
      or exists (
        select 1 from public.training_group g
        where g.id = p_group and public.ctx_scope() in (g.club_id, g.province_id, g.wing_id))))
$$;

-- Clubs of the chosen profile (Live, "my club" lists).
create function public.my_club_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select club_id from public.role_assignment
  where user_id = (select auth.uid()) and club_id is not null and public.in_range(valid_from, valid_to)
    and public.ra_ok(role, club_id, province_id, wing_id, federation_id)
  union select club_id from public.player
  where user_id = (select auth.uid()) and active and public.self_ok(id)
  union select p.club_id from public.parent_child pc join public.player p on p.id = pc.player_id
  where pc.parent_id = (select auth.uid()) and public.family_ok(p.id)
$$;

-- ---------------------------------------------------------------------------
-- 3. The basic access functions follow the chosen profile
-- ---------------------------------------------------------------------------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profile where id = auth.uid()), false)
    and (public.ctx_free() or public.ctx_role() = 'admin')
$$;

create or replace function public.has_club_role(p_club uuid, p_roles public.app_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.role_assignment
    where user_id = auth.uid() and club_id = p_club and role = any (p_roles)
      and public.in_range(valid_from, valid_to)
      and public.ra_ok(role, club_id, province_id, wing_id, federation_id)
  )
$$;

create or replace function public.has_province_role(p_province uuid, p_roles public.app_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.role_assignment
    where user_id = auth.uid() and province_id = p_province and role = any (p_roles)
      and public.in_range(valid_from, valid_to)
      and public.ra_ok(role, club_id, province_id, wing_id, federation_id)
  )
$$;

create or replace function public.has_regional_access_to_province(p_province uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.role_assignment ra
    join public.province pr on pr.id = p_province
    join public.wing w on w.id = pr.wing_id
    where ra.user_id = auth.uid()
      and public.in_range(ra.valid_from, ra.valid_to)
      and public.ra_ok(ra.role, ra.club_id, ra.province_id, ra.wing_id, ra.federation_id)
      and (
        (ra.role = 'national_technical_director' and ra.federation_id = w.federation_id)
        or (ra.role = 'technical_director' and ra.wing_id = w.id)
        or (ra.role in ('provincial_manager', 'provincial_trainer') and ra.province_id = pr.id)
      )
  )
$$;

create or replace function public.can_lead_wing(p_wing uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1
    from public.role_assignment ra
    join public.wing w on w.id = p_wing
    where ra.user_id = auth.uid() and public.in_range(ra.valid_from, ra.valid_to)
      and public.ra_ok(ra.role, ra.club_id, ra.province_id, ra.wing_id, ra.federation_id)
      and ((ra.role = 'technical_director' and ra.wing_id = w.id)
        or (ra.role = 'national_technical_director' and ra.federation_id = w.federation_id))
  )
$$;

create or replace function public.is_group_trainer(p_group uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.group_trainer
    where group_id = p_group and user_id = auth.uid() and public.in_range(valid_from, valid_to)
  ) and public.ctx_covers_group(p_group)
$$;

create or replace function public.is_event_coach(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.event_coach ec join public.event e on e.id = ec.event_id
    where ec.event_id = p_event and ec.user_id = auth.uid() and public.ctx_covers_club(e.club_id))
$$;

-- Players a staff profile trains (member of a group I train in this profile).
create function public.trains_player(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.group_member gm
    join public.group_trainer gt on gt.group_id = gm.group_id
    where gm.player_id = p_player and gt.user_id = auth.uid()
      and public.in_range(gm.valid_from, gm.valid_to)
      and public.in_range(gt.valid_from, gt.valid_to)
      and public.ctx_covers_group(gm.group_id)
  )
$$;

-- ---------------------------------------------------------------------------
-- 4. Players
-- ---------------------------------------------------------------------------
create or replace function public.player_access(p_player uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_player public.player;
  v_level text;
  v_regional boolean;
  v_province_sel boolean;
  v_wing_sel boolean;
  v_event boolean;
begin
  if v_uid is null then
    return null;
  end if;
  select * into v_player from public.player where id = p_player;
  if not found then
    return null;
  end if;
  if public.is_admin() then
    return 'staff';
  end if;
  if v_player.user_id = v_uid and public.self_ok(p_player) then
    return 'self';
  end if;
  if (exists (select 1 from public.parent_child where parent_id = v_uid and player_id = p_player)
      or exists (select 1 from public.guardian where user_id = v_uid and player_id = p_player))
     and public.family_ok(p_player) then
    return 'family';
  end if;
  -- Erasure confirmed: hidden from everybody except the player and the family until the final deletion.
  if v_player.deleted_at is not null then
    return null;
  end if;

  v_level := public.vis('players');
  if v_level = 'none' then
    return null;
  end if;

  if (v_level = 'scope'
      and public.has_club_role(v_player.club_id, array['club_manager', 'head_trainer', 'coach']::public.app_role[]))
     or exists (
       select 1
       from public.group_member gm
       join public.training_group g on g.id = gm.group_id
       join public.group_trainer gt on gt.group_id = g.id
       where gm.player_id = p_player and g.club_id = v_player.club_id
         and gt.user_id = v_uid
         and public.in_range(gm.valid_from, gm.valid_to)
         and public.in_range(gt.valid_from, gt.valid_to)
         and public.ctx_covers_group(g.id)
     ) then
    return 'staff';
  end if;

  v_regional := v_level = 'scope' and public.has_regional_access_to_club(v_player.club_id);
  -- Trainers of a provincial or wing selection the player is in.
  v_province_sel := exists (
      select 1
      from public.group_member gm
      join public.training_group g on g.id = gm.group_id
      join public.group_trainer gt on gt.group_id = g.id
      where gm.player_id = p_player and g.province_id is not null
        and gt.user_id = v_uid
        and public.in_range(gm.valid_from, gm.valid_to)
        and public.in_range(gt.valid_from, gt.valid_to)
        and public.ctx_covers_group(g.id)
    );
  v_wing_sel := exists (
      select 1
      from public.group_member gm
      join public.training_group g on g.id = gm.group_id
      join public.group_trainer gt on gt.group_id = g.id
      where gm.player_id = p_player and g.wing_id is not null
        and gt.user_id = v_uid
        and public.in_range(gm.valid_from, gm.valid_to)
        and public.in_range(gt.valid_from, gt.valid_to)
        and public.ctx_covers_group(g.id)
    );
  v_event := exists (
      select 1
      from public.event_player ep
      join public.event_coach ec on ec.event_id = ep.event_id
      join public.event e on e.id = ep.event_id
      where ep.player_id = p_player and ec.user_id = v_uid and public.ctx_covers_club(e.club_id)
    );

  if v_regional or v_province_sel or v_wing_sel or v_event then
    if not public.is_minor(p_player)
       or exists (
         select 1 from public.consent
         where player_id = p_player and requester_id = v_uid and status = 'approved'
       )
       or public.has_consent(p_player, 'cross_club_visibility')
       or ((v_province_sel or v_regional) and public.has_consent(p_player, 'provincial_selection_sharing'))
       or (v_wing_sel and public.has_consent(p_player, 'national_selection_sharing')) then
      return 'staff';
    end if;
    return 'basic';
  end if;

  -- Club staff with "own": other players of the club by name only (to add them to a group).
  if public.has_club_role(v_player.club_id, array['trainer', 'head_trainer', 'coach', 'club_manager']::public.app_role[]) then
    return 'basic';
  end if;

  return null;
end;
$$;

create or replace function public.can_view_injury(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.player_access(p_player) in ('self', 'family')
    or (
      (not public.is_minor(p_player) or public.has_consent(p_player, 'medical_information'))
      and public.vis('players') <> 'none'
      and (
        (public.vis('players') = 'scope'
         and public.has_club_role((select club_id from public.player where id = p_player),
                                  array['club_manager', 'head_trainer']::public.app_role[]))
        or exists (
          select 1
          from public.group_member gm
          join public.training_group g on g.id = gm.group_id and g.club_id = (select club_id from public.player where id = p_player)
          join public.group_trainer gt on gt.group_id = gm.group_id
          where gm.player_id = p_player and gt.user_id = auth.uid()
            and public.in_range(gm.valid_from, gm.valid_to)
            and public.in_range(gt.valid_from, gt.valid_to)
            and public.ctx_covers_group(g.id)
        )
      )
    )
$$;

-- ---------------------------------------------------------------------------
-- 5. Groups and trainings
-- ---------------------------------------------------------------------------
create or replace function public.can_view_group(p_group uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.training_group g
    where g.id = p_group and (
      public.is_admin()
      or public.is_group_trainer(g.id)
      or (public.vis('groups') = 'scope' and (
            (g.club_id is not null and (
               public.has_club_role(g.club_id, array['club_manager', 'head_trainer', 'trainer', 'coach']::public.app_role[])
               or public.has_regional_access_to_club(g.club_id)))
            or (g.province_id is not null and public.has_regional_access_to_province(g.province_id))
            or (g.wing_id is not null and public.can_lead_wing(g.wing_id))))
      or (public.vis('groups') <> 'none' and exists (
        select 1 from public.group_member gm
        join public.player p on p.id = gm.player_id
        left join public.parent_child pc on pc.player_id = p.id and pc.parent_id = auth.uid()
        left join public.guardian gd on gd.player_id = p.id and gd.user_id = auth.uid()
        where gm.group_id = g.id
          and ((p.user_id = auth.uid() and public.self_ok(p.id))
               or ((pc.parent_id is not null or gd.user_id is not null) and public.family_ok(p.id)))
      ))
    )
  )
$$;

create or replace function public.can_view_training(p_training uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.training t
    where t.id = p_training and (
      ((t.trainer_id = auth.uid() or t.co_trainer_id = auth.uid()) and public.ctx_covers_group(t.group_id))
      or public.can_view_group(t.group_id)
      or (exists (select 1 from public.training_sparring s where s.training_id = t.id and s.user_id = auth.uid())
          and (public.ctx_free() or (public.ctx_role() = 'sparring' and public.vis('groups') <> 'none')))
    )
  )
$$;

-- ---------------------------------------------------------------------------
-- 6. Matches
-- ---------------------------------------------------------------------------
create or replace function public.can_view_event(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.event e
    where e.id = p_event and (
      public.is_admin()
      or public.is_event_coach(e.id)
      or (public.vis('matches') = 'scope' and (
            public.has_club_role(e.club_id, array['club_manager', 'head_trainer', 'coach']::public.app_role[])
            or (e.tabt_unique_id is not null and public.has_club_role(e.club_id, array['trainer']::public.app_role[]))
            or public.has_regional_access_to_club(e.club_id)))
      or (public.vis('matches') <> 'none' and exists (
        select 1 from public.event_player ep
        join public.player p on p.id = ep.player_id
        left join public.parent_child pc on pc.player_id = p.id and pc.parent_id = auth.uid()
        where ep.event_id = e.id
          and ((p.user_id = auth.uid() and public.self_ok(p.id))
               or (pc.parent_id is not null and public.family_ok(p.id))
               or (public.ctx_role() not in ('player', 'parent') and public.trains_player(p.id)))
      ))
    )
  )
$$;

do $$
declare
  d text;
  n text;
begin
  -- my_events: events I created count only in a profile that covers their club.
  d := pg_get_functiondef('public.my_events()'::regprocedure);
  n := replace(d, 'where public.can_view_event(e.id) or e.created_by = auth.uid()',
                  'where public.can_view_event(e.id) or (e.created_by = auth.uid() and public.ctx_covers_club(e.club_id))');
  if n = d then raise exception 'my_events: text not found'; end if;
  execute n;

  -- Live: "my clubs" follows the chosen profile in every live function.
  for d in
    select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and p.prosrc like '%my_clubs as (%'
  loop
    n := regexp_replace(d, 'my_clubs as \(.*?\n  \)', 'my_clubs as (select public.my_club_ids() as club_id)');
    if n = d then raise exception 'my_clubs CTE not found in %', left(d, 80); end if;
    execute n;
  end loop;

  -- Reports: "none" hides them, club reports need "scope".
  d := pg_get_functiondef('public.player_report(uuid, date, date)'::regprocedure);
  n := replace(d, 'if not coalesce(public.can_view_player_details(p_player), false) then',
                  'if not coalesce(public.can_view_player_details(p_player) and public.vis(''reports'') <> ''none'', false) then');
  if n = d then raise exception 'player_report: text not found'; end if;
  execute n;

  d := pg_get_functiondef('public.group_report(uuid, date, date)'::regprocedure);
  n := replace(d, 'if not coalesce(public.can_plan_group(p_group), false) then',
                  'if not coalesce(public.can_plan_group(p_group) and public.vis(''reports'') <> ''none'', false) then');
  if n = d then raise exception 'group_report: text not found'; end if;
  execute n;

  -- Staff dashboard: "my groups" are the groups of the chosen profile.
  d := pg_get_functiondef('public.staff_dashboard(uuid)'::regprocedure);
  n := replace(d, 'where gt.user_id = auth.uid() and public.in_range(gt.valid_from, gt.valid_to);',
                  'where gt.user_id = auth.uid() and public.in_range(gt.valid_from, gt.valid_to) and public.ctx_covers_group(gt.group_id);');
  if n = d then raise exception 'staff_dashboard: text not found'; end if;
  execute n;
end $$;

create or replace function public.can_view_club_report(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
    or (public.vis('reports') = 'scope'
        and public.has_club_role(p_club, array['club_manager', 'head_trainer']::public.app_role[]))
$$;

create or replace function public.is_club_member(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_club in (select public.my_club_ids())
$$;

create or replace function public.follows_selection_player(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.group_member gm
    join public.training_group g on g.id = gm.group_id
    join public.season s on s.id = g.season_id and s.is_current
    where gm.player_id = p_player and public.in_range(gm.valid_from, gm.valid_to)
      and (g.province_id is not null or g.wing_id is not null)
      and (
        public.is_group_trainer(g.id)
        or (public.vis('matches') = 'scope' and g.province_id is not null and public.has_regional_access_to_province(g.province_id))
        or (public.vis('matches') = 'scope' and g.wing_id is not null and exists (
          select 1 from public.role_assignment ra join public.wing w on w.id = g.wing_id
          where ra.user_id = (select auth.uid()) and public.in_range(ra.valid_from, ra.valid_to)
            and public.ra_ok(ra.role, ra.club_id, ra.province_id, ra.wing_id, ra.federation_id)
            and ((ra.role = 'technical_director' and ra.wing_id = w.id)
                 or (ra.role = 'national_technical_director' and ra.federation_id = w.federation_id))))
      )
  )
$$;

create or replace function public.my_event_clubs() returns table (id uuid, name text)
language sql stable security definer set search_path = public as $$
  select distinct c.id, c.name
  from public.role_assignment r
  join public.club c on c.id = r.club_id
  where r.user_id = auth.uid() and r.role in ('club_manager', 'coach')
    and public.in_range(r.valid_from, r.valid_to)
    and public.ra_ok(r.role, r.club_id, r.province_id, r.wing_id, r.federation_id)
  order by c.name
$$;

create or replace function public.is_match_staff()
returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.role_assignment r
    where r.user_id = auth.uid() and r.role <> 'sparring' and public.in_range(r.valid_from, r.valid_to)
      and public.ra_ok(r.role, r.club_id, r.province_id, r.wing_id, r.federation_id)
  )
$$;

-- ---------------------------------------------------------------------------
-- 7. Chat follows the chosen profile too
-- ---------------------------------------------------------------------------
create or replace function public.speaks_for_player(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (exists (select 1 from public.player where id = p_player and user_id = auth.uid())
          and public.self_ok(p_player))
    or (public.is_minor(p_player) and public.family_ok(p_player) and (
      exists (select 1 from public.parent_child where player_id = p_player and parent_id = auth.uid())
      or exists (select 1 from public.guardian where player_id = p_player and user_id = auth.uid())))
$$;

create or replace function public.can_use_channel(p_channel uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.chat_channel c
    where c.id = p_channel and auth.uid() is not null and (
      (c.kind = 'group' and (
         public.is_group_trainer(c.group_id)
         or public.can_manage_group(c.group_id)
         or exists (
           select 1 from public.group_member gm
           where gm.group_id = c.group_id and public.in_range(gm.valid_from, gm.valid_to)
             and public.speaks_for_player(gm.player_id))))
      or (c.kind = 'direct' and (
         (c.staff_id = auth.uid() and (public.ctx_free() or public.player_access(c.player_id) = 'staff'))
         or public.speaks_for_player(c.player_id)))
    )
  )
$$;

revoke execute on function public.active_profile() from public, anon;
grant execute on function public.active_profile() to authenticated, service_role;
