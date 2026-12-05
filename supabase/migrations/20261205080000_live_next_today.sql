-- Live (Nico, 2026-12-05 "de toekomstige ontmoeting staat er nog niet"): the next match per
-- team also counts a match of today that has not started yet, so today's team match shows
-- up as the next one. Reload the API schema cache so the function is found at once.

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
      and e.date >= public.brussels_today()
      -- today's match counts until it has started (a live game) or has a result
      and e.score is null
      and not exists (select 1 from public.live_game g where g.event_id = e.id)
    order by e.club_id, case when e.is_home then e.home_team else e.away_team end, e.date, e.start_time
  ) x
  order by x.edate, x.etime nulls last, x.eteam
$$;

notify pgrst, 'reload schema';
