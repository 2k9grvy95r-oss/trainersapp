-- Live (Nico, 2026-12-05): order the teams' next matches by match day (TabT WeekName).
-- Same as 20261205090000 plus next_week; the return type changes, so drop first.
drop function if exists public.live_teams();
create function public.live_teams()
returns table (club_name text, team text,
               last_event_id uuid, last_date date, last_opponent text, last_score text, last_won boolean,
               next_event_id uuid, next_date date, next_time time, next_opponent text, next_week text)
language sql stable security definer set search_path = public as $$
  with my_clubs as (
    select club_id from public.role_assignment
    where user_id = (select auth.uid()) and club_id is not null and public.in_range(valid_from, valid_to)
    union select club_id from public.player where user_id = (select auth.uid()) and active
    union select p.club_id from public.parent_child pc join public.player p on p.id = pc.player_id
          where pc.parent_id = (select auth.uid())
  ),
  ev as (
    select e.*, c.name as cname,
           case when e.is_home then e.home_team else e.away_team end as our_team,
           case when e.is_home then e.away_team else e.home_team end as their_team,
           -- "10-6" is home first; turn it around for away matches
           case when e.score ~ '^\d+\s*-\s*\d+' then
             case when e.is_home then regexp_replace(e.score, '^(\d+)\s*-\s*(\d+).*$', '\1-\2')
                  else regexp_replace(e.score, '^(\d+)\s*-\s*(\d+).*$', '\2-\1') end end as our_score
    from public.event e join public.club c on c.id = e.club_id
    where e.club_id in (select club_id from my_clubs) and e.kind = 'interclub' and e.is_home is not null
      and e.date > public.brussels_today() - 400
  ),
  last as (
    select distinct on (cname, our_team) * from ev
    where score is not null
    order by cname, our_team, date desc, start_time desc nulls last
  ),
  nxt as (
    select distinct on (cname, our_team) * from ev
    where score is null and date >= public.brussels_today()
      and not exists (select 1 from public.live_game g where g.event_id = ev.id and g.status = 'done')
    order by cname, our_team, date, start_time nulls last
  ),
  teams as (select distinct cname, our_team from ev)
  select t.cname, t.our_team,
         l.id, l.date, l.their_team, coalesce(l.our_score, l.score),
         case when l.our_score is null then null
              else split_part(l.our_score, '-', 1)::int > split_part(l.our_score, '-', 2)::int end,
         n.id, n.date, n.start_time, n.their_team, n.week_name
  from teams t
  left join last l on l.cname = t.cname and l.our_team = t.our_team
  left join nxt n on n.cname = t.cname and n.our_team = t.our_team
  order by n.date nulls last, n.start_time nulls last, t.cname, t.our_team
$$;
revoke execute on function public.live_teams() from public, anon;
grant execute on function public.live_teams() to authenticated;

notify pgrst, 'reload schema';
