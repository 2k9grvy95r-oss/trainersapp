-- The lineup board checks the KBTTB rules C.22 with the index of the strength list, and works per
-- competition week ("speelweek") instead of per calendar week.

-- Index of the player on each strength list of the club, as TabT gives it (nightly import):
-- {"men": 7, "women": 1, "veterans": 5, "youth": 2}. Null = on no list.
alter table public.player add column list_index jsonb;

-- Kind of competition, from the end of the TabT division name ("Afdeling 2B - Prov. Limburg - Heren").
create function public.interclub_category(p_division text) returns text
language sql immutable as $$
  select case
    when p_division ~* '(veteran|v[ée]t[ée]ran|senioren)[^-]*$' then 'veterans'
    when p_division ~* '(jeugd|jeune|jugend|-\s?19|junior|cadet|kadet|miniem|minime|benjamin)[^-]*$' then 'youth'
    when p_division ~* '(dames|damen|femmes)[^-]*$' then 'women'
    else 'men' end
$$;

-- The team of a match under "Ploegen". Men and veterans both have a team "A", so the kind of
-- competition has to match as well.
create function public.interclub_team_of(e public.event) returns uuid
language sql stable security definer set search_path = public as $$
  select t.id from public.interclub_team t
  where t.club_id = e.club_id and lower(t.name) = lower(public.event_our_team(e))
    and public.interclub_category(coalesce(t.division, e.division)) = public.interclub_category(e.division)
  order by t.season_id is null, t.created_at desc limit 1
$$;
revoke execute on function public.interclub_team_of(public.event) from public, anon, authenticated;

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
        'category', public.interclub_category(e.division),
        'team', public.event_our_team(e), 'opponent', coalesce(e.opponent_club, case when e.is_home then e.away_team else e.home_team end),
        'is_home', e.is_home, 'division', e.division, 'score', e.score,
        'team_id', t.id,
        'size', coalesce(t.size, case when public.interclub_category(e.division) = 'men' then 4 else 3 end),
        'published', (select s.published_at from public.interclub_lineup_state s where s.event_id = e.id),
        'note', (select s.note from public.interclub_lineup_state s where s.event_id = e.id),
        'lineup', coalesce((select jsonb_agg(jsonb_build_object('player', l.player_id, 'position', l.position, 'status', l.status) order by l.position)
                            from public.interclub_lineup l where l.event_id = e.id), '[]'))
        order by public.event_our_team(e), e.date, e.start_time)
      from public.event e
      left join public.interclub_team t on t.id = public.interclub_team_of(e)
      where e.club_id = p_club and e.kind = 'interclub' and e.date between p_from and p_to), '[]'),
    'players', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.first_name || ' ' || p.last_name, 'ranking', p.ranking, 'index', p.list_index,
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

-- All interclub matches of the season with their competition week, to choose the week. Whether a
-- lineup is complete is only for the interclubleider; the others see what is published.
create function public.interclub_season_matches(p_club uuid)
returns table (event_id uuid, date date, week text, category text, complete boolean, published boolean)
language sql stable security definer set search_path = public as $$
  with s as (select starts_on, ends_on from public.season where is_current limit 1)
  select e.id, e.date, e.week_name, public.interclub_category(e.division),
         public.can_manage_interclub(p_club) and
           (select count(*) from public.interclub_lineup l where l.event_id = e.id)
             >= coalesce(t.size, case when public.interclub_category(e.division) = 'men' then 4 else 3 end),
         exists (select 1 from public.interclub_lineup_state st where st.event_id = e.id and st.published_at is not null)
  from public.event e
  left join public.interclub_team t on t.id = public.interclub_team_of(e)
  where e.club_id = p_club and e.kind = 'interclub'
    and (public.in_club(p_club) or public.can_manage_interclub(p_club))
    and e.date >= coalesce((select starts_on from s), public.brussels_today() - 200)
    and e.date <= coalesce((select ends_on from s), public.brussels_today() + 200)
  order by e.date, e.start_time
$$;
revoke execute on function public.interclub_season_matches(uuid) from public, anon;
grant execute on function public.interclub_season_matches(uuid) to authenticated;

notify pgrst, 'reload schema';
