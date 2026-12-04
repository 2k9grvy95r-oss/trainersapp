-- Reporting, step 2: group report and training overview for trainers and head trainers.
-- Only for those who plan the group (its trainers, head trainer, club manager, admin).
-- Runs with the rights of the caller: the database rules decide what is counted.

create function public.group_report(p_group uuid, p_from date, p_to date) returns jsonb
language plpgsql stable set search_path = public as $$
declare
  v_days integer := greatest(p_to - p_from + 1, 1);
  v_prev_from date := p_from - v_days;
begin
  if p_to < p_from or v_days > 3700 then
    raise exception 'invalid period' using errcode = '22023';
  end if;
  if not coalesce(public.can_plan_group(p_group), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'period', jsonb_build_object('from', p_from, 'to', p_to, 'prev_from', v_prev_from, 'prev_to', p_from - 1),

    'attendance', (
      select jsonb_build_object(
        'now', round(100.0 * count(*) filter (where t.date >= p_from and a.status in ('present', 'late'))
                     / nullif(count(*) filter (where t.date >= p_from), 0)),
        'before', round(100.0 * count(*) filter (where t.date < p_from and a.status in ('present', 'late'))
                        / nullif(count(*) filter (where t.date < p_from), 0)))
      from public.attendance a join public.training t on t.id = a.training_id
      where t.group_id = p_group and t.date between v_prev_from and p_to),

    -- Every training in the period: who gave it, attendance, stars, minutes on cards.
    'trainings', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'date', x.date, 'status', x.status, 'trainer', x.trainer,
                                          'present', x.present, 'total', x.total, 'avg', x.avg, 'exercises', x.exercises)
                       order by x.date desc)
      from (
        select t.id, t.date, t.status, pr.full_name as trainer,
               (select count(*) from public.attendance a where a.training_id = t.id and a.status in ('present', 'late')) as present,
               (select count(*) from public.attendance a where a.training_id = t.id) as total,
               (select round(avg(r.stars), 1) from public.player_exercise_rating r
                join public.training_exercise te on te.id = r.training_exercise_id
                join public.training_block b on b.id = te.block_id where b.training_id = t.id) as avg,
               (select count(*) from public.training_exercise te join public.training_block b on b.id = te.block_id
                where b.training_id = t.id and te.exercise_id is not null) as exercises
        from public.training t left join public.profile pr on pr.id = t.trainer_id
        where t.group_id = p_group and t.date between p_from and p_to) x), '[]'),

    -- Every player of the group: attendance, average stars and current run of missed trainings.
    'players', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'total', x.total, 'attended', x.attended,
                                          'excused', x.excused, 'absent', x.absent, 'injured', x.injured,
                                          'pct', round(100.0 * x.attended / nullif(x.total, 0)), 'avg', x.avg, 'missed_run', x.missed_run)
                       order by x.name)
      from (
        select p.id, p.last_name || ' ' || p.first_name as name,
               count(a.*) as total,
               count(a.*) filter (where a.status in ('present', 'late')) as attended,
               count(a.*) filter (where a.status = 'excused') as excused,
               count(a.*) filter (where a.status = 'absent') as absent,
               count(a.*) filter (where a.status = 'injured') as injured,
               (select round(avg(s.stars), 1) from public.player_report_scores(p.id, p_from, p_to) s) as avg,
               (select count(*) from (
                  select a2.status, row_number() over (order by t2.date desc) as rn,
                         count(*) filter (where a2.status in ('present', 'late')) over (order by t2.date desc) as seen
                  from public.attendance a2 join public.training t2 on t2.id = a2.training_id
                  where a2.player_id = p.id and t2.group_id = p_group and t2.date <= p_to) r
                where r.seen = 0) as missed_run
        from public.group_member gm
        join public.player p on p.id = gm.player_id
        left join (public.attendance a join public.training t on t.id = a.training_id and t.group_id = p_group
                   and t.date between p_from and p_to) on a.player_id = p.id
        where gm.group_id = p_group and coalesce(gm.valid_to, p_to) >= p_from and gm.valid_from <= p_to
        group by p.id) x), '[]'),

    -- Themes and minutes trained (given trainings).
    'themes', coalesce((
      select jsonb_agg(jsonb_build_object('code', x.code, 'name_nl', x.name_nl, 'name_fr', x.name_fr, 'name_en', x.name_en,
                                          'minutes', x.minutes, 'count', x.n) order by x.minutes desc)
      from (
        select th.code, th.name_nl, th.name_fr, th.name_en,
               sum(coalesce(te.duration_min, b.end_min - b.start_min)) as minutes, count(*) as n
        from public.training t
        join public.training_block b on b.training_id = t.id
        join public.training_exercise te on te.block_id = b.id
        join public.exercise_theme et on et.exercise_id = te.exercise_id
        join public.theme th on th.id = et.theme_id
        where t.group_id = p_group and t.status = 'given' and t.date between p_from and p_to
        group by th.id) x), '[]'),

    -- Exercises used, with average stars of the players and the trainers' difficulty feedback.
    'exercises', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'number', x.number, 'variant', x.variant, 'title', x.title,
                                          'used', x.used, 'avg', x.avg, 'ratings', x.ratings, 'too_hard', x.too_hard, 'too_easy', x.too_easy)
                       order by x.used desc, x.avg nulls last)
      from (
        select e.id, e.number, e.variant, e.title, count(distinct te.id) as used,
               round(avg(r.stars), 1) as avg, count(r.*) as ratings,
               (select count(*) from public.exercise_rating er join public.training_exercise te2 on te2.id = er.training_exercise_id
                join public.training_block b2 on b2.id = te2.block_id join public.training t2 on t2.id = b2.training_id
                where te2.exercise_id = e.id and t2.group_id = p_group and t2.date between p_from and p_to
                  and er.difficulty = 'too_hard') as too_hard,
               (select count(*) from public.exercise_rating er join public.training_exercise te2 on te2.id = er.training_exercise_id
                join public.training_block b2 on b2.id = te2.block_id join public.training t2 on t2.id = b2.training_id
                where te2.exercise_id = e.id and t2.group_id = p_group and t2.date between p_from and p_to
                  and er.difficulty = 'too_easy') as too_easy
        from public.training t
        join public.training_block b on b.training_id = t.id
        join public.training_exercise te on te.block_id = b.id
        join public.exercise e on e.id = te.exercise_id
        left join public.player_exercise_rating r on r.training_exercise_id = te.id
        where t.group_id = p_group and t.date between p_from and p_to
        group by e.id) x), '[]')
  );
end;
$$;

revoke execute on function public.group_report(uuid, date, date) from public, anon;
grant execute on function public.group_report(uuid, date, date) to authenticated;

-- Printing a report about a group (not one player) is logged too.
create function public.log_group_report(p_group uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.can_plan_group(p_group), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform public.write_audit('PRINT_REPORT', null,
    jsonb_build_object('group_id', p_group, 'group', (select name from public.training_group where id = p_group)));
end;
$$;
revoke execute on function public.log_group_report(uuid) from public, anon;
grant execute on function public.log_group_report(uuid) to authenticated;
