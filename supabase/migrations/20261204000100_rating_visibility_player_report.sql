-- Reporting, step 1 (Nico, 2026-12-04).
-- 1. Visibility per rating and remark: the trainer or coach ticks who may see it besides
--    the trainers: the player and/or the parents. Nothing ticked = trainers only.
--    Existing rows stay visible to both, as before.
-- 2. The player report: one function for the screen and the PDF, for any period, with
--    the period before it to compare. It runs with the rights of the caller, so the
--    database rules (incl. the visibility ticks and parental consents) decide what is in it.

alter table public.player_exercise_rating
  add column show_player boolean not null default true,
  add column show_parents boolean not null default true;
alter table public.player_aspect_rating
  add column show_player boolean not null default true,
  add column show_parents boolean not null default true;
alter table public.match_rating
  add column show_player boolean not null default true,
  add column show_parents boolean not null default true;
alter table public.match_note
  add column show_player boolean not null default true,
  add column show_parents boolean not null default true;
alter table public.event_review
  add column show_player boolean not null default true,
  add column show_parents boolean not null default true;

-- May someone with this access to the player see a rating with these ticks?
create function public.rating_visible(p_access text, p_show_player boolean, p_show_parents boolean) returns boolean
language sql immutable as $$
  select coalesce(p_access = 'staff'
    or (p_access = 'self' and p_show_player)
    or (p_access = 'family' and p_show_parents), false)
$$;

