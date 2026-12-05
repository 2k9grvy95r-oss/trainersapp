-- Live (Nico, 2026-12-05): "je kan het detail van de wedstrijden niet zien". The live page of
-- a match now also lists the individual games with their result (from TabT or typed by the
-- coach), not only the games followed live, and says whether the full match page may be opened.

create or replace function public.live_event_info(p_event uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  e public.event;
  v_enter boolean;
begin
  select * into e from public.event where id = p_event;
  if e.id is null or not (public.can_follow_event(e.id)
      or exists (select 1 from public.live_game g where g.event_id = e.id and public.follows_selection_player(g.player_id))) then
    return null;
  end if;
  v_enter := public.can_enter_live(e.id, null);
  return jsonb_build_object(
    'id', e.id, 'kind', e.kind, 'name', e.name, 'date', e.date, 'start_time', e.start_time,
    'home_team', e.home_team, 'away_team', e.away_team, 'is_home', e.is_home, 'score', e.score,
    'division', e.division, 'location', e.location,
    'club_name', (select name from public.club where id = e.club_id),
    'following', exists (select 1 from public.live_follow f where f.event_id = e.id and f.user_id = (select auth.uid())),
    'can_enter', v_enter,
    'can_view', public.can_view_event(e.id),
    -- Individual games already known (TabT after the match, or typed by the coach), with the
    -- result per game: the detail of the match, also when nobody followed it live.
    'matches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'player_name', p.first_name || ' ' || p.last_name, 'ranking', p.ranking,
        'opponent_name', m.opponent_name, 'opponent_ranking', m.opponent_ranking,
        'sets', m.sets, 'set_score', m.set_score, 'won', m.won)
        order by m.tabt_position nulls last, m.created_at)
      from public.match m join public.player p on p.id = m.player_id
      where m.event_id = e.id and public.can_follow_event(e.id)), '[]'::jsonb),
    'games', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'player_id', g.player_id, 'player_name', p.first_name || ' ' || p.last_name,
        'ranking', p.ranking, 'opponent_name', g.opponent_name, 'table_no', g.table_no, 'sets', g.sets,
        'sets_us', g.sets_us, 'sets_them', g.sets_them, 'cur_us', g.cur_us, 'cur_them', g.cur_them,
        'status', g.status, 'updated_at', g.updated_at,
        'can_enter', public.can_enter_live(e.id, g.player_id)) order by g.status desc, g.table_no nulls last, g.created_at)
      from public.live_game g join public.player p on p.id = g.player_id
      where g.event_id = e.id
        and (public.can_follow_event(e.id) or public.follows_selection_player(g.player_id))), '[]'::jsonb),
    'players', case when v_enter then coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.first_name || ' ' || p.last_name, 'ranking', p.ranking,
        'in_event', ep.player_id is not null) order by ep.player_id is null, p.last_name, p.first_name)
      from public.player p
      left join public.event_player ep on ep.event_id = e.id and ep.player_id = p.id
      where p.club_id = e.club_id and (p.active or ep.player_id is not null)), '[]'::jsonb) else '[]'::jsonb end,
    'opponents', case when v_enter then coalesce((
      select jsonb_agg(jsonb_build_object('name', o.name, 'ranking', o.ranking) order by o.appearances desc, o.name)
      from public.event_opponent o where o.event_id = e.id and o.name is not null), '[]'::jsonb) else '[]'::jsonb end
  );
end;
$$;

-- Next match per team (Nico, 2026-12-05): on the LIVE screen every team of the own club(s)
-- shows its next interclub match with date and time, ready to follow. Teams come from the
-- TabT calendar (our side is the home team when is_home, else the away team).
create or replace function public.live_next_matches()
returns table (event_id uuid, date date, start_time time, club_name text, team text, home_team text,
               away_team text, division text, location text)
language sql stable security definer set search_path = public as $$
  with my_clubs as (
    select club_id from public.role_assignment
    where user_id = (select auth.uid()) and club_id is not null and public.in_range(valid_from, valid_to)
    union select club_id from public.player where user_id = (select auth.uid()) and active
    union select p.club_id from public.parent_child pc join public.player p on p.id = pc.player_id
          where pc.parent_id = (select auth.uid())
  )
  select * from (
    select distinct on (e.club_id, case when e.is_home then e.home_team else e.away_team end)
           e.id as eid, e.date as edate, e.start_time as etime, c.name as cname,
           case when e.is_home then e.home_team else e.away_team end as eteam,
           e.home_team as ehome, e.away_team as eaway, e.division as ediv, e.location as eloc
    from public.event e
    join public.club c on c.id = e.club_id
    where e.club_id in (select club_id from my_clubs)
      and e.kind = 'interclub' and e.is_home is not null
      and e.date > public.brussels_today()
    order by e.club_id, case when e.is_home then e.home_team else e.away_team end, e.date, e.start_time
  ) x
  order by x.edate, x.etime nulls last, x.eteam
$$;
revoke execute on function public.live_next_matches() from public, anon;
grant execute on function public.live_next_matches() to authenticated;
