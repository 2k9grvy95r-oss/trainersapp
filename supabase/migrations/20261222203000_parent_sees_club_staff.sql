-- Parents see the names of the staff of their child's club, just like the players of that
-- club do. Before, the trainers of the child's group were shown to a parent without a name.
create or replace function public.can_view_profile(p_profile uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_profile = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.role_assignment theirs
      where theirs.user_id = p_profile and public.in_range(theirs.valid_from, theirs.valid_to)
        and (
          (theirs.club_id is not null and (
             exists (select 1 from public.role_assignment mine where mine.user_id = auth.uid() and mine.club_id = theirs.club_id)
             or exists (select 1 from public.player me where me.user_id = auth.uid() and me.club_id = theirs.club_id)
             or exists (
               select 1 from public.parent_child pc join public.player c on c.id = pc.player_id
               where pc.parent_id = auth.uid() and c.club_id = theirs.club_id)
             or public.has_regional_access_to_club(theirs.club_id)))
          or theirs.club_id is null -- regional staff are visible by name
        )
    )
    or exists (
      select 1 from public.player p
      where p.user_id = p_profile and public.player_access(p.id) is not null
    )
    or exists (
      select 1 from public.parent_child pc
      where pc.parent_id = p_profile and public.player_access(pc.player_id) in ('staff', 'self')
    )
$$;
