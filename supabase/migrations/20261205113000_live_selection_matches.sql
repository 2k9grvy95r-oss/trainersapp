-- Live (Nico, 2026-12-05): a provincial trainer did not see the matches of his selection
-- players, because the selection list only showed games someone typed in live. Now also the
-- official results (TabT/coach, match table) of the last 3 days and each player's next match
-- (next match of the team the player last played for).
create or replace function public.live_selection_matches()
returns table (group_name text, player_id uuid, player_name text, club_name text, kind text,
               event_id uuid, date date, start_time time, title text, won int, lost int)
language sql stable security definer set search_path = public as $$
  with sel as (
    select distinct on (p.id) p.id, p.first_name || ' ' || p.last_name as pname, p.club_id, c.name as cname, tg.name as gname
    from public.group_member gm
    join public.training_group tg on tg.id = gm.group_id and (tg.province_id is not null or tg.wing_id is not null)
    join public.season s on s.id = tg.season_id and s.is_current
    join public.player p on p.id = gm.player_id
    join public.club c on c.id = p.club_id
    where public.in_range(gm.valid_from, gm.valid_to) and public.follows_selection_player(p.id)
    order by p.id, tg.name
  ),
  played as (
    select s.gname, s.id as pid, s.pname, s.cname, 'played'::text as kind, e.id as eid, e.date as d, e.start_time as t,
           case when e.kind = 'interclub' and e.is_home is not null
                then (case when e.is_home then e.home_team else e.away_team end) || ' – '
                     || (case when e.is_home then e.away_team else e.home_team end)
                else e.name end as title,
           count(*) filter (where m.won)::int as w, count(*) filter (where m.won = false)::int as l
    from sel s
    join public.match m on m.player_id = s.id
    join public.event e on e.id = m.event_id
    where e.date between public.brussels_today() - 3 and public.brussels_today()
    group by s.gname, s.id, s.pname, s.cname, e.id
  ),
  last_team as (
    select distinct on (s.id) s.id as pid, e.club_id,
           case when e.is_home then e.home_team else e.away_team end as team
    from sel s
    join public.match m on m.player_id = s.id
    join public.event e on e.id = m.event_id and e.kind = 'interclub' and e.is_home is not null
    where e.date > public.brussels_today() - 300
    order by s.id, e.date desc
  ),
  nxt as (
    select distinct on (s.id) s.gname, s.id as pid, s.pname, s.cname, 'next'::text as kind, e.id as eid, e.date as d,
           e.start_time as t,
           (case when e.is_home then e.home_team else e.away_team end) || ' – '
             || (case when e.is_home then e.away_team else e.home_team end) as title,
           null::int as w, null::int as l
    from sel s
    join last_team lt on lt.pid = s.id
    join public.event e on e.club_id = lt.club_id and e.kind = 'interclub' and e.score is null
      and e.date >= public.brussels_today()
      and lt.team = case when e.is_home then e.home_team else e.away_team end
    where not exists (select 1 from played p where p.pid = s.id and p.eid = e.id)
    order by s.id, e.date, e.start_time nulls last
  )
  select * from (select * from played union all select * from nxt) x
  order by x.gname, x.pname, x.kind desc, x.d desc
$$;
revoke execute on function public.live_selection_matches() from public, anon;
grant execute on function public.live_selection_matches() to authenticated;

-- The match detail is open to selection staff for matches of the clubs of their players.
create or replace function public.can_follow_event(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.event e
    where e.id = p_event and (public.is_admin() or public.is_club_member(e.club_id) or public.can_view_event(e.id)
      or exists (select 1 from public.player p where p.club_id = e.club_id and p.active
                 and public.follows_selection_player(p.id)))
  )
$$;

notify pgrst, 'reload schema';
