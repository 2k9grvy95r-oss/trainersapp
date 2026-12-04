-- Reporting, step 4: club report for the club manager and head trainer, with a comparison
-- of the trainers (Nico, 4 December: the club manager may compare trainers) and an export
-- to Excel. Runs with the rights of the caller; exports are logged.

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'VIEW_INJURY', 'UPDATE_INJURY', 'VIEW_EVALUATION', 'UPDATE_EVALUATION', 'EXPORT_PERSONAL_DATA',
  'DELETE_PLAYER', 'CONSENT_GRANTED', 'CONSENT_REVOKED', 'ERASURE_REQUESTED', 'ERASURE_CONFIRMED',
  'ERASURE_CANCELLED', 'ANONYMIZED', 'VIEW_REPORT', 'PRINT_REPORT', 'EXPORT_REPORT'));

-- Who sees the whole club: admin, club manager, head trainer.
create function public.can_view_club_report(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
    or public.has_club_role(p_club, array['club_manager', 'head_trainer']::public.app_role[])
$$;
revoke execute on function public.can_view_club_report(uuid) from public, anon;
grant execute on function public.can_view_club_report(uuid) to authenticated;

create function public.club_report(p_club uuid, p_from date, p_to date) returns jsonb
language plpgsql stable set search_path = public as $$
declare
  v_days integer := greatest(p_to - p_from + 1, 1);
  v_prev_from date := p_from - v_days;
begin
  if p_to < p_from or v_days > 3700 then
    raise exception 'invalid period' using errcode = '22023';
  end if;
  if not coalesce(public.can_view_club_report(p_club), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'period', jsonb_build_object('from', p_from, 'to', p_to, 'prev_from', v_prev_from, 'prev_to', p_from - 1),

    'totals', (
      select jsonb_build_object(
        'players', (select count(*) from public.player p where p.club_id = p_club),
        'groups', (select count(distinct t.group_id) from public.training t join public.training_group g on g.id = t.group_id
                   where g.club_id = p_club and t.date between p_from and p_to),
        'given', (select count(*) from public.training t join public.training_group g on g.id = t.group_id
                  where g.club_id = p_club and t.status = 'given' and t.date between p_from and p_to),
        'cancelled', (select count(*) from public.training t join public.training_group g on g.id = t.group_id
                      where g.club_id = p_club and t.status = 'cancelled' and t.date between p_from and p_to),
        'attendance_now', round(100.0 * count(*) filter (where t.date >= p_from and a.status in ('present', 'late'))
                                / nullif(count(*) filter (where t.date >= p_from), 0)),
        'attendance_before', round(100.0 * count(*) filter (where t.date < p_from and a.status in ('present', 'late'))
                                   / nullif(count(*) filter (where t.date < p_from), 0)))
      from public.attendance a
      join public.training t on t.id = a.training_id
      join public.training_group g on g.id = t.group_id
      where g.club_id = p_club and t.date between v_prev_from and p_to),

    -- Per group: trainings, attendance, average stars and its trainers.
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'players', x.players, 'given', x.given,
                                          'cancelled', x.cancelled, 'attendance', x.attendance, 'avg', x.avg, 'trainers', x.trainers)
                       order by x.name)
      from (
        select g.id, g.name,
               (select count(*) from public.group_member gm where gm.group_id = g.id
                  and gm.valid_from <= p_to and coalesce(gm.valid_to, p_to) >= p_from) as players,
               (select count(*) from public.training t where t.group_id = g.id and t.status = 'given' and t.date between p_from and p_to) as given,
               (select count(*) from public.training t where t.group_id = g.id and t.status = 'cancelled' and t.date between p_from and p_to) as cancelled,
               (select round(100.0 * count(*) filter (where a.status in ('present', 'late')) / nullif(count(*), 0))
                  from public.attendance a join public.training t on t.id = a.training_id
                  where t.group_id = g.id and t.date between p_from and p_to) as attendance,
               (select round(avg(r.stars), 1) from public.player_exercise_rating r
                  join public.training_exercise te on te.id = r.training_exercise_id
                  join public.training_block b on b.id = te.block_id
                  join public.training t on t.id = b.training_id
                  where t.group_id = g.id and t.date between p_from and p_to) as avg,
               (select string_agg(distinct coalesce(pr.full_name, pr.email), ', ')
                  from public.group_trainer gt join public.profile pr on pr.id = gt.user_id
                  where gt.group_id = g.id and gt.valid_from <= p_to and coalesce(gt.valid_to, p_to) >= p_from) as trainers
        from public.training_group g
        where g.club_id = p_club
          and (exists (select 1 from public.training t where t.group_id = g.id and t.date between p_from and p_to)
               or exists (select 1 from public.season s where s.id = g.season_id and s.starts_on <= p_to and s.ends_on >= p_from))) x), '[]'),

    -- Per trainer: trainings given, how many were evaluated and rated, attendance and stars.
    'trainers', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'given', x.given, 'cancelled', x.cancelled,
                                          'groups', x.groups, 'evaluated', x.evaluated, 'rated', x.rated,
                                          'attendance', x.attendance, 'avg', x.avg)
                       order by x.name)
      from (
        select pr.id, coalesce(pr.full_name, pr.email) as name,
               count(*) filter (where t.status = 'given') as given,
               count(*) filter (where t.status = 'cancelled') as cancelled,
               count(distinct t.group_id) as groups,
               count(*) filter (where t.status = 'given' and (t.eval_good is not null or t.eval_next is not null)) as evaluated,
               count(*) filter (where t.status = 'given' and exists (
                 select 1 from public.player_exercise_rating r join public.training_exercise te on te.id = r.training_exercise_id
                 join public.training_block b on b.id = te.block_id where b.training_id = t.id)) as rated,
               (select round(100.0 * count(*) filter (where a.status in ('present', 'late')) / nullif(count(*), 0))
                  from public.attendance a join public.training t2 on t2.id = a.training_id
                  join public.training_group g2 on g2.id = t2.group_id
                  where t2.trainer_id = pr.id and g2.club_id = p_club and t2.date between p_from and p_to) as attendance,
               (select round(avg(r.stars), 1) from public.player_exercise_rating r
                  join public.training_exercise te on te.id = r.training_exercise_id
                  join public.training_block b on b.id = te.block_id
                  join public.training t2 on t2.id = b.training_id
                  join public.training_group g2 on g2.id = t2.group_id
                  where t2.trainer_id = pr.id and g2.club_id = p_club and t2.date between p_from and p_to) as avg
        from public.training t
        join public.training_group g on g.id = t.group_id
        join public.profile pr on pr.id = t.trainer_id
        where g.club_id = p_club and t.date between p_from and p_to
        group by pr.id) x), '[]'),

    -- Per player of the club: attendance, stars and matches (for the export).
    'players', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'birth_year', x.birth_year, 'ranking', x.ranking,
                                          'total', x.total, 'attended', x.attended,
                                          'pct', round(100.0 * x.attended / nullif(x.total, 0)),
                                          'avg', x.avg, 'played', x.played, 'won', x.won)
                       order by x.name)
      from (
        select p.id, p.last_name || ' ' || p.first_name as name, extract(year from p.birth_date)::int as birth_year, p.ranking,
               (select count(*) from public.attendance a join public.training t on t.id = a.training_id
                  where a.player_id = p.id and t.date between p_from and p_to) as total,
               (select count(*) from public.attendance a join public.training t on t.id = a.training_id
                  where a.player_id = p.id and t.date between p_from and p_to and a.status in ('present', 'late')) as attended,
               (select round(avg(s.stars), 1) from public.player_report_scores(p.id, p_from, p_to) s) as avg,
               (select count(*) from public.match m join public.event e on e.id = m.event_id
                  where m.player_id = p.id and e.date between p_from and p_to) as played,
               (select count(*) from public.match m join public.event e on e.id = m.event_id
                  where m.player_id = p.id and m.won and e.date between p_from and p_to) as won
        from public.player p
        where p.club_id = p_club) x), '[]')
  );