-- Access used inside the analysis functions; jobs without a user (service role) count as staff.
create function public.rating_access(p_player uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when auth.uid() is null then 'staff' else public.player_access(p_player) end
$$;
revoke execute on function public.rating_access(uuid) from public, anon;

drop policy prating_select on public.player_exercise_rating;
create policy prating_select on public.player_exercise_rating for select to authenticated
  using (public.rating_visible(public.player_access(player_id), show_player, show_parents));

drop policy aspect_select on public.player_aspect_rating;
create policy aspect_select on public.player_aspect_rating for select to authenticated
  using (public.rating_visible(public.player_access(player_id), show_player, show_parents));

drop policy match_rating_select on public.match_rating;
create policy match_rating_select on public.match_rating for select to authenticated
  using (public.rating_visible(public.player_access(public.player_of_match(match_id)), show_player, show_parents));

drop policy match_note_select on public.match_note;
create policy match_note_select on public.match_note for select to authenticated
  using (public.rating_visible(public.player_access(public.player_of_match(match_id)), show_player, show_parents));

drop policy event_review_select on public.event_review;
create policy event_review_select on public.event_review for select to authenticated
  using (public.rating_visible(public.player_access(player_id), show_player, show_parents) and public.can_view_event(event_id));

-- The analysis functions read the tables as owner: apply the same ticks there.
create or replace function public.player_scores(p_player uuid, p_from date)
returns table (aspect text, stars numeric, day date)
language sql stable security definer set search_path = public as $$
  with acc as (select public.rating_access(p_player) as a)
  select r.aspect::text, r.stars::numeric, r.rated_on from public.player_aspect_rating r, acc
  where r.player_id = p_player and r.rated_on >= p_from and public.rating_visible(acc.a, r.show_player, r.show_parents)
  union all
  select 'technique', r.stars::numeric, r.rated_at::date from public.player_exercise_rating r, acc
  where r.player_id = p_player and r.rated_at >= p_from and public.rating_visible(acc.a, r.show_player, r.show_parents)
  union all
  select mr.aspect::text, mr.stars::numeric, e.date from public.match_rating mr
  join public.match m on m.id = mr.match_id join public.event e on e.id = m.event_id, acc
  where m.player_id = p_player and e.date >= p_from and public.rating_visible(acc.a, mr.show_player, mr.show_parents)
  union all
  select a.aspect, a.stars, e.date
  from public.event_review r join public.event e on e.id = r.event_id
  cross join lateral (values ('technique', r.technique), ('tactics', r.tactics), ('physical', r.physical),
                             ('mental', r.mental), ('behaviour', r.behaviour)) as a(aspect, stars), acc
  where r.player_id = p_player and e.date >= p_from and a.stars is not null
    and public.rating_visible(acc.a, r.show_player, r.show_parents)
$$;

create or replace function public.player_work_points(p_player uuid, p_from date)
returns table (text text, day date, source text)
language sql stable security definer set search_path = public as $$
  with acc as (select public.rating_access(p_player) as a)
  select n.text, e.date, 'match' from public.match_note n
  join public.match m on m.id = n.match_id join public.event e on e.id = m.event_id, acc
  where m.player_id = p_player and n.kind = 'work_point' and e.date >= p_from
    and public.rating_visible(acc.a, n.show_player, n.show_parents)
  union all
  select r.work_points, e.date, 'review' from public.event_review r join public.event e on e.id = r.event_id, acc
  where r.player_id = p_player and r.work_points is not null and e.date >= p_from
    and public.rating_visible(acc.a, r.show_player, r.show_parents)
  union all
  select r.note, r.rated_at::date, 'training' from public.player_exercise_rating r, acc
  where r.player_id = p_player and r.note is not null and r.stars <= 3 and r.rated_at >= p_from
    and public.rating_visible(acc.a, r.show_player, r.show_parents)
  union all
  select mr.note, e.date, 'match' from public.match_rating mr
  join public.match m on m.id = mr.match_id join public.event e on e.id = m.event_id, acc
  where m.player_id = p_player and mr.note is not null and mr.stars <= 3 and e.date >= p_from
    and public.rating_visible(acc.a, mr.show_player, mr.show_parents)
$$;

create or replace function public.player_focus(p_player uuid, p_days integer default 90)
returns table (code text, weight numeric, reason text, detail text)
language sql stable security definer set search_path = public as $$
  with since as (select current_date - p_days as d),
  acc as (select public.rating_access(p_player) as a),
  words as (
    select w.text, w.day, w.source,
           regexp_split_to_array(lower(w.text), '[^[:alnum:]À-ÿ]+') as tokens
    from public.player_work_points(p_player, (select d from since)) w
  ),
  from_words as (
    select f.code, 3.0 as weight, 'work_point' as reason, w.text as detail
    from words w join public.focus_area f on f.keywords && w.tokens
  ),
  aspects as (
    select s.aspect, avg(s.stars) as avg_stars, count(*) as n
    from public.player_scores(p_player, (select d from since)) s group by s.aspect
  ),
  from_aspects as (
    select public.aspect_focus(a.aspect) as code, (3.5 - a.avg_stars) * 2 as weight, 'weak_aspect' as reason, a.aspect as detail
    from aspects a where a.avg_stars < 3.5 and public.aspect_focus(a.aspect) is not null
  ),
  hard_cards as (
    select e.id, e.card_type, avg(r.stars) as avg_stars,
           coalesce(e.number::text || coalesce(e.variant, ''), e.title) as label
    from public.player_exercise_rating r
    join public.training_exercise te on te.id = r.training_exercise_id
    join public.exercise e on e.id = te.exercise_id
    cross join acc
    where r.player_id = p_player and r.rated_at >= (select d from since)
      and public.rating_visible(acc.a, r.show_player, r.show_parents)
    group by e.id
    having avg(r.stars) <= 2.5
  ),
  from_cards as (
    select f.code, 1.5 as weight, 'hard_exercise' as reason, h.label as detail
    from hard_cards h join public.focus_area f on f.card_type = h.card_type
  )
  select * from from_words union all select * from from_aspects union all select * from from_cards
$$;

create or replace function public.player_analysis(p_player uuid, p_days integer default 90) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_now date := current_date - p_days;
  v_before date := current_date - 2 * p_days;
  v_acc text := public.rating_access(p_player);
begin
  if not coalesce(public.can_view_player_details(p_player), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'aspects', coalesce((
      select jsonb_agg(jsonb_build_object('aspect', x.aspect, 'avg', round(x.now_avg, 1), 'before', round(x.before_avg, 1), 'count', x.n)
                       order by x.now_avg)
      from (
        select s.aspect,
               avg(s.stars) filter (where s.day >= v_now) as now_avg,
               avg(s.stars) filter (where s.day < v_now) as before_avg,
               count(*) filter (where s.day >= v_now) as n
        from public.player_scores(p_player, v_before) s group by s.aspect
      ) x where x.n > 0), '[]'),
    'hard_exercises', coalesce((
      select jsonb_agg(jsonb_build_object('id', h.id, 'label', h.label, 'card_type', h.card_type, 'avg', round(h.avg_stars, 1), 'count', h.n)
                       order by h.avg_stars)
      from (
        select e.id, e.card_type, avg(r.stars) as avg_stars, count(*) as n,
               coalesce(e.number::text || coalesce(e.variant, ''), e.title) as label
        from public.player_exercise_rating r
        join public.training_exercise te on te.id = r.training_exercise_id
        join public.exercise e on e.id = te.exercise_id
        where r.player_id = p_player and r.rated_at >= v_now
          and public.rating_visible(v_acc, r.show_player, r.show_parents)
        group by e.id having avg(r.stars) <= 2.5
        order by avg(r.stars) limit 5
      ) h), '[]'),
    'strong_exercises', coalesce((
      select jsonb_agg(jsonb_build_object('id', h.id, 'label', h.label, 'card_type', h.card_type, 'avg', round(h.avg_stars, 1)))
      from (
        select e.id, e.card_type, avg(r.stars) as avg_stars,
               coalesce(e.number::text || coalesce(e.variant, ''), e.title) as label
        from public.player_exercise_rating r
        join public.training_exercise te on te.id = r.training_exercise_id
        join public.exercise e on e.id = te.exercise_id
        where r.player_id = p_player and r.rated_at >= v_now
          and public.rating_visible(v_acc, r.show_player, r.show_parents)
        group by e.id having avg(r.stars) >= 4
        order by avg(r.stars) desc limit 5
      ) h), '[]'),
    'focus', coalesce((
      select jsonb_agg(jsonb_build_object('code', f.code, 'weight', round(f.weight, 1), 'reasons', f.reasons) order by f.weight desc)
      from (
        select pf.code, sum(pf.weight) as weight,
               jsonb_agg(distinct jsonb_build_object('reason', pf.reason, 'detail', pf.detail)) as reasons
        from public.player_focus(p_player, p_days) pf group by pf.code
        order by sum(pf.weight) desc limit 5
      ) f), '[]'),
    'work_points', coalesce((
      select jsonb_agg(jsonb_build_object('text', w.text, 'day', w.day, 'source', w.source) order by w.day desc)
      from (select * from public.player_work_points(p_player, v_now) order by day desc limit 8) w), '[]')
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Player report for a period [p_from, p_to], compared with the same number of days before.
-- Security invoker: every table is read under the caller's own rules.
-- ---------------------------------------------------------------------------
create function public.player_report(p_player uuid, p_from date, p_to date) returns jsonb
language plpgsql stable set search_path = public as $$
declare
  v_days integer := greatest(p_to - p_from + 1, 1);
  v_prev_from date := p_from - v_days;
  v_prev_to date := p_from - 1;
begin
  if p_to < p_from or v_days > 3700 then
    raise exception 'invalid period' using errcode = '22023';
  end if;
  if not coalesce(public.can_view_player_details(p_player), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'period', jsonb_build_object('from', p_from, 'to', p_to, 'prev_from', v_prev_from, 'prev_to', v_prev_to),

    -- Attendance per status, now and in the period before.
    'attendance', (
      select jsonb_build_object(
        'now', jsonb_build_object(
          'total', count(*) filter (where t.date >= p_from),
          'present', count(*) filter (where t.date >= p_from and a.status = 'present'),
          'late', count(*) filter (where t.date >= p_from and a.status = 'late'),
          'excused', count(*) filter (where t.date >= p_from and a.status = 'excused'),
          'absent', count(*) filter (where t.date >= p_from and a.status = 'absent'),
          'injured', count(*) filter (where t.date >= p_from and a.status = 'injured')),
        'before', jsonb_build_object(
          'total', count(*) filter (where t.date < p_from),
          'present', count(*) filter (where t.date < p_from and a.status in ('present', 'late'))))
      from public.attendance a join public.training t on t.id = a.training_id
      where a.player_id = p_player and t.date between v_prev_from and p_to),

    -- Reported absences overlapping the period: days per reason.
    'absences', coalesce((
      select jsonb_agg(jsonb_build_object('reason', x.reason, 'count', x.n, 'days', x.days) order by x.days desc)
      from (
        select ab.reason, count(*) as n,
               sum(least(ab.to_date, p_to) - greatest(ab.from_date, p_from) + 1) as days
        from public.absence ab
        where ab.player_id = p_player and ab.from_date <= p_to and ab.to_date >= p_from
        group by ab.reason) x), '[]'),

    -- Average stars per aspect, now and before (all sources the caller may see).
    'aspects', coalesce((
      select jsonb_agg(jsonb_build_object('aspect', x.aspect, 'avg', round(x.now_avg, 1), 'before', round(x.before_avg, 1), 'count', x.n)
                       order by x.aspect)
      from (
        select s.aspect,
               avg(s.stars) filter (where s.day >= p_from) as now_avg,
               avg(s.stars) filter (where s.day < p_from) as before_avg,
               count(*) filter (where s.day >= p_from) as n
        from public.player_report_scores(p_player, v_prev_from, p_to) s group by s.aspect
      ) x where x.n > 0 or x.before_avg is not null), '[]'),

    -- Evolution: average per aspect per month in the period.
    'series', coalesce((
      select jsonb_agg(jsonb_build_object('month', x.month, 'aspect', x.aspect, 'avg', round(x.avg, 2), 'count', x.n)
                       order by x.month, x.aspect)
      from (
        select to_char(date_trunc('month', s.day), 'YYYY-MM') as month, s.aspect, avg(s.stars) as avg, count(*) as n
        from public.player_report_scores(p_player, p_from, p_to) s
        group by 1, 2) x), '[]'),

    -- Best and weakest exercises and themes (stars per exercise in trainings).
    'exercises', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'number', x.number, 'variant', x.variant, 'title', x.title,
                                          'avg', round(x.avg, 1), 'count', x.n) order by x.avg desc, x.n desc)
      from (
        select e.id, e.number, e.variant, e.title, avg(r.stars) as avg, count(*) as n
        from public.player_exercise_rating r
        join public.training_exercise te on te.id = r.training_exercise_id
        join public.exercise e on e.id = te.exercise_id
        where r.player_id = p_player and r.rated_at::date between p_from and p_to
        group by e.id) x), '[]'),
    'themes', coalesce((
      select jsonb_agg(jsonb_build_object('code', x.code, 'name_nl', x.name_nl, 'name_fr', x.name_fr, 'name_en', x.name_en,
                                          'avg', round(x.avg, 1), 'count', x.n) order by x.avg desc)
      from (
        select th.code, th.name_nl, th.name_fr, th.name_en, avg(r.stars) as avg, count(*) as n
        from public.player_exercise_rating r
        join public.training_exercise te on te.id = r.training_exercise_id
        join public.exercise_theme et on et.exercise_id = te.exercise_id
        join public.theme th on th.id = et.theme_id
        where r.player_id = p_player and r.rated_at::date between p_from and p_to
        group by th.id) x), '[]'),

    -- Matches: played and won per kind (interclub from TabT, tournaments).
    'matches', coalesce((
      select jsonb_agg(jsonb_build_object('kind', x.kind, 'played', x.played, 'won', x.won, 'events', x.events,
                                          'played_before', x.played_before, 'won_before', x.won_before))
      from (
        select e.kind,
               count(*) filter (where e.date >= p_from) as played,
               count(*) filter (where e.date >= p_from and m.won) as won,
               count(distinct e.id) filter (where e.date >= p_from) as events,
               count(*) filter (where e.date < p_from) as played_before,
               count(*) filter (where e.date < p_from and m.won) as won_before
        from public.match m join public.event e on e.id = m.event_id
        where m.player_id = p_player and e.date between v_prev_from and p_to
        group by e.kind) x), '[]'),

    -- Tournament and abroad reviews (overall rating per event).
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('event_id', x.event_id, 'name', x.name, 'date', x.date, 'kind', x.kind,
                                          'avg', x.avg, 'went_well', x.went_well, 'work_points', x.work_points) order by x.date desc)
      from (
        select e.id as event_id, e.name, e.date, e.kind,
               round((select avg(v) from unnest(array[r.technique, r.tactics, r.physical, r.mental, r.behaviour]) v), 1) as avg,
               r.went_well, r.work_points
        from public.event_review r join public.event e on e.id = r.event_id
        where r.player_id = p_player and e.date between p_from and p_to) x), '[]'),

    -- Latest work points from coaches and trainers.
    'work_points', coalesce((
      select jsonb_agg(jsonb_build_object('text', w.text, 'day', w.day, 'source', w.source) order by w.day desc)
      from (
        select * from (
          select n.text, e.date as day, 'match' as source from public.match_note n
          join public.match m on m.id = n.match_id join public.event e on e.id = m.event_id
          where m.player_id = p_player and n.kind = 'work_point' and e.date between p_from and p_to
          union all
          select r.work_points, e.date, 'review' from public.event_review r join public.event e on e.id = r.event_id
          where r.player_id = p_player and r.work_points is not null and e.date between p_from and p_to
          union all
          select r.note, r.rated_at::date, 'training' from public.player_exercise_rating r
          where r.player_id = p_player and r.note is not null and r.rated_at::date between p_from and p_to
        ) all_points order by day desc limit 10) w), '[]'),

    -- Injuries in the period (health data: the table rules show them only to player, parents, own trainers).
    'injuries', coalesce((
      select jsonb_agg(jsonb_build_object('kind', i.kind, 'start_date', i.start_date, 'expected_return', i.expected_return,
                                          'status', i.status) order by i.start_date desc)
      from public.injury i
      where i.player_id = p_player and i.start_date <= p_to
        and (i.status = 'active' or coalesce(i.expected_return, i.start_date) >= p_from)), '[]')
  );
