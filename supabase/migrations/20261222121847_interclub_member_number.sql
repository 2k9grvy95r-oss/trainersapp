-- The interclubleider needs the member numbers for the match sheet and the printed lineups, but
-- may not read the player table itself (birth dates and so on), so the board gives the number.
create or replace function public.interclub_board(p_club uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_start date;
  v_end date;
begin
  if not public.can_manage_interclub(p_club) then
    return null;
  end if;
  select s.starts_on, s.ends_on into v_start, v_end from public.season s where s.is_current;
  v_start := coalesce(v_start, make_date(extract(year from p_from)::int - case when extract(month from p_from) < 7 then 1 else 0 end, 7, 1));
  v_end := coalesce(v_end, v_start + interval '1 year' - interval '1 day');
  return jsonb_build_object(
    'matches', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'date', e.date, 'time', to_char(e.start_time, 'HH24:MI'), 'week', e.week_name,
        'team', public.event_our_team(e), 'opponent', coalesce(e.opponent_club, case when e.is_home then e.away_team else e.home_team end),
        'is_home', e.is_home, 'division', e.division, 'score', e.score,
        'team_id', (select t.id from public.interclub_team t where t.club_id = p_club and lower(t.name) = lower(public.event_our_team(e))
                    order by t.season_id is null, t.created_at desc limit 1),
        'size', coalesce((select t.size from public.interclub_team t where t.club_id = p_club and lower(t.name) = lower(public.event_our_team(e))
                    order by t.season_id is null, t.created_at desc limit 1), 4),
        'published', (select s.published_at from public.interclub_lineup_state s where s.event_id = e.id),
        'note', (select s.note from public.interclub_lineup_state s where s.event_id = e.id),
        'lineup', coalesce((select jsonb_agg(jsonb_build_object('player', l.player_id, 'position', l.position, 'status', l.status) order by l.position)
                            from public.interclub_lineup l where l.event_id = e.id), '[]'))
        order by e.date, e.start_time, public.event_our_team(e))
      from public.event e
      where e.club_id = p_club and e.kind = 'interclub' and e.date between p_from and p_to), '[]'),
    'players', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.first_name || ' ' || p.last_name, 'ranking', p.ranking,
        'affiliated', p.member_number is not null, 'number', p.member_number,
        'teams', coalesce((select jsonb_agg(tp.team_id) from public.interclub_team_player tp where tp.player_id = p.id), '[]'),
        'weekdays', coalesce((select jsonb_agg(w.weekday order by w.weekday) from public.player_weekday_rule w where w.player_id = p.id), '[]'),
        'absences', coalesce((select jsonb_agg(jsonb_build_object('from', a.from_date, 'to', a.to_date))
                              from public.absence a where a.player_id = p.id and a.to_date >= p_from and a.from_date <= p_to), '[]'),
        'availability', coalesce((select jsonb_object_agg(av.event_id, av.status)
                                  from public.event_availability av join public.event e on e.id = av.event_id
                                  where av.player_id = p.id and e.date between p_from and p_to), '{}'),
        'played', coalesce((select jsonb_object_agg(x.team, x.n) from (
                              select coalesce(public.event_our_team(e), '') team, count(distinct e.id) n
                              from public.match mt join public.event e on e.id = mt.event_id
                              where mt.player_id = p.id and e.kind = 'interclub' and e.club_id = p_club
                                and e.date between v_start and v_end and e.date < p_from
                              group by 1) x), '{}'))
        order by p.last_name, p.first_name)
      from public.player p
      where p.club_id = p_club and p.active and p.deleted_at is null), '[]'));
end;
$$;

notify pgrst, 'reload schema';

-- The answers to the wishes form: the old rule looked the club up in the player table, which the
-- interclubleider may not read, so only club managers saw the answers.
create or replace function public.manages_interclub_of_player(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.player p where p.id = p_player and public.can_manage_interclub(p.club_id))
$$;
revoke execute on function public.manages_interclub_of_player(uuid) from public, anon;
grant execute on function public.manages_interclub_of_player(uuid) to authenticated;
drop policy interclub_preference_select on public.interclub_preference;
create policy interclub_preference_select on public.interclub_preference for select to authenticated
  using (public.speaks_for_player(player_id) or public.manages_interclub_of_player(player_id));

-- The interclubleider picks the away match of a drive, so may read the interclub matches of the club.
drop policy event_select on public.event;
create policy event_select on public.event for select to authenticated using (
  created_by = auth.uid()
  or public.is_admin()
  or public.has_club_role(club_id, array['club_manager', 'head_trainer', 'coach']::public.app_role[])
  or public.can_view_event(id)
  or (kind = 'interclub' and public.can_manage_interclub(club_id))
);

notify pgrst, 'reload schema';
