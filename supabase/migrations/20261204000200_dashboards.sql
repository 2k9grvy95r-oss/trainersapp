-- Personal dashboard on the home screen (Nico, 2026-12-04): one large card with the key
-- numbers and an evolution line, small counters, and the latest match. All functions run
-- with the rights of the caller, so the database rules decide what is counted.

-- Start of the season a day falls in: seasons run from 1 July to 30 June.
create function public.season_start(p_day date default current_date) returns date
language sql immutable as $$
  select make_date(extract(year from p_day)::int - case when extract(month from p_day) < 7 then 1 else 0 end, 7, 1)
$$;

-- Player (or parent of the player): season numbers, form and the latest match.
create function public.player_dashboard(p_player uuid) returns jsonb
language plpgsql stable set search_path = public as $$
declare
  v_from date := public.season_start();
  v_last uuid;
begin
  if not coalesce(public.can_view_player_details(p_player), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select e.id into v_last
  from public.match m join public.event e on e.id = m.event_id
  where m.player_id = p_player
  order by e.date desc, e.created_at desc
  limit 1;

  return jsonb_build_object(
    'report', public.player_report(p_player, v_from, current_date),
    -- Results of this season, newest first (for the counters and the streak).
    'results', coalesce((
      select jsonb_agg(r.won order by r.date desc, r.created_at desc)
      from (
        select m.won, e.date, m.created_at
        from public.match m join public.event e on e.id = m.event_id
        where m.player_id = p_player and e.date >= v_from and m.won is not null
      ) r), '[]'),
    'last_event', (
      select jsonb_build_object(
        'id', e.id, 'name', e.name, 'date', e.date, 'kind', e.kind,
        'home_team', e.home_team, 'away_team', e.away_team, 'score', e.score,
        'matches', coalesce((
          select jsonb_agg(jsonb_build_object('id', m.id, 'opponent_name', m.opponent_name, 'opponent_ranking', m.opponent_ranking,
                                              'won', m.won, 'sets', m.sets) order by m.tabt_position nulls last, m.created_at)
          from public.match m where m.event_id = e.id and m.player_id = p_player), '[]'))
      from public.event e where e.id = v_last)
  );
end;
$$;

-- Trainer, head trainer, club manager: their groups (or the whole club for club roles).
-- p_club null = the groups the caller trains now.
create function public.staff_dashboard(p_club uuid default null) returns jsonb
language plpgsql stable set search_path = public as $$
declare
  v_month date := date_trunc('month', current_date)::date;
  v_prev date := (date_trunc('month', current_date) - interval '1 month')::date;
  v_groups uuid[];
begin
  if p_club is not null and (public.is_admin()
       or public.has_club_role(p_club, array['club_manager', 'head_trainer', 'coach']::public.app_role[])) then
    select array_agg(g.id) into v_groups
    from public.training_group g join public.season s on s.id = g.season_id
    where g.club_id = p_club and s.is_current;
  else
    select array_agg(distinct gt.group_id) into v_groups
    from public.group_trainer gt
    where gt.user_id = auth.uid() and public.in_range(gt.valid_from, gt.valid_to);
  end if;
  v_groups := coalesce(v_groups, '{}');

  return jsonb_build_object(
    'groups', cardinality(v_groups),
    'players', (select count(distinct gm.player_id) from public.group_member gm
                where gm.group_id = any (v_groups) and public.in_range(gm.valid_from, gm.valid_to)),
    -- Trainings this month and the month before.
    'trainings', (
      select jsonb_build_object(
        'given', count(*) filter (where t.date >= v_month and t.status = 'given'),
        'planned', count(*) filter (where t.date >= v_month and t.status in ('planned', 'draft')),
        'cancelled', count(*) filter (where t.date >= v_month and t.status = 'cancelled'),
        'given_before', count(*) filter (where t.date < v_month and t.status = 'given'))
      from public.training t
      where t.group_id = any (v_groups) and t.date >= v_prev
        and date_trunc('month', t.date) <= date_trunc('month', current_date)),
    -- Attendance this month and the month before.
    'attendance', (
      select jsonb_build_object(
        'now', round(100.0 * count(*) filter (where t.date >= v_month and a.status in ('present', 'late'))
                     / nullif(count(*) filter (where t.date >= v_month), 0)),
        'before', round(100.0 * count(*) filter (where t.date < v_month and a.status in ('present', 'late'))
                        / nullif(count(*) filter (where t.date < v_month), 0)))
      from public.attendance a join public.training t on t.id = a.training_id
      where t.group_id = any (v_groups) and t.date between v_prev and current_date),
    -- Given trainings this month with stars filled in.
    'rated', (
      select count(*) from public.training t
      where t.group_id = any (v_groups) and t.date >= v_month and t.status = 'given'
        and (exists (select 1 from public.player_aspect_rating r where r.training_id = t.id)
             or exists (select 1 from public.training_exercise te join public.player_exercise_rating r on r.training_exercise_id = te.id
                        join public.training_block b on b.id = te.block_id where b.training_id = t.id))),
    -- Attendance per week, last 12 weeks (evolution line).
    'weeks', coalesce((
      select jsonb_agg(jsonb_build_object('week', w.week, 'pct', w.pct) order by w.week)
      from (
        select to_char(date_trunc('week', t.date), 'YYYY-MM-DD') as week,
               round(100.0 * count(*) filter (where a.status in ('present', 'late')) / count(*)) as pct
        from public.attendance a join public.training t on t.id = a.training_id
        where t.group_id = any (v_groups) and t.date between current_date - 84 and current_date
        group by 1) w), '[]'),
    -- Per group this month.
    'per_group', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'pct', x.pct, 'trainings', x.n) order by x.name)
      from (
        select g.id, g.name,
               round(100.0 * count(a.*) filter (where a.status in ('present', 'late')) / nullif(count(a.*), 0)) as pct,
               count(distinct t.id) filter (where t.status = 'given') as n
        from public.training_group g
        left join public.training t on t.group_id = g.id and t.date between v_month and current_date
        left join public.attendance a on a.training_id = t.id
        where g.id = any (v_groups)
        group by g.id, g.name) x), '[]'),
    -- Players who missed most in the last 30 days (2 times or more).
    'missing', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'missed', x.missed) order by x.missed desc)
      from (
        select p.id, p.first_name || ' ' || p.last_name as name, count(*) as missed
        from public.attendance a join public.training t on t.id = a.training_id
        join public.player p on p.id = a.player_id
        where t.group_id = any (v_groups) and t.date between current_date - 30 and current_date
          and a.status in ('absent', 'excused', 'injured')
        group by p.id having count(*) >= 2
        order by count(*) desc limit 5) x), '[]')
  );
end;
$$;

revoke execute on function public.player_dashboard(uuid) from public, anon;
revoke execute on function public.staff_dashboard(uuid) from public, anon;
grant execute on function public.player_dashboard(uuid) to authenticated;
grant execute on function public.staff_dashboard(uuid) to authenticated;
