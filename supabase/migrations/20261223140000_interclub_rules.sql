-- Interclub by the regulations: teams that are "bye", the players of a cup team, a calendar per team,
-- and which rule of the book stands behind every check of the app.

-- 1. The season's matches also say which team plays, to see who is free in a week (C.36.2) ----------
drop function public.interclub_season_matches(uuid);
create function public.interclub_season_matches(p_club uuid)
returns table (event_id uuid, date date, week text, category text, complete boolean, published boolean, team text, division text, size integer)
language sql stable security definer set search_path = public as $$
  with s as (select starts_on, ends_on from public.season where is_current limit 1)
  select e.id, e.date, e.week_name, public.interclub_category(e.division),
         public.can_manage_interclub(p_club) and
           (select count(*) from public.interclub_lineup l where l.event_id = e.id)
             >= coalesce(t.size, case when public.interclub_category(e.division) = 'men' then 4 else 3 end),
         exists (select 1 from public.interclub_lineup_state st where st.event_id = e.id and st.published_at is not null),
         public.event_our_team(e), e.division,
         coalesce(t.size, case when public.interclub_category(e.division) = 'men' then 4 else 3 end)::integer
  from public.event e
  left join public.interclub_team t on t.id = public.interclub_team_of(e)
  where e.club_id = p_club and e.kind = 'interclub'
    and (public.in_club(p_club) or public.can_manage_interclub(p_club))
    and e.date >= coalesce((select starts_on from s), public.brussels_today() - 200)
    and e.date <= coalesce((select ends_on from s), public.brussels_today() + 200)
  order by e.date, e.start_time
$$;
revoke execute on function public.interclub_season_matches(uuid) from public, anon;
grant execute on function public.interclub_season_matches(uuid) to authenticated;

-- 2. Who already played for which cup team this season (Beker van Vlaanderen, art. 2) ----------------
create or replace function public.interclub_board(p_club uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_start date;
  v_end date;
begin
  if not public.can_manage_interclub(p_club) then
    return null;
  end if;
  select s.starts_on, s.ends_on into v_start, v_end from public.season s where s.is_current;
  v_start := coalesce(v_start, make_date(extract(year from p_from)::int - case when extract(month from p_from) < 7 then 1 else 0 end, 7, 1));
  v_end := coalesce(v_end, v_start + interval '1 year' - interval '1 day');
  return jsonb_build_object(
    'matches', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'date', e.date, 'time', to_char(e.start_time, 'HH24:MI'), 'week', e.week_name,
        'category', public.interclub_category(e.division),
        'team', public.event_our_team(e), 'opponent', coalesce(e.opponent_club, case when e.is_home then e.away_team else e.home_team end),
        'is_home', e.is_home, 'division', e.division, 'score', e.score,
        'team_id', t.id,
        'size', coalesce(t.size, case when public.interclub_category(e.division) = 'men' then 4 else 3 end),
        'published', (select s.published_at from public.interclub_lineup_state s where s.event_id = e.id),
        'note', (select s.note from public.interclub_lineup_state s where s.event_id = e.id),
        'lineup', coalesce((select jsonb_agg(jsonb_build_object('player', l.player_id, 'position', l.position, 'status', l.status) order by l.position)
                            from public.interclub_lineup l where l.event_id = e.id), '[]'))
        order by public.event_our_team(e), e.date, e.start_time)
      from public.event e
      left join public.interclub_team t on t.id = public.interclub_team_of(e)
      where e.club_id = p_club and e.kind = 'interclub' and e.date between p_from and p_to), '[]'),
    'players', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.first_name || ' ' || p.last_name, 'ranking', p.ranking, 'index', p.list_index,
        'affiliated', p.member_number is not null, 'number', p.member_number,
        'status', p.membership, 'dual', coalesce(p.tabt_status = 'D', false),
        'official', (select count(distinct e.id) from public.match mt join public.event e on e.id = mt.event_id
                     where mt.player_id = p.id and e.kind = 'interclub' and e.date between v_start and v_end and e.date < p_from
                       and public.interclub_category(e.division) not in ('cup', 'leisure')),
        'teams', coalesce((select jsonb_agg(tp.team_id) from public.interclub_team_player tp where tp.player_id = p.id), '[]'),
        'weekdays', coalesce((select jsonb_agg(w.weekday order by w.weekday) from public.player_weekday_rule w where w.player_id = p.id), '[]'),
        'absences', coalesce((select jsonb_agg(jsonb_build_object('from', a.from_date, 'to', a.to_date))
                              from public.absence a where a.player_id = p.id and a.to_date >= p_from and a.from_date <= p_to), '[]'),
        'availability', coalesce((select jsonb_object_agg(av.event_id, av.status)
                                  from public.event_availability av join public.event e on e.id = av.event_id
                                  where av.player_id = p.id and e.date between p_from and p_to), '{}'),
        'cup', coalesce((select jsonb_agg(distinct jsonb_build_object('team', public.event_our_team(e), 'division', e.division))
                         from public.match mt join public.event e on e.id = mt.event_id
                         where mt.player_id = p.id and e.kind = 'interclub' and e.club_id = p_club
                           and e.date between v_start and v_end and e.date < p_from and public.interclub_category(e.division) = 'cup'), '[]'),
        'played', coalesce((select jsonb_object_agg(x.team, x.n) from (
                              select coalesce(public.event_our_team(e), '') team, count(distinct e.id) n
                              from public.match mt join public.event e on e.id = mt.event_id
                              where mt.player_id = p.id and e.kind = 'interclub' and e.club_id = p_club
                                and e.date between v_start and v_end and e.date < p_from
                              group by 1) x), '{}'))
        order by p.last_name, p.first_name)
      from public.player p
      where p.club_id = p_club and p.active and p.deleted_at is null), '[]'));
