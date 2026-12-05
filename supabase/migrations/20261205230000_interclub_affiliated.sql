-- Lineups: the interclubleider only picks players who can be lined up (Nico, 2026-12-05).
-- The board now says per player whether they are affiliated (TabT member number).
create or replace function public.interclub_board(p_club uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_manage_interclub(p_club) then
    return null;
  end if;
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
        'affiliated', p.member_number is not null,
        'teams', coalesce((select jsonb_agg(tp.team_id) from public.interclub_team_player tp where tp.player_id = p.id), '[]'),
        'weekdays', coalesce((select jsonb_agg(w.weekday order by w.weekday) from public.player_weekday_rule w where w.player_id = p.id), '[]'),
        'absences', coalesce((select jsonb_agg(jsonb_build_object('from', a.from_date, 'to', a.to_date))
                              from public.absence a where a.player_id = p.id and a.to_date >= p_from and a.from_date <= p_to), '[]'),
        'availability', coalesce((select jsonb_object_agg(av.event_id, av.status)
                                  from public.event_availability av join public.event e on e.id = av.event_id
                                  where av.player_id = p.id and e.date between p_from and p_to), '{}'))
        order by p.last_name, p.first_name)
      from public.player p
      where p.club_id = p_club and p.active and p.deleted_at is null), '[]'));
end;
$$;

notify pgrst, 'reload schema';
