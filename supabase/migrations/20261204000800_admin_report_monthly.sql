-- Reporting, step 6: admin report (use of the app and privacy) and a monthly summary for
-- every role (Nico, 4 December), sent as a notification (push and e-mail). The summary of a
-- player respects the trainer's ticks: a player only gets stars shown to players, a parent
-- only stars shown to parents.

-- ---------------------------------------------------------------------------
-- Admin report
-- ---------------------------------------------------------------------------
create function public.admin_report(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_to < p_from or p_to - p_from > 3700 then
    raise exception 'invalid period' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'period', jsonb_build_object('from', p_from, 'to', p_to),
    'usage', jsonb_build_object(
      'users', (select count(*) from public.profile),
      'new_users', (select count(*) from auth.users u where u.created_at::date between p_from and p_to),
      'active_users', (select count(*) from auth.users u where u.last_sign_in_at::date between p_from and p_to),
      'clubs', (select count(*) from public.club where active),
      'clubs_in_use', (select count(distinct g.club_id) from public.training t join public.training_group g on g.id = t.group_id
                       where g.club_id is not null and t.date between p_from and p_to),
      'players', (select count(*) from public.player),
      'trainings', (select count(*) from public.training t where t.status = 'given' and t.date between p_from and p_to),
      'ratings', (select count(*) from public.player_exercise_rating r where r.rated_at::date between p_from and p_to),
      'events', (select count(*) from public.event e where e.date between p_from and p_to),
      'messages', (select count(*) from public.notification n where n.kind = 'chat_message' and n.created_at::date between p_from and p_to)),

    -- Per wing and province: clubs, clubs that trained, players, trainings.
    'regions', coalesce((
      select jsonb_agg(jsonb_build_object('wing', x.wing, 'province', x.province, 'clubs', x.clubs, 'in_use', x.in_use,
                                          'players', x.players, 'trainings', x.trainings) order by x.wing, x.province)
      from (
        select w.code as wing, pr.name as province,
               count(distinct c.id) as clubs,
               count(distinct g.club_id) filter (where t.id is not null) as in_use,
               (select count(*) from public.player p join public.club c2 on c2.id = p.club_id where c2.province_id = pr.id) as players,
               count(distinct t.id) as trainings
        from public.province pr
        join public.wing w on w.id = pr.wing_id
        left join public.club c on c.province_id = pr.id and c.active
        left join public.training_group g on g.club_id = c.id
        left join public.training t on t.group_id = g.id and t.status = 'given' and t.date between p_from and p_to
        group by w.code, pr.id) x), '[]'),

    -- Monthly growth: new users and trainings given.
    'months', coalesce((
      select jsonb_agg(jsonb_build_object('month', m.month, 'users', m.users, 'trainings', m.trainings) order by m.month)
      from (
        select d::date as month,
               (select count(*) from auth.users u where date_trunc('month', u.created_at) = d) as users,
               (select count(*) from public.training t where t.status = 'given' and date_trunc('month', t.date) = d) as trainings
        from generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') d) m), '[]'),

    -- Privacy: what was logged, who looked most at personal data, consents and erasures.
    'privacy', jsonb_build_object(
      'actions', coalesce((
        select jsonb_object_agg(a.action, a.n) from (
          select action, count(*) as n from public.audit_log where at::date between p_from and p_to group by action) a), '{}'),
      'top_viewers', coalesce((
        select jsonb_agg(jsonb_build_object('actor', v.actor, 'views', v.views, 'players', v.players) order by v.views desc)
        from (
          select coalesce(actor_label, '?') as actor, count(*) as views, count(distinct player_id) as players
          from public.audit_log
          where at::date between p_from and p_to and action in ('VIEW_INJURY', 'VIEW_EVALUATION', 'VIEW_REPORT', 'PRINT_REPORT', 'EXPORT_REPORT', 'EXPORT_PERSONAL_DATA')
          group by actor_id, actor_label
          order by count(*) desc
          limit 10) v), '[]'),
      'minors', (select count(*) from public.player p where p.birth_date > current_date - interval '18 years'),
      'minors_with_consent', (select count(distinct c.player_id) from public.current_consent c
                              join public.player p on p.id = c.player_id
                              where c.active and p.birth_date > current_date - interval '18 years'),
      'consents_expiring', (select count(distinct c.player_id) from public.current_consent c
                            where c.active and c.expires_at < now() + interval '30 days'),
      'erasures_open', (select count(*) from public.erasure_request e where e.cancelled_at is null and e.done_at is null),
      'erasures_done', (select count(*) from public.erasure_request e where e.done_at::date between p_from and p_to))
  );
end;
$$;
revoke execute on function public.admin_report(date, date) from public, anon;
grant execute on function public.admin_report(date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Monthly summary for every role, on the 1st of the month (run nightly, does nothing on
-- other days unless forced). One notification per person and subject; never twice.
-- ---------------------------------------------------------------------------
create function public.monthly_reports(p_force boolean default false) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_to date := date_trunc('month', current_date)::date - 1;
  v_from date := date_trunc('month', current_date - 1)::date;
  v_q text;
  v_n integer;
begin
  if not p_force and extract(day from current_date) <> 1 then
    return 0;
  end if;
  v_q := '?p=custom&from=' || v_from || '&to=' || v_to;

  with players as (
    -- Players with something to tell: trainings or matches last month.
    select p.id, p.first_name || ' ' || p.last_name as name, p.user_id,
           (select count(*) from public.attendance a join public.training t on t.id = a.training_id
              where a.player_id = p.id and t.date between v_from and v_to) as total,
           (select count(*) from public.attendance a join public.training t on t.id = a.training_id
              where a.player_id = p.id and t.date between v_from and v_to and a.status in ('present', 'late')) as attended,
           (select count(*) from public.match m join public.event e on e.id = m.event_id
              where m.player_id = p.id and e.date between v_from and v_to) as played,
           (select count(*) from public.match m join public.event e on e.id = m.event_id
              where m.player_id = p.id and m.won and e.date between v_from and v_to) as won,
           (select round(avg(r.stars), 1) from public.player_exercise_rating r
              join public.training_exercise te on te.id = r.training_exercise_id
              join public.training_block b on b.id = te.block_id join public.training t on t.id = b.training_id
              where r.player_id = p.id and t.date between v_from and v_to and r.show_player) as stars_self,
           (select round(avg(r.stars), 1) from public.player_exercise_rating r
              join public.training_exercise te on te.id = r.training_exercise_id
              join public.training_block b on b.id = te.block_id join public.training t on t.id = b.training_id
              where r.player_id = p.id and t.date between v_from and v_to and r.show_parents) as stars_family
    from public.player p
  ), active_players as (
    select * from players where total > 0 or played > 0
  ), receivers as (
    -- The player's own login, the parents and the guardians with a login.
    select ap.*, ap.user_id as receiver, ap.stars_self as stars from active_players ap where ap.user_id is not null
    union
    select ap.*, pc.parent_id, ap.stars_family from active_players ap join public.parent_child pc on pc.player_id = ap.id
    union
    select ap.*, g.user_id, ap.stars_family from active_players ap join public.guardian g on g.player_id = ap.id where g.user_id is not null
  ), items as (
    select r.receiver as user_id, 'player:' || r.id as subject,
           jsonb_build_object('scope', 'player', 'player_id', r.id, 'player', r.name, 'month', v_from,
                              'attended', r.attended, 'total', r.total, 'stars', r.stars, 'won', r.won, 'played', r.played,
                              'path', '/players/' || r.id || '/report' || v_q) as payload
    from receivers r

    union all
    -- Trainers: trainings they gave and the attendance in them.
    select t.trainer_id, 'trainer',
           jsonb_build_object('scope', 'trainer', 'month', v_from, 'trainings', count(distinct t.id),
                              'pct', round(100.0 * count(a.*) filter (where a.status in ('present', 'late')) / nullif(count(a.*), 0)),
                              'path', '/')
    from public.training t left join public.attendance a on a.training_id = t.id
    where t.status = 'given' and t.date between v_from and v_to and t.trainer_id is not null
    group by t.trainer_id

    union all
    -- Club manager and head trainer: the club numbers.
    select ra.user_id, 'club:' || c.id,
           jsonb_build_object('scope', 'club', 'club', c.name, 'month', v_from,
                              'trainings', (select count(*) from public.training t join public.training_group g on g.id = t.group_id
                                            where g.club_id = c.id and t.status = 'given' and t.date between v_from and v_to),
                              'pct', (select round(100.0 * count(*) filter (where a.status in ('present', 'late')) / nullif(count(*), 0))
                                      from public.attendance a join public.training t on t.id = a.training_id
                                      join public.training_group g on g.id = t.group_id
                                      where g.club_id = c.id and t.date between v_from and v_to),
                              'players', (select count(distinct a.player_id) from public.attendance a join public.training t on t.id = a.training_id
                                          join public.training_group g on g.id = t.group_id
                                          where g.club_id = c.id and t.date between v_from and v_to and a.status in ('present', 'late')),
                              'path', '/clubs/' || c.id || '/report' || v_q)
    from public.role_assignment ra join public.club c on c.id = ra.club_id
    where ra.role in ('club_manager', 'head_trainer') and public.in_range(ra.valid_from, ra.valid_to)

    union all
    -- Coach: the club's matches.
    select ra.user_id, 'coach:' || c.id,
           jsonb_build_object('scope', 'coach', 'club', c.name, 'month', v_from,
                              'played', (select count(*) from public.match m join public.event e on e.id = m.event_id
                                         where e.club_id = c.id and e.date between v_from and v_to),
                              'won', (select count(*) from public.match m join public.event e on e.id = m.event_id
                                      where e.club_id = c.id and m.won and e.date between v_from and v_to),
                              'path', '/matches/report?club=' || c.id || '&p=custom&from=' || v_from || '&to=' || v_to)
    from public.role_assignment ra join public.club c on c.id = ra.club_id
    where ra.role = 'coach' and public.in_range(ra.valid_from, ra.valid_to)

    union all
    -- Provincial roles: the province's club numbers (no names).
    select ra.user_id, 'province:' || pr.id,
           jsonb_build_object('scope', 'region', 'region', pr.name, 'month', v_from,
                              'clubs', count(s.club_id) filter (where s.trainings_30d > 0),
                              'players', coalesce(sum(s.active_players), 0), 'trainings', coalesce(sum(s.trainings_30d), 0),
                              'path', '/regions/province/' || pr.id || '/report')
    from public.role_assignment ra join public.province pr on pr.id = ra.province_id
    left join public.club c on c.province_id = pr.id left join public.club_stats s on s.club_id = c.id
    where ra.role in ('provincial_manager', 'provincial_trainer') and public.in_range(ra.valid_from, ra.valid_to)
    group by ra.user_id, pr.id

    union all
    -- Technical directors (wing) and the national technical director (every wing of the federation).
    select ra.user_id, 'wing:' || w.id,
           jsonb_build_object('scope', 'region', 'region', w.name, 'month', v_from,
                              'clubs', count(s.club_id) filter (where s.trainings_30d > 0),
                              'players', coalesce(sum(s.active_players), 0), 'trainings', coalesce(sum(s.trainings_30d), 0),
                              'path', '/regions/wing/' || w.id || '/report')
    from public.role_assignment ra
    join public.wing w on (ra.role = 'technical_director' and w.id = ra.wing_id)
                       or (ra.role = 'national_technical_director' and w.federation_id = ra.federation_id)
    left join public.province pr on pr.wing_id = w.id
    left join public.club c on c.province_id = pr.id left join public.club_stats s on s.club_id = c.id
    where public.in_range(ra.valid_from, ra.valid_to)
    group by ra.user_id, w.id

    union all
    -- Admins: use of the app.
    select pf.id, 'admin',
           jsonb_build_object('scope', 'admin', 'month', v_from,
                              'clubs', (select count(distinct g.club_id) from public.training t join public.training_group g on g.id = t.group_id
                                        where g.club_id is not null and t.date between v_from and v_to),
                              'trainings', (select count(*) from public.training t where t.status = 'given' and t.date between v_from and v_to),
                              'players', (select count(*) from public.profile),
                              'path', '/admin/report' || v_q)
    from public.profile pf where pf.is_admin
  ), ins as (
    insert into public.notification (user_id, kind, payload)
    select distinct on (i.user_id, i.subject) i.user_id, 'monthly_report', i.payload || jsonb_build_object('subject', i.subject, 'from', v_from, 'to', v_to)
    from items i
    where not exists (
      select 1 from public.notification n
      where n.user_id = i.user_id and n.kind = 'monthly_report'
        and n.payload ->> 'subject' = i.subject and n.payload ->> 'month' = v_from::text)
    returning 1
  )
  select count(*) into v_n from ins;
  return v_n;
end;
$$;
revoke execute on function public.monthly_reports(boolean) from public, anon, authenticated;

-- The monthly summary goes by e-mail unless the person switches it off.
create or replace function public.default_email(p_kind text) returns boolean
language sql immutable as $$
  select p_kind in ('consent_requested', 'consent_expiring', 'join_request', 'join_approved',
                    'erasure_requested', 'selected', 'training_cancelled', 'training_planned', 'app_error',
                    'club_manager_request', 'club_manager_approved', 'club_manager_rejected', 'monthly_report')
$$;
