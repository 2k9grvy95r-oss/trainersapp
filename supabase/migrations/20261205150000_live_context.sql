-- Live (Nico, 2026-12-05): show only what belongs to the selected profile, not everything of
-- all profiles. Returns the club name (club profile) or the selection groups (province, wing
-- or federation profile) that the LIVE screen should show; the page filters on these names.
create or replace function public.live_context(p_role text, p_scope_type text, p_scope_id uuid)
returns table (kind text, name text)
language sql stable security definer set search_path = public as $$
  select 'club', c.name from public.club c
  where p_scope_type = 'club' and c.id = p_scope_id
  union
  select 'group', tg.name
  from public.training_group tg
  join public.season s on s.id = tg.season_id and s.is_current
  left join public.province pr on pr.id = tg.province_id
  left join public.wing w on w.id = coalesce(tg.wing_id, pr.wing_id)
  where (tg.province_id is not null or tg.wing_id is not null)
    and (   (p_scope_type = 'province' and tg.province_id = p_scope_id)
         or (p_scope_type = 'wing' and w.id = p_scope_id)
         or (p_scope_type = 'federation' and w.federation_id = p_scope_id)
         -- club staff who train a selection group without a regional profile
         or (p_scope_type = 'club' and p_role not in ('player', 'parent') and public.is_group_trainer(tg.id)))
$$;
revoke execute on function public.live_context(text, text, uuid) from public, anon;
grant execute on function public.live_context(text, text, uuid) to authenticated;

notify pgrst, 'reload schema';
