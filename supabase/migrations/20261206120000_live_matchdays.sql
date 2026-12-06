-- Live (Nico, 2026-12-06): "eerst de huidige speeldag in live weergave, daaronder de vorige
-- speeldag met uitslag (detail aanklikbaar) en de volgende speeldag". A match day is a calendar
-- week (Monday-Sunday): youth and adult divisions number their weeks differently, but play the
-- same weekend. Per own club: the interclub matches of this week, of the last earlier week with
-- matches and of the first later week with matches. Score and teams are seen from our side.
create or replace function public.live_matchdays()
returns table (slot text, club_name text, event_id uuid, week_name text, date date, start_time time,
               our_team text, their_team text, is_home boolean, score text, won boolean,
               games_live int, games_won int, games_lost int)
language sql stable security definer set search_path = public as $$
  with my_clubs as (
    select club_id from public.role_assignment
    where user_id = (select auth.uid()) and club_id is not null and public.in_range(valid_from, valid_to)
    union select club_id from public.player where user_id = (select auth.uid()) and active
    union select p.club_id from public.parent_child pc join public.player p on p.id = pc.player_id
          where pc.parent_id = (select auth.uid())
  ),
  wk as (select date_trunc('week', public.brussels_today())::date as w0),
  ev as (
    select e.*, c.name as cname, date_trunc('week', e.date)::date as w
    from public.event e join public.club c on c.id = e.club_id
    where e.club_id in (select club_id from my_clubs) and e.kind = 'interclub' and e.is_home is not null
      and e.home_team is not null and e.away_team is not null
      and e.date between public.brussels_today() - 300 and public.brussels_today() + 300
  ),
  slots as (
    select e.club_id, (select w0 from wk) as w, 'current'::text as slot from (select distinct club_id from ev) e
    union all
    select club_id, max(w), 'previous' from ev where w < (select w0 from wk) group by club_id
    union all
    select club_id, min(w), 'next' from ev where w > (select w0 from wk) group by club_id
  )
  select s.slot, e.cname, e.id, e.week_name, e.date, e.start_time,
         case when e.is_home then e.home_team else e.away_team end,
         case when e.is_home then e.away_team else e.home_team end,
         e.is_home,
         case when e.score ~ '^\d+\s*-\s*\d+' then
           case when e.is_home then regexp_replace(e.score, '^(\d+)\s*-\s*(\d+).*$', '\1-\2')
                else regexp_replace(e.score, '^(\d+)\s*-\s*(\d+).*$', '\2-\1') end end,
         case when e.score ~ '^\d+\s*-\s*\d+'
                   and substring(e.score from '^(\d+)')::int <> substring(e.score from '^\d+\s*-\s*(\d+)')::int then
           (substring(e.score from '^(\d+)')::int > substring(e.score from '^\d+\s*-\s*(\d+)')::int) = e.is_home end,
         (select count(*) from public.live_game g where g.event_id = e.id and g.status = 'live')::int,
         (select count(*) from public.live_game g where g.event_id = e.id and g.status = 'done' and g.sets_us > g.sets_them)::int,
         (select count(*) from public.live_game g where g.event_id = e.id and g.status = 'done' and g.sets_us < g.sets_them)::int
  from slots s join ev e on e.club_id = s.club_id and e.w = s.w
  order by case s.slot when 'current' then 0 when 'previous' then 1 else 2 end, e.date, e.start_time nulls last,
           case when e.is_home then e.home_team else e.away_team end
$$;
revoke execute on function public.live_matchdays() from public, anon;
grant execute on function public.live_matchdays() to authenticated;

notify pgrst, 'reload schema';
