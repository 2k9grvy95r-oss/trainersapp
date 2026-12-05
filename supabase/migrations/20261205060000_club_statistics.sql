-- Club statistics (Nico, 2026-12-05): every statistic of one club on one page, with what a
-- role may see:
--   full    admin, club manager, head trainer: everything with names
--   trainer trainer of the club: names only for players of the own groups, totals for the rest
--   coach   coach of the club: names in interclub, tournaments and rankings, totals elsewhere
--   region  provincial roles, technical directors: totals only (no names)
--   member  player, parent, sparring: totals, the own player(s), and ranked lists (top 10) with
--           names in interclub, tournaments and rankings (Nico, 2026-12-05: option C). A minor is
--           only named there with an active parental consent for performance tracking.
-- Averages for levels without names need at least 5 players (they could point to one child).
-- Internal notes are never part of statistics. Runs as definer; the level decides the output.

create or replace function public.club_stats_level(p_club uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when public.is_admin() or public.has_club_role(p_club, array['club_manager', 'head_trainer']::public.app_role[]) then 'full'
    when public.has_club_role(p_club, array['trainer']::public.app_role[]) then 'trainer'
    when public.has_club_role(p_club, array['coach']::public.app_role[]) then 'coach'
    when public.has_regional_access_to_club(p_club) then 'region'
    when public.is_club_member(p_club) then 'member'
  end
$$;
revoke execute on function public.club_stats_level(uuid) from public, anon;
grant execute on function public.club_stats_level(uuid) to authenticated;

create or replace function public.club_statistics(p_club uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_level text := public.club_stats_level(p_club);
  v_uid uuid := auth.uid();
  v_named uuid[];          -- players whose name may be shown in every block
  v_named_matches uuid[];  -- players whose name may be shown in interclub, tournaments, rankings
  v_me uuid[];             -- the caller's own player(s): as player or as parent/guardian
  v_season integer := extract(year from public.season_start(p_to))::int - 1999;
  v_players integer;
  v_avg_ok boolean;
begin
  if v_level is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_to < p_from or p_to - p_from > 3700 then
    raise exception 'invalid period' using errcode = '22023';
  end if;

  select count(*) into v_players from public.player where club_id = p_club and active;
  v_avg_ok := v_level in ('full', 'trainer', 'coach') or v_players >= 5;

  v_named := case v_level
    when 'full' then (select array_agg(id) from public.player where club_id = p_club)
    when 'trainer' then (select array_agg(distinct gm.player_id)
                         from public.group_member gm join public.training_group g on g.id = gm.group_id
                         where g.club_id = p_club and public.is_group_trainer(g.id)
                           and gm.valid_from <= p_to and coalesce(gm.valid_to, p_to) >= p_from)
    else '{}'::uuid[] end;
  v_named := coalesce(v_named, '{}');
  v_named_matches := case v_level
    when 'coach' then (select array_agg(id) from public.player where club_id = p_club)
    when 'member' then (select array_agg(p.id) from public.player p
                        where p.club_id = p_club and (not public.is_minor(p.id) or exists (
                          select 1 from public.current_consent c
                          where c.player_id = p.id and c.consent_type = 'performance_tracking' and c.active)))
    else v_named end;
  v_named_matches := coalesce(v_named_matches, '{}');
  v_me := coalesce((
    select array_agg(distinct p.id) from public.player p
    where p.club_id = p_club and (p.user_id = v_uid
      or exists (select 1 from public.parent_child pc where pc.player_id = p.id and pc.parent_id = v_uid)
      or exists (select 1 from public.guardian gd where gd.player_id = p.id and gd.user_id = v_uid))), '{}');

  return (
    with pl as (
      select p.*, extract(year from age(p_to, p.birth_date))::int as age,
             public.ranking_value(p.ranking) as rv,
             (p.id = any(v_named)) as named, (p.id = any(v_named_matches)) as named_m, (p.id = any(v_me)) as me
      from public.player p where p.club_id = p_club and p.active
    ),
    att as (
      select a.player_id, a.status, t.date, t.group_id
      from public.attendance a join public.training t on t.id = a.training_id
      join public.training_group g on g.id = t.group_id
      where g.club_id = p_club and t.date between p_from and p_to
    ),
    games as (
      select m.id, m.player_id, m.won, m.sets, m.opponent_ranking, e.id as event_id, e.kind, e.date, e.is_home,
             e.division, public.event_own_team(e) as team, e.score,
             public.ranking_value(m.opponent_ranking) as opp_value,
             (select count(*) from unnest(m.sets) s where s ~ '^[0-9]+-[0-9]+$' and split_part(s, '-', 1)::int > split_part(s, '-', 2)::int) as sw,
             (select count(*) from unnest(m.sets) s where s ~ '^[0-9]+-[0-9]+$' and split_part(s, '-', 1)::int < split_part(s, '-', 2)::int) as sl
      from public.match m
      join public.event e on e.id = m.event_id
      where e.club_id = p_club and e.date between p_from and p_to and m.won is not null
    ),
    stars as (
      select r.player_id, r.stars from public.player_exercise_rating r
      join public.training_exercise te on te.id = r.training_exercise_id
      join public.training_block b on b.id = te.block_id
      join public.training t on t.id = b.training_id
      join public.training_group g on g.id = t.group_id
      where g.club_id = p_club and t.date between p_from and p_to
    ),
    rk as (
      select distinct on (r.player_id, r.season) r.player_id, r.season, r.ranking, public.ranking_value(r.ranking) as v
      from public.player_ranking r join pl on pl.id = r.player_id
      where r.season in (v_season, v_season - 1)
      order by r.player_id, r.season, r.first_seen desc
    )
    select jsonb_build_object(
      'level', v_level,
      'period', jsonb_build_object('from', p_from, 'to', p_to),
      'club', (select name from public.club where id = p_club),
      'averages_hidden', not v_avg_ok,

      -- 1. Members and use of the app.
      'members', jsonb_build_object(
        'players', (select count(*) from pl),
        'new', (select count(*) from pl where created_at::date between p_from and p_to),
        'with_login', (select count(*) from pl where user_id is not null
                         or exists (select 1 from public.parent_child pc where pc.player_id = pl.id)),
        'active', (select count(distinct player_id) from att where status in ('present', 'late')),
        'left_handed', (select count(*) from pl where left_handed),
        'no_birth_date', (select count(*) from pl where birth_date is null),
        'ages', coalesce((
          select jsonb_agg(jsonb_build_object('group', x.grp, 'count', x.n) order by x.o)
          from (select case when age is null then '?' when age < 10 then '-10' when age < 12 then '10-11'
                            when age < 14 then '12-13' when age < 16 then '14-15' when age < 19 then '16-18'
                            when age < 40 then '19-39' else '40+' end as grp,
                       min(coalesce(age, 999)) as o, count(*) as n
                from pl group by 1) x), '[]'),
        'rankings', coalesce((
          select jsonb_agg(jsonb_build_object('letter', x.l, 'count', x.n) order by x.o)
          from (select coalesce(nullif(left(upper(btrim(ranking)), 1), ''), '?') as l, min(coalesce(rv, 999)) as o, count(*) as n
                from pl group by 1) x), '[]')),

      -- 2. Training.
      'training', jsonb_build_object(
        'given', (select count(*) from public.training t join public.training_group g on g.id = t.group_id
                  where g.club_id = p_club and t.status = 'given' and t.date between p_from and p_to),
        'cancelled', (select count(*) from public.training t join public.training_group g on g.id = t.group_id
                      where g.club_id = p_club and t.status = 'cancelled' and t.date between p_from and p_to),
        'attendance', (select round(100.0 * count(*) filter (where status in ('present', 'late')) / nullif(count(*), 0)) from att),
        'me_attendance', (select round(100.0 * count(*) filter (where status in ('present', 'late')) / nullif(count(*), 0))
                          from att where player_id = any(v_me)),
        'per_month', coalesce((
          select jsonb_agg(jsonb_build_object('month', x.m, 'pct', x.p, 'count', x.n) order by x.m)
          from (select date_trunc('month', date)::date as m, count(*) as n,
                       round(100.0 * count(*) filter (where status in ('present', 'late')) / nullif(count(*), 0)) as p
                from att group by 1) x), '[]'),
        'per_group', coalesce((
          select jsonb_agg(jsonb_build_object('name', x.name, 'pct', x.p, 'players', x.pl) order by x.name)
          from (select g.name, round(100.0 * count(*) filter (where a.status in ('present', 'late')) / nullif(count(*), 0)) as p,
                       count(distinct a.player_id) as pl
                from att a join public.training_group g on g.id = a.group_id group by g.id) x), '[]'),
        'themes', coalesce((
          select jsonb_agg(jsonb_build_object('code', x.code, 'name_nl', x.name_nl, 'name_fr', x.name_fr, 'name_en', x.name_en, 'minutes', x.minutes)
                           order by x.minutes desc)
          from (select th.code, th.name_nl, th.name_fr, th.name_en, sum(coalesce(te.duration_min, b.end_min - b.start_min)) as minutes
                from public.training t join public.training_group g on g.id = t.group_id
                join public.training_block b on b.training_id = t.id
                join public.training_exercise te on te.block_id = b.id
                join public.exercise_theme et on et.exercise_id = te.exercise_id
                join public.theme th on th.id = et.theme_id
                where g.club_id = p_club and t.status = 'given' and t.date between p_from and p_to
                group by th.id limit 12) x), '[]'),
        'exercises', coalesce((
          select jsonb_agg(jsonb_build_object('id', x.id, 'number', x.number, 'variant', x.variant, 'title', x.title,
                                              'used', x.used, 'avg', case when v_avg_ok then x.avg end) order by x.used desc)
          from (select e.id, e.number, e.variant, e.title, count(distinct te.id) as used, round(avg(r.stars), 1) as avg
                from public.training t join public.training_group g on g.id = t.group_id
                join public.training_block b on b.training_id = t.id
                join public.training_exercise te on te.block_id = b.id
                join public.exercise e on e.id = te.exercise_id
                left join public.player_exercise_rating r on r.training_exercise_id = te.id
                where g.club_id = p_club and t.date between p_from and p_to
                group by e.id order by count(distinct te.id) desc limit 10) x), '[]'),
        -- Per player (names only where allowed; the own player always).
        'players', coalesce((
          select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'me', x.me, 'pct', x.pct, 'total', x.total, 'avg', x.avg)
                           order by x.name)
          from (select pl.id, pl.last_name || ' ' || pl.first_name as name, pl.me,
                       (select count(*) from att where att.player_id = pl.id) as total,
                       (select round(100.0 * count(*) filter (where status in ('present', 'late')) / nullif(count(*), 0)) from att where att.player_id = pl.id) as pct,
                       (select round(avg(stars), 1) from stars where stars.player_id = pl.id) as avg
                from pl where pl.named or pl.me) x where x.total > 0), '[]')),

      -- 3. Interclub.
      'interclub', jsonb_build_object(
        'games', (select count(*) from games where kind = 'interclub'),
        'won', (select count(*) from games where kind = 'interclub' and won),
        'teams', coalesce((
          select jsonb_agg(jsonb_build_object('team', x.team, 'division', x.division, 'won', x.w, 'drawn', x.d, 'lost', x.l) order by x.team)
          from (select coalesce(e.team, '?') as team, max(e.division) as division,
                       count(*) filter (where e.us > e.them) as w, count(*) filter (where e.us = e.them) as d,
                       count(*) filter (where e.us < e.them) as l
                from (select public.event_own_team(ev) as team, ev.division,
                             case when ev.is_home then split_part(ev.score, '-', 1) else split_part(ev.score, '-', 2) end::int as us,
                             case when ev.is_home then split_part(ev.score, '-', 2) else split_part(ev.score, '-', 1) end::int as them
                      from public.event ev
                      where ev.club_id = p_club and ev.kind = 'interclub' and ev.date between p_from and p_to
                        and ev.is_home is not null and ev.score ~ '^[0-9]+-[0-9]+$') e
                group by 1) x), '[]'),
        'scores', coalesce((
          select jsonb_agg(jsonb_build_object('score', x.s, 'won', x.won, 'count', x.n) order by x.won desc, x.s desc)
          from (select sw || '-' || sl as s, won, count(*) as n from games where kind = 'interclub' and sw + sl > 0
                group by sw, sl, won) x), '[]'),
        'per_ranking', coalesce((
          select jsonb_agg(jsonb_build_object('ranking', x.r, 'played', x.n, 'won', x.w) order by x.v nulls last)
          from (select coalesce(upper(btrim(opponent_ranking)), '?') as r, min(opp_value) as v, count(*) as n, count(*) filter (where won) as w
                from games where kind = 'interclub' group by 1) x), '[]'),
        'home', (select jsonb_build_object('played', count(*), 'won', count(*) filter (where won)) from games where kind = 'interclub' and is_home),
        'away', (select jsonb_build_object('played', count(*), 'won', count(*) filter (where won)) from games where kind = 'interclub' and not is_home),
        'players', coalesce((
          select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'me', x.me, 'ranking', x.ranking, 'played', x.n, 'won', x.w)
                           order by x.w::numeric / x.n desc, x.n desc)
          from (select y.*, row_number() over (order by (y.n >= 3) desc, y.w::numeric / y.n desc, y.n desc) as pos
                from (select pl.id, pl.last_name || ' ' || pl.first_name as name, pl.me, pl.named_m, pl.ranking,
                             count(*) as n, count(*) filter (where g.won) as w
                      from games g join pl on pl.id = g.player_id
                      where g.kind = 'interclub'
                      group by pl.id, pl.last_name, pl.first_name, pl.me, pl.named_m, pl.ranking) y) x
          where x.me or (x.named_m and (v_level <> 'member' or (x.pos <= 10 and x.n >= 3)))), '[]')),

      -- 4. Tournaments (Belgium and abroad).
      'tournaments', jsonb_build_object(
        'events', (select count(*) from public.event e where e.club_id = p_club and e.kind in ('tournament', 'abroad') and e.date between p_from and p_to),
        'participants', (select count(distinct ep.player_id) from public.event_player ep join public.event e on e.id = ep.event_id
                         where e.club_id = p_club and e.kind in ('tournament', 'abroad') and e.date between p_from and p_to),
        'games', (select count(*) from games where kind <> 'interclub'),
        'won', (select count(*) from games where kind <> 'interclub' and won),
        'countries', coalesce((
          select jsonb_agg(jsonb_build_object('country', x.c, 'events', x.n) order by x.n desc)
          from (select e.country as c, count(*) as n from public.event e
                where e.club_id = p_club and e.country is not null and e.date between p_from and p_to group by 1) x), '[]'),
        'placings', coalesce((
          select jsonb_agg(jsonb_build_object('player', x.name, 'me', x.me, 'event', x.event, 'date', x.date, 'event_id', x.event_id,
                                              'country', x.country, 'result', x.final_result) order by x.date desc)
          from (select pl.last_name || ' ' || pl.first_name as name, pl.me, e.name as event, e.date, e.id as event_id, e.country, ep.final_result
                from public.event_player ep join public.event e on e.id = ep.event_id join pl on pl.id = ep.player_id
                where e.club_id = p_club and e.kind in ('tournament', 'abroad') and e.date between p_from and p_to
                  and ep.final_result is not null and (pl.named_m or pl.me)
                order by e.date desc limit 30) x), '[]')),

      -- 5. Rankings: this TabT season against the previous one.
      'rankings', jsonb_build_object(
        'season', v_season,
        'up', (select count(*) from rk a join rk b on b.player_id = a.player_id and b.season = v_season - 1
               where a.season = v_season and a.v < b.v),
        'down', (select count(*) from rk a join rk b on b.player_id = a.player_id and b.season = v_season - 1
                 where a.season = v_season and a.v > b.v),
        'same', (select count(*) from rk a join rk b on b.player_id = a.player_id and b.season = v_season - 1
                 where a.season = v_season and a.v = b.v),
        'distribution', coalesce((
          select jsonb_agg(jsonb_build_object('letter', x.l, 'now', x.now, 'before', x.before) order by x.l)
          from (select left(upper(ranking), 1) as l, count(*) filter (where season = v_season) as now,
                       count(*) filter (where season = v_season - 1) as before
                from rk group by 1) x), '[]'),
        'movers', coalesce((
          select jsonb_agg(jsonb_build_object('name', x.name, 'me', x.me, 'from', x.r_from, 'to', x.r_to, 'steps', x.steps) order by x.steps desc, x.name)
          from (select pl.last_name || ' ' || pl.first_name as name, pl.me, b.ranking as r_from, a.ranking as r_to, b.v - a.v as steps
                from rk a join rk b on b.player_id = a.player_id and b.season = v_season - 1 join pl on pl.id = a.player_id
                where a.season = v_season and a.v <> b.v and (pl.named_m or pl.me)
                order by b.v - a.v desc limit case when v_level = 'member' then 10 end) x), '[]')),

      -- 6. Development: stars per part, personal goals, work points from tagged matches.
      'development', jsonb_build_object(
        'technique', case when v_avg_ok then (select round(avg(stars), 1) from stars) end,
        'aspects', case when v_avg_ok then coalesce((
          select jsonb_object_agg(x.aspect, x.avg)
          from (select r.aspect::text as aspect, round(avg(r.stars), 1) as avg
                from public.player_aspect_rating r join pl on pl.id = r.player_id
                where r.rated_on between p_from and p_to group by r.aspect) x), '{}') end,
        'me_technique', (select round(avg(stars), 1) from stars where player_id = any(v_me)),
        'goals', (select jsonb_build_object(
                    'open', count(*) filter (where status = 'open'),
                    'achieved', count(*) filter (where status = 'achieved' and closed_at::date between p_from and p_to),
                    'dropped', count(*) filter (where status = 'dropped' and closed_at::date between p_from and p_to))
                  from public.player_goal g join pl on pl.id = g.player_id),
        'work_points', coalesce((
          select jsonb_agg(jsonb_build_object('stroke', x.stroke, 'points', x.n, 'errors', x.err) order by x.err desc)
          from (select mp.stroke, count(*) as n, count(*) filter (where mp.outcome in ('error_net', 'error_out', 'lost')) as err
                from public.match_point mp join games g on g.id = mp.match_id
                group by mp.stroke order by 3 desc limit 6) x), '[]')),

      -- 7. Trainers (club manager and head trainer only).
      'trainers', case when v_level = 'full' then coalesce((
          select jsonb_agg(jsonb_build_object('name', x.name, 'given', x.given, 'rated', x.rated, 'attendance', x.att) order by x.name)
          from (select coalesce(pr.full_name, pr.email) as name,
                       count(*) filter (where t.status = 'given') as given,
                       count(*) filter (where t.status = 'given' and exists (
                         select 1 from public.player_exercise_rating r join public.training_exercise te on te.id = r.training_exercise_id
                         join public.training_block b on b.id = te.block_id where b.training_id = t.id)) as rated,
                       (select round(100.0 * count(*) filter (where a.status in ('present', 'late')) / nullif(count(*), 0))
                          from public.attendance a join public.training t2 on t2.id = a.training_id
                          join public.training_group g2 on g2.id = t2.group_id
                          where t2.trainer_id = pr.id and g2.club_id = p_club and t2.date between p_from and p_to) as att
                from public.training t join public.training_group g on g.id = t.group_id
                join public.profile pr on pr.id = t.trainer_id
                where g.club_id = p_club and t.date between p_from and p_to
                group by pr.id) x), '[]') end,

      -- 8. Live: games followed point by point.
      'live', jsonb_build_object(
        'games', (select count(*) from public.live_game lg join public.event e on e.id = lg.event_id
                  where e.club_id = p_club and e.date between p_from and p_to),
        'followers', (select count(distinct lf.user_id) from public.live_follow lf join public.event e on e.id = lf.event_id
                      where e.club_id = p_club and e.date between p_from and p_to))
    )
  );
end;
$$;
revoke execute on function public.club_statistics(uuid, date, date) from public, anon;
grant execute on function public.club_statistics(uuid, date, date) to authenticated;

-- Excel export of one block of the club statistics: logged in the audit log.
create or replace function public.log_club_stats_export(p_club uuid, p_part text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_part not in ('members', 'training', 'interclub', 'tournaments', 'rankings', 'development', 'trainers', 'live')
     or public.club_stats_level(p_club) is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform public.write_audit('EXPORT_REPORT', null,
    jsonb_build_object('kind', 'club_statistics', 'id', p_club, 'part', p_part,
                       'club', (select name from public.club where id = p_club)));
end;
$$;
revoke execute on function public.log_club_stats_export(uuid, text) from public, anon;
grant execute on function public.log_club_stats_export(uuid, text) to authenticated;