end;
$$;

-- 3. A calendar per team, to subscribe to -------------------------------------------------------------
-- Matches only, no names. The link belongs to the team, so it can be shared and stays the same.
-- In TabT the team "Genk A" can be a team of the men, of the veterans and of the cup: each has its own players,
-- captain and calendar, so the name has to be unique per kind of competition only.
drop index public.interclub_team_name;
create unique index interclub_team_name on public.interclub_team
  (club_id, coalesce(season_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name), public.interclub_category(division));
drop function public.interclub_tabt_teams(uuid);
create function public.interclub_take_tabt_teams(p_club uuid, p_season uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  if not public.can_manage_interclub(p_club) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.interclub_team (club_id, season_id, name, division, size)
  select p_club, p_season, x.name, x.division, case when x.category = 'men' then 4 else 3 end
  from (select distinct on (lower(public.event_our_team(e)), public.interclub_category(e.division))
               public.event_our_team(e) as name, e.division, public.interclub_category(e.division) as category
        from public.event e
        where e.club_id = p_club and e.kind = 'interclub' and public.event_our_team(e) is not null
          and e.date > public.brussels_today() - 300
        order by lower(public.event_our_team(e)), public.interclub_category(e.division), e.date desc) x
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke execute on function public.interclub_take_tabt_teams(uuid, uuid) from public, anon;
grant execute on function public.interclub_take_tabt_teams(uuid, uuid) to authenticated;

alter table public.interclub_team add column calendar_token text not null unique default encode(gen_random_bytes(16), 'hex');

create function public.team_calendar(p_token text)
returns table (uid text, kind text, title text, date date, start_time time, end_time time, location text, cancelled boolean, path text, calendar text)
language sql stable security definer set search_path = public as $$
  select 'event-' || e.id, 'interclub', coalesce(e.home_team, '?') || ' - ' || coalesce(e.away_team, '?'), e.date, e.start_time, null::time,
         e.location, false, '/matches/' || e.id, t.name || coalesce(' · ' || t.division, '')
  from public.interclub_team t
  join public.event e on e.club_id = t.club_id and e.kind = 'interclub' and public.interclub_team_of(e) = t.id
  where length(p_token) = 32 and t.calendar_token = p_token
    and e.date between public.brussels_today() - 120 and public.brussels_today() + 365
  order by e.date, e.start_time
$$;
revoke execute on function public.team_calendar(text) from public;
grant execute on function public.team_calendar(text) to anon, authenticated;

-- The public page of a club (only when the club switched it on) shows the link next to each team.
create or replace function public.public_club_page(p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'club', c.name, 'city', c.city, 'intro', cp.intro,
    'teams', coalesce((select jsonb_agg(jsonb_build_object('name', t.name, 'division', t.division, 'calendar', t.calendar_token) order by t.sort, t.name)
                       from public.interclub_team t join public.season s on s.id = t.season_id and s.is_current
                       where t.club_id = c.id), '[]'),
    'matches', coalesce((select jsonb_agg(jsonb_build_object('date', e.date, 'time', e.start_time, 'week', e.week_name,
                                 'home', e.home_team, 'away', e.away_team, 'score', e.score, 'division', e.division)
                                 order by e.date, e.start_time)
                         from public.event e join public.season s on s.id = e.season_id and s.is_current
                         where e.club_id = c.id and e.kind = 'interclub'
                           and e.date between (now() at time zone 'Europe/Brussels')::date - 21 and (now() at time zone 'Europe/Brussels')::date + 42), '[]'),
    'activities', coalesce((select jsonb_agg(jsonb_build_object('title', a.title, 'day', a.day, 'start', a.start_time, 'end', a.end_time, 'location', a.location))
                            from public.club_activity_dates(c.id, (now() at time zone 'Europe/Brussels')::date,
                                                            (now() at time zone 'Europe/Brussels')::date + 28, true) a), '[]'))
  from public.club c join public.club_public cp on cp.club_id = c.id and cp.enabled
  where c.id = p_club
$$;

-- 4. The rules behind the checks: where they stand in the books, and when they were last looked at -----
-- The rules themselves are a list in the app (src/lib/rules.ts); here is what the admin adds. The key is a
-- rule ("place") or a book ("book_national"): a book has the document, a rule the page and the check.
create table public.rule_source (
  key text primary key check (key ~ '^[a-zA-Z0-9_]{1,40}$'),
  document_id uuid references public.board_document (id) on delete set null,
  page int check (page between 1 and 2000),
  checked_season int check (checked_season between 2020 and 2200),   -- 2026 = checked for 2026-2027
  checked_by uuid default auth.uid() references public.profile (id) on delete set null,
  checked_at timestamptz not null default now()
);
create index rule_source_document_idx on public.rule_source (document_id);
create index rule_source_checked_by_idx on public.rule_source (checked_by);
alter table public.rule_source enable row level security;
create policy rule_source_read on public.rule_source for select to authenticated using (true);
create policy rule_source_write on public.rule_source for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.rule_source from anon, authenticated;
grant select, insert, update on public.rule_source to authenticated;

-- On 1 July a new season starts: ask the admins to look at the rules again.
create function public.queue_rules_review() returns integer
language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  insert into public.notification (user_id, kind, payload)
  select id, 'rules_review', jsonb_build_object('note', extract(year from public.brussels_today()) || '-' || extract(year from public.brussels_today()) + 1)
  from public.profile where is_admin;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke execute on function public.queue_rules_review() from public, anon, authenticated;
do $$
declare
  v_def text := pg_get_functiondef('public.default_email(text)'::regprocedure);
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('rules-review', '0 8 1 7 *', 'select public.queue_rules_review()');
  end if;
  if v_def not like '%rules_review%' then
    execute replace(v_def, 'p_kind in (', 'p_kind in (''rules_review'', ');
  end if;
end;
$$;

notify pgrst, 'reload schema';
