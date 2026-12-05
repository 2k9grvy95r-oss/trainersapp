-- Nico (2026-12-05): a trainer is automatically a coach for matches and tournaments.
-- Club trainers and head trainers get the same match rights as the club's coach: create
-- tournaments/abroad days, edit them, choose players, rate and comment matches, tactic
-- boards and live scores. Which players a trainer sees stays as set in the visibility
-- matrix (Beheer > Zichtbaarheid): a trainer rates the players of their own groups.

create or replace function public.can_edit_event(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.event e
    where e.id = p_event and (
      public.is_admin()
      or public.is_event_coach(e.id)
      or public.has_club_role(e.club_id, array['club_manager', 'coach', 'head_trainer', 'trainer']::public.app_role[])
    )
  )
$$;

create or replace function public.can_view_event(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.event e
    where e.id = p_event and (
      public.is_admin()
      or public.is_event_coach(e.id)
      or (public.vis('matches') = 'scope' and (
            public.has_club_role(e.club_id, array['club_manager', 'head_trainer', 'trainer', 'coach']::public.app_role[])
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

create or replace function public.my_event_clubs() returns table (id uuid, name text)
language sql stable security definer set search_path = public as $$
  select distinct c.id, c.name
  from public.role_assignment r
  join public.club c on c.id = r.club_id
  where r.user_id = auth.uid() and r.role in ('club_manager', 'coach', 'head_trainer', 'trainer')
    and public.in_range(r.valid_from, r.valid_to)
    and public.ra_ok(r.role, r.club_id, r.province_id, r.wing_id, r.federation_id)
  order by c.name
$$;

drop policy event_insert on public.event;
create policy event_insert on public.event for insert to authenticated with check (
  tabt_unique_id is null
  and (public.is_admin() or public.has_club_role(club_id, array['club_manager', 'coach', 'head_trainer', 'trainer']::public.app_role[]))
);
