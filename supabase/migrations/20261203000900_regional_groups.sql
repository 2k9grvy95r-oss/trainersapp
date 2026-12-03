-- Provincial and wing (VTTL/AFTT) groups.
-- A group belongs to exactly one club, province or wing. Players stay members of
-- their own club and can be in club, provincial and wing groups at the same time.
--   club group     : managed by the club manager
--   province group : managed by the provincial manager (and the wing's technical director)
--   wing group     : managed by the wing's technical director (and the national technical director)

alter table public.training_group add column wing_id uuid references public.wing (id);
alter table public.training_group drop constraint group_owner;
alter table public.training_group add constraint group_owner
  check (num_nonnulls(club_id, province_id, wing_id) = 1);
create index on public.training_group (wing_id);

-- ---------------------------------------------------------------------------
-- Who leads a wing or a province
-- ---------------------------------------------------------------------------
create function public.can_lead_wing(p_wing uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1
    from public.role_assignment ra
    join public.wing w on w.id = p_wing
    where ra.user_id = auth.uid() and public.in_range(ra.valid_from, ra.valid_to)
      and ((ra.role = 'technical_director' and ra.wing_id = w.id)
        or (ra.role = 'national_technical_director' and ra.federation_id = w.federation_id))
  )
$$;

create function public.can_lead_province(p_province uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_province_role(p_province, array['provincial_manager']::public.app_role[])
    or public.can_lead_wing((select wing_id from public.province where id = p_province))
$$;

-- ---------------------------------------------------------------------------
-- Groups
-- ---------------------------------------------------------------------------
create or replace function public.can_view_group(p_group uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.training_group g
    where g.id = p_group and (
      public.is_admin()
      or public.is_group_trainer(g.id)
      or (g.club_id is not null and (
            public.has_club_role(g.club_id, array['club_manager', 'head_trainer', 'trainer', 'coach']::public.app_role[])
            or public.has_regional_access_to_club(g.club_id)))
      or (g.province_id is not null and public.has_regional_access_to_province(g.province_id))
      or (g.wing_id is not null and public.can_lead_wing(g.wing_id))
      or exists (
        select 1 from public.group_member gm
        join public.player p on p.id = gm.player_id
        left join public.parent_child pc on pc.player_id = p.id and pc.parent_id = auth.uid()
        left join public.guardian gd on gd.player_id = p.id and gd.user_id = auth.uid()
        where gm.group_id = g.id and (p.user_id = auth.uid() or pc.parent_id is not null or gd.user_id is not null)
      )
    )
  )
$$;

create or replace function public.can_manage_group(p_group uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.training_group g
    where g.id = p_group and (
      public.is_admin()
      or (g.club_id is not null and public.has_club_role(g.club_id, array['club_manager']::public.app_role[]))
      or (g.province_id is not null and public.can_lead_province(g.province_id))
      or (g.wing_id is not null and public.can_lead_wing(g.wing_id))
    )
  )
$$;

create or replace function public.can_plan_group(p_group uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_manage_group(p_group)
    or public.is_group_trainer(p_group)
    or exists (
      select 1 from public.training_group g
      where g.id = p_group and (
        (g.club_id is not null and public.has_club_role(g.club_id, array['head_trainer']::public.app_role[]))
        or (g.province_id is not null and public.has_province_role(g.province_id, array['provincial_trainer']::public.app_role[]))
      )
    )
$$;

create function public.can_create_group(p_club uuid, p_province uuid, p_wing uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select num_nonnulls(p_club, p_province, p_wing) = 1 and (
    public.is_admin()
    or (p_club is not null and public.has_club_role(p_club, array['club_manager']::public.app_role[]))
    or (p_province is not null and public.can_lead_province(p_province))
    or (p_wing is not null and public.can_lead_wing(p_wing))
  )
$$;

drop policy group_insert on public.training_group;
create policy group_insert on public.training_group for insert to authenticated
  with check (public.can_create_group(club_id, province_id, wing_id));

-- Players a group manager may add: active players of the clubs in the group's
-- club, province or wing, not yet in the group. Name search, at most 30 results.
create function public.search_players_for_group(p_group uuid, p_query text)
returns table (id uuid, first_name text, last_name text, ranking text, birth_year int, club_name text)
language plpgsql stable security definer set search_path = public as $$
declare
  g public.training_group;
  v_words text[];
begin
  if not public.can_manage_group(p_group) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into g from public.training_group where training_group.id = p_group;
  v_words := array_remove(regexp_split_to_array(lower(trim(coalesce(p_query, ''))), '\s+'), '');
  if coalesce(array_length(v_words, 1), 0) = 0 then
    return;
  end if;
  return query
    select p.id, p.first_name, p.last_name, p.ranking, extract(year from p.birth_date)::int, c.name
    from public.player p
    join public.club c on c.id = p.club_id
    join public.province pr on pr.id = c.province_id
    where p.active
      and (c.id = g.club_id or pr.id = g.province_id or pr.wing_id = g.wing_id)
      and not exists (
        select 1 from public.group_member gm
        where gm.group_id = p_group and gm.player_id = p.id and public.in_range(gm.valid_from, gm.valid_to)
      )
      and (select bool_and(lower(p.first_name || ' ' || p.last_name || ' ' || coalesce(p.member_number, '')) like '%' || w || '%')
           from unnest(v_words) w)
    order by p.last_name, p.first_name
    limit 30;
end;
$$;

-- Provinces and wings the user works in, for the "Provincies en vleugels" screens.
create function public.my_regions()
returns table (kind text, id uuid, name text, wing_name text, can_manage boolean)
language sql stable security definer set search_path = public as $$
  select 'wing', w.id, w.name, null::text, true
  from public.wing w
  where public.can_lead_wing(w.id)
  union all
  select 'province', pr.id, pr.name, w.name, public.can_lead_province(pr.id)
  from public.province pr
  join public.wing w on w.id = pr.wing_id
  where public.can_lead_province(pr.id)
     or public.has_province_role(pr.id, array['provincial_trainer']::public.app_role[])
  order by 1 desc, 4 nulls first, 3
$$;

-- ---------------------------------------------------------------------------
-- Regional roles
--   wing's technical director     : named by the national technical director (or admin)
--   provincial manager            : named by the wing's technical director
--   provincial trainer            : named by the provincial manager or the technical director
-- ---------------------------------------------------------------------------
create or replace function public.can_assign_role(
  p_role public.app_role, p_federation uuid, p_wing uuid, p_province uuid, p_club uuid
) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
    or (p_club is not null and p_role not in ('national_technical_director', 'technical_director', 'provincial_manager', 'provincial_trainer')
        and public.has_club_role(p_club, array['club_manager']::public.app_role[]))
    or (p_province is not null and p_role = 'provincial_trainer' and public.can_lead_province(p_province))
    or (p_province is not null and p_role = 'provincial_manager'
        and public.can_lead_wing((select wing_id from public.province where id = p_province)))
    or (p_wing is not null and p_role = 'technical_director' and exists (
          select 1 from public.role_assignment ra join public.wing w on w.id = p_wing
          where ra.user_id = auth.uid() and ra.role = 'national_technical_director'
            and ra.federation_id = w.federation_id and public.in_range(ra.valid_from, ra.valid_to)))
$$;

drop policy role_select on public.role_assignment;
create policy role_select on public.role_assignment for select to authenticated using (
  user_id = auth.uid() or public.is_admin()
  or (club_id is not null and public.has_club_role(club_id, array['club_manager', 'head_trainer']::public.app_role[]))
  or (province_id is not null and public.can_lead_province(province_id))
  or (wing_id is not null and public.can_lead_wing(wing_id))
);
drop policy role_write on public.role_assignment;
create policy role_write on public.role_assignment for all to authenticated
  using (public.can_assign_role(role, federation_id, wing_id, province_id, club_id))
  with check (public.can_assign_role(role, federation_id, wing_id, province_id, club_id));

-- ---------------------------------------------------------------------------
-- Player access: trainers of a wing selection see a minor's details only with
-- consent for national selection sharing (provincial: provincial selection sharing).
-- ---------------------------------------------------------------------------
create or replace function public.player_access(p_player uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_player public.player;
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
  if v_player.user_id = v_uid then
    return 'self';
  end if;
  if exists (select 1 from public.parent_child where parent_id = v_uid and player_id = p_player)
     or exists (select 1 from public.guardian where user_id = v_uid and player_id = p_player) then
    return 'family';
  end if;

  if public.has_club_role(v_player.club_id, array['club_manager', 'head_trainer', 'coach']::public.app_role[])
     or exists (
       select 1
       from public.group_member gm
       join public.training_group g on g.id = gm.group_id
       join public.group_trainer gt on gt.group_id = g.id
       where gm.player_id = p_player and g.club_id = v_player.club_id
         and gt.user_id = v_uid
         and public.in_range(gm.valid_from, gm.valid_to)
         and public.in_range(gt.valid_from, gt.valid_to)
     ) then
    return 'staff';
  end if;

  v_regional := public.has_regional_access_to_club(v_player.club_id);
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
    );
  v_event := exists (
      select 1
      from public.event_player ep
      join public.event_coach ec on ec.event_id = ep.event_id
      where ep.player_id = p_player and ec.user_id = v_uid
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

  if public.has_club_role(v_player.club_id, array['trainer']::public.app_role[]) then
    return 'basic';
  end if;

  return null;
end;
$$;
