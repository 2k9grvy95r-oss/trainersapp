-- Reporting, step 5: regional reports for provincial roles, the technical directors and the
-- national technical director. Above club level only numbers per club are shown, never
-- individual players, and a club with fewer than 5 players shows no averages (they could
-- point to one child). The numbers are computed once a night, after the TabT import, so
-- opening a report costs nothing.

create table public.club_stats (
  club_id uuid primary key references public.club (id) on delete cascade,
  season_from date not null,
  computed_at timestamptz not null default now(),
  players integer not null default 0,
  active_players integer not null default 0,   -- at a training in the last 30 days
  groups integer not null default 0,
  trainers integer not null default 0,         -- gave a training this season
  trainings integer not null default 0,        -- given this season
  trainings_30d integer not null default 0,
  attendance integer,                          -- % this season, null under 5 players
  attendance_30d integer,
  avg_stars numeric(3, 1),                     -- null under 5 players
  matches_played integer not null default 0,
  matches_won integer not null default 0
);
alter table public.club_stats enable row level security;
create policy club_stats_select on public.club_stats for select to authenticated using (
  public.is_admin() or public.has_regional_access_to_club(club_id) or public.can_view_club_report(club_id));

-- Run nightly by the "GDPR nachtelijk" workflow (02:15, after the TabT import).
create function public.refresh_club_stats() returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_from date := public.season_start(current_date);
  v_n integer;
begin
  insert into public.club_stats as s (club_id, season_from, computed_at, players, active_players, groups, trainers,
    trainings, trainings_30d, attendance, attendance_30d, avg_stars, matches_played, matches_won)
  select c.id, v_from, now(), x.players, x.active, x.groups, x.trainers, x.trainings, x.trainings_30d,
         case when x.players >= 5 then x.attendance end,
         case when x.players >= 5 then x.attendance_30d end,
         case when x.players >= 5 then x.avg_stars end,
         x.played, x.won
  from public.club c
  cross join lateral (
    select
      (select count(*) from public.player p where p.club_id = c.id)::int as players,
      (select count(distinct a.player_id) from public.attendance a join public.training t on t.id = a.training_id
         join public.training_group g on g.id = t.group_id
         where g.club_id = c.id and t.date between current_date - 30 and current_date and a.status in ('present', 'late'))::int as active,
      (select count(distinct t.group_id) from public.training t join public.training_group g on g.id = t.group_id
         where g.club_id = c.id and t.date between v_from and current_date)::int as groups,
      (select count(distinct t.trainer_id) from public.training t join public.training_group g on g.id = t.group_id
         where g.club_id = c.id and t.status = 'given' and t.date between v_from and current_date)::int as trainers,
      (select count(*) from public.training t join public.training_group g on g.id = t.group_id
         where g.club_id = c.id and t.status = 'given' and t.date between v_from and current_date)::int as trainings,
      (select count(*) from public.training t join public.training_group g on g.id = t.group_id
         where g.club_id = c.id and t.status = 'given' and t.date between current_date - 30 and current_date)::int as trainings_30d,
      (select round(100.0 * count(*) filter (where a.status in ('present', 'late')) / nullif(count(*), 0))
         from public.attendance a join public.training t on t.id = a.training_id join public.training_group g on g.id = t.group_id
         where g.club_id = c.id and t.date between v_from and current_date)::int as attendance,
      (select round(100.0 * count(*) filter (where a.status in ('present', 'late')) / nullif(count(*), 0))
         from public.attendance a join public.training t on t.id = a.training_id join public.training_group g on g.id = t.group_id
         where g.club_id = c.id and t.date between current_date - 30 and current_date)::int as attendance_30d,
      (select round(avg(r.stars), 1) from public.player_exercise_rating r
         join public.training_exercise te on te.id = r.training_exercise_id
         join public.training_block b on b.id = te.block_id
         join public.training t on t.id = b.training_id
         join public.training_group g on g.id = t.group_id
         where g.club_id = c.id and t.date between v_from and current_date) as avg_stars,
      (select count(*) from public.match m join public.event e on e.id = m.event_id
         where e.club_id = c.id and e.date between v_from and current_date)::int as played,
      (select count(*) from public.match m join public.event e on e.id = m.event_id
         where e.club_id = c.id and m.won and e.date between v_from and current_date)::int as won
  ) x
  where c.active
  on conflict (club_id) do update set
    season_from = excluded.season_from, computed_at = excluded.computed_at, players = excluded.players,
    active_players = excluded.active_players, groups = excluded.groups, trainers = excluded.trainers,
    trainings = excluded.trainings, trainings_30d = excluded.trainings_30d, attendance = excluded.attendance,
    attendance_30d = excluded.attendance_30d, avg_stars = excluded.avg_stars,
    matches_played = excluded.matches_played, matches_won = excluded.matches_won;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke execute on function public.refresh_club_stats() from public, anon, authenticated;

-- Fill once now, so the report is not empty until the first night.
select public.refresh_club_stats();

-- Printing a regional report is logged too.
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
    when 'province' then public.is_admin() or public.has_regional_access_to_province(p_id)
    when 'wing' then public.can_lead_wing(p_id)
    else false end;
  if not coalesce(v_ok, false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform public.write_audit('PRINT_REPORT', case when p_kind = 'player' then p_id end,
    jsonb_build_object('kind', p_kind, 'id', p_id));
end;
$$;