end;
$$;

-- All scores of a player in a period as (aspect, stars, day), read under the caller's rules.
create function public.player_report_scores(p_player uuid, p_from date, p_to date)
returns table (aspect text, stars numeric, day date)
language sql stable set search_path = public as $$
  select r.aspect::text, r.stars::numeric, r.rated_on from public.player_aspect_rating r
  where r.player_id = p_player and r.rated_on between p_from and p_to
  union all
  select 'technique', r.stars::numeric, r.rated_at::date from public.player_exercise_rating r
  where r.player_id = p_player and r.rated_at::date between p_from and p_to
  union all
  select mr.aspect::text, mr.stars::numeric, e.date from public.match_rating mr
  join public.match m on m.id = mr.match_id join public.event e on e.id = m.event_id
  where m.player_id = p_player and e.date between p_from and p_to
  union all
  select a.aspect, a.stars, e.date
  from public.event_review r join public.event e on e.id = r.event_id
  cross join lateral (values ('technique', r.technique), ('tactics', r.tactics), ('physical', r.physical),
                             ('mental', r.mental), ('behaviour', r.behaviour)) as a(aspect, stars)
  where r.player_id = p_player and e.date between p_from and p_to and a.stars is not null
$$;

revoke execute on function public.player_report(uuid, date, date) from public, anon;
revoke execute on function public.player_report_scores(uuid, date, date) from public, anon;
grant execute on function public.player_report(uuid, date, date) to authenticated;
grant execute on function public.player_report_scores(uuid, date, date) to authenticated;

-- Viewing and printing a report is logged like viewing evaluations.
create or replace function public.log_view(p_action text, p_player uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_action not in ('VIEW_INJURY', 'VIEW_EVALUATION', 'VIEW_REPORT', 'PRINT_REPORT') or public.player_access(p_player) is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform public.write_audit(p_action, p_player);
end;
$$;

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'VIEW_INJURY', 'UPDATE_INJURY', 'VIEW_EVALUATION', 'UPDATE_EVALUATION', 'EXPORT_PERSONAL_DATA',
  'DELETE_PLAYER', 'CONSENT_GRANTED', 'CONSENT_REVOKED', 'ERASURE_REQUESTED', 'ERASURE_CONFIRMED',
  'ERASURE_CANCELLED', 'ANONYMIZED', 'VIEW_REPORT', 'PRINT_REPORT'));
