-- Three access faults found while testing every role (Nico, 2026-12-21).

-- 1. Someone who only has a club function (treasurer, chair, ...) and no other profile in the app
--    had no profile to choose, so every check on "the chosen profile" said no. With no profile at
--    all ("none") the clubs of one's functions count.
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
  where user_id = (select auth.uid()) and public.in_range(valid_from, valid_to) and public.ctx_role() = 'none'
$$;

-- 2. Board functions of a wing or the federation only counted without a chosen profile, but the app
--    always sends one: they never worked. They are not tied to a club profile, so they always count.
create or replace function public.org_has_function(p_type text, p_org uuid, p_functions text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select case when p_type = 'club' then public.has_club_function(p_org, p_functions)
    else exists (
      select 1 from public.org_function f
      where f.org_type = p_type and f.org_id = p_org and f.user_id = (select auth.uid())
        and f.function = any (p_functions) and public.in_range(f.valid_from, f.valid_to)) end
$$;

-- 3. The admin can make and open every tournament, to help clubs.
create or replace function public.can_manage_club_tournaments(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or public.has_club_role(p_club, array['club_manager', 'tournament_leader']::public.app_role[])
$$;

-- Clubs for which I can make a tournament in the chosen profile (admin: every active club).
create function public.my_tournament_clubs() returns table (id uuid, name text)
language sql stable security definer set search_path = public as $$
  select c.id, c.name from public.club c
  where c.active and case when public.is_admin() then true
    else c.id in (select public.my_club_ids()) and public.can_manage_club_tournaments(c.id) end
  order by c.name
$$;
revoke execute on function public.my_tournament_clubs() from public, anon;
grant execute on function public.my_tournament_clubs() to authenticated;

notify pgrst, 'reload schema';