end;
$$;
revoke execute on function public.club_report(uuid, date, date) from public, anon;
grant execute on function public.club_report(uuid, date, date) to authenticated;

-- Printing the club report is logged like other prints; exports get their own action.
create or replace function public.log_report_print(p_kind text, p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ok boolean;
begin
  v_ok := case p_kind
    when 'player' then public.player_access(p_id) is not null
    when 'group' then public.can_plan_group(p_id)
    when 'club' then public.can_report_club(p_id)
    when 'club_report' then public.can_view_club_report(p_id)
    when 'event' then public.can_view_event(p_id)
    else false end;
  if not coalesce(v_ok, false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform public.write_audit('PRINT_REPORT', case when p_kind = 'player' then p_id end,
    jsonb_build_object('kind', p_kind, 'id', p_id));
end;
$$;

create function public.log_report_export(p_club uuid, p_part text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_part not in ('groups', 'trainers', 'players') or not coalesce(public.can_view_club_report(p_club), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform public.write_audit('EXPORT_REPORT', null,
    jsonb_build_object('kind', 'club_report', 'id', p_club, 'part', p_part,
                       'club', (select name from public.club where id = p_club)));
end;
$$;
revoke execute on function public.log_report_export(uuid, text) from public, anon;
grant execute on function public.log_report_export(uuid, text) to authenticated;
