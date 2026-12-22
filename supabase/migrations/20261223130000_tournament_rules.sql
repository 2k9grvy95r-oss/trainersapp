-- Tournaments by the regulations: who may enter which series (E.10, E.11, E.15), handicap series
-- (official handicap table) and a ranking over several tournaments (H.4).

-- 1. Series: for which rankings, and with or without handicap --------------------------------------
alter table public.tournament_series
  add column rankings text[] not null default '{}' check (rankings <@ array['A', 'B', 'C', 'D', 'E', 'NG']),
  add column handicap boolean not null default false;

-- 2. Checks when players enrol themselves ------------------------------------------------------------
-- On for new tournaments; one that was already open keeps the way it was opened.
alter table public.tournament_signup add column check_rules boolean not null default false;
alter table public.tournament_signup alter column check_rules set default true;

create function public.ranking_letter(p_ranking text) returns text language sql immutable set search_path = public as $$
  select case when upper(left(trim(p_ranking), 1)) in ('A', 'B', 'C', 'D', 'E') then upper(left(trim(p_ranking), 1)) else 'NG' end
$$;

-- Weakest ranking of a series as a number: 1 = A ... 6 = not ranked.
create function public.rankings_weakest(p_rankings text[]) returns int language sql immutable set search_path = public as $$
  select max(strpos('ABCDEN', left(l, 1))) from unnest(p_rankings) l
$$;

create function public.tournament_series_day(x public.tournament_series) returns date
language sql stable security definer set search_path = public as $$
  select coalesce((x.start_time at time zone 'Europe/Brussels')::date, (select date_from from public.tournament where id = x.tournament_id))
$$;

-- Why may a player with this ranking and birth date not play this series? null = no objection.
-- p_others: the other series this player is in.
create function public.tournament_entry_reason(p_series uuid, p_ranking text, p_birth date, p_others uuid[]) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  x public.tournament_series;
  v_day date;
  v_letter text := public.ranking_letter(p_ranking);
  v_rank int := strpos('ABCDEN', left(public.ranking_letter(p_ranking), 1));
  v_weakest int;
  v_own uuid[];
  v_age int;
  v_youth constant text[] := array['benjamin', 'preminiem', 'miniem', 'cadet', 'junior', 'u19'];
  v_oldest constant int[] := array[8, 10, 12, 14, 17, 19];
  v_pos int;
  v_mine int;
begin
  select * into x from public.tournament_series where id = p_series;
  if not found then return null; end if;
  v_day := public.tournament_series_day(x);
  -- E.15.2.5: one or two series a day.
  if (select count(*) from public.tournament_series s
      where s.id = any (p_others) and s.id <> x.id and public.tournament_series_day(s) is not distinct from v_day) >= 2 then
    return 'two';
  end if;
  -- Series by age (A.2.3): only the year of birth counts, in the calendar year in which the season starts.
  v_pos := array_position(v_youth, x.category);
  if v_pos is not null or x.category ~ '^v\d\d$' then
    if p_birth is null then return null; end if;
    v_age := extract(year from coalesce(v_day, current_date))::int
             - case when extract(month from coalesce(v_day, current_date)) < 7 then 1 else 0 end - extract(year from p_birth)::int;
    if v_pos is null then return case when v_age >= substr(x.category, 2)::int then null else 'age' end; end if;
    select min(i) into v_mine from generate_subscripts(v_oldest, 1) i where v_age <= v_oldest[i];
    -- E.15.5.3: a player without a ranking may also play one category higher.
    return case when v_mine = v_pos or (v_letter = 'NG' and v_mine = v_pos - 1) then null else 'age' end;
  end if;
  -- E.15.4: the series of the own ranking, and the one just above it when also in the own series (E.15.6).
  if x.rankings = '{}' or v_letter = any (x.rankings) then return null; end if;
  v_weakest := public.rankings_weakest(x.rankings);
  if v_weakest > v_rank then return 'tooLow'; end if;
  if exists (select 1 from public.tournament_series s
             where s.tournament_id = x.tournament_id and s.gender = x.gender and s.category = x.category and s.rankings <> '{}'
               and not v_letter = any (s.rankings) and public.rankings_weakest(s.rankings) > v_weakest and public.rankings_weakest(s.rankings) < v_rank) then
    return 'tooHigh';
  end if;
  select array_agg(s.id) into v_own from public.tournament_series s
  where s.tournament_id = x.tournament_id and s.gender = x.gender and s.category = x.category and v_letter = any (s.rankings);
  if v_own is not null and not v_own && coalesce(p_others, '{}') then return 'ownFirst'; end if;
  return null;
end;
$$;

-- E.11: three entries per table per hour, until 20:00. Per day: how many there are and how many fit.
create function public.tournament_room(p_tournament uuid) returns table (day date, entries int, room int)
language sql stable security definer set search_path = public as $$
  with s as (
    select x.id, public.tournament_series_day(x) d,
           coalesce(extract(epoch from (x.start_time at time zone 'Europe/Brussels')::time) / 3600, 9) h
    from public.tournament_series x where x.tournament_id = p_tournament)
  select s.d,
         (select count(*) from public.tournament_entry e where not e.absent and e.series_id = any (array_agg(s.id)))::int,
         floor(3 * (select tables from public.tournament where id = p_tournament) * greatest(0, 20 - min(s.h)))::int
  from s group by s.d
$$;

-- Last day to enrol: four days before the tournament when the rules are checked (E.15.3).
create function public.tournament_signup_until(t public.tournament, s public.tournament_signup) returns date
language sql immutable set search_path = public as $$
  select case when s.check_rules then least(s.until_date, t.date_from - 4) else coalesce(s.until_date, t.date_from - 1) end
$$;

create or replace function public.tournament_signup_ok(p_tournament uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.tournament t
    join public.tournament_signup s on s.tournament_id = t.id
    join public.player p on p.id = p_player and p.active and p.deleted_at is null
    join public.club c on c.id = p.club_id
    left join public.province pr on pr.id = c.province_id
    where t.id = p_tournament and t.tabt_id is null and s.is_open
      and coalesce(public.tournament_signup_until(t, s), '9999-12-31') >= (now() at time zone 'Europe/Brussels')::date
      and coalesce(t.date_from, '9999-12-31') >= (now() at time zone 'Europe/Brussels')::date
      and case t.org_type when 'club' then t.org_id = c.id when 'province' then t.org_id = pr.id
                          when 'wing' then t.org_id = pr.wing_id else true end)
$$;

-- The series this player is in, also when the organiser added them.
create function public.tournament_player_series(p_tournament uuid, p_player uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct e.series_id), '{}')
  from public.tournament_entry e
  left join public.tournament_signup_entry m on m.entry_id = e.id
  where e.tournament_id = p_tournament
    and (m.player_id = p_player or nullif(e.member_id, '') = (select nullif(member_number, '') from public.player where id = p_player))
$$;

-- Why can this player not enrol in this series? null = go ahead.
create function public.tournament_enrol_reason(p_series uuid, p_player uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when not s.check_rules then null else coalesce(
           public.tournament_entry_reason(x.id, p.ranking, p.birth_date, public.tournament_player_series(x.tournament_id, p.id)),
           (select 'full' from public.tournament_room(x.tournament_id) r where r.day is not distinct from public.tournament_series_day(x) and r.entries >= r.room)) end
  from public.tournament_series x
  join public.tournament_signup s on s.tournament_id = x.tournament_id
  join public.player p on p.id = p_player
  where x.id = p_series
$$;

create or replace function public.tournament_signup_list(p_player uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.player_access(p_player) in ('self', 'family') then coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', t.id, 'name', t.name, 'date', t.date_from, 'venue', t.venue, 'until', public.tournament_signup_until(t, s), 'note', s.note,
      'rules', s.check_rules, 'organiser', public.org_name(t.org_type, t.org_id),
      'series', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', x.id, 'name', x.name, 'start', x.start_time, 'open', x.stage = 'registration', 'handicap', x.handicap,
          'count', (select count(*) from public.tournament_entry e where e.series_id = x.id and not e.absent),
          'mine', exists (select 1 from public.tournament_signup_entry m join public.tournament_entry e on e.id = m.entry_id where e.series_id = x.id and m.player_id = p_player),
          'listed', exists (select 1 from public.tournament_entry e where e.series_id = x.id and nullif(e.member_id, '') = nullif(p.member_number, '')),
          'reason', case when x.stage = 'registration' then public.tournament_enrol_reason(x.id, p_player) end)
          order by x.sort, x.start_time, x.name)
        from public.tournament_series x where x.tournament_id = t.id), '[]')) order by t.date_from nulls last)
    from public.tournament t join public.tournament_signup s on s.tournament_id = t.id
    join public.player p on p.id = p_player
    where public.tournament_signup_ok(t.id, p_player)), '[]') end
$$;

create or replace function public.tournament_enrol(p_series uuid, p_player uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  x public.tournament_series;
  p public.player;
  c public.club;
  v_entry uuid;
  v_reason text;
  v_series uuid[];
begin
  if coalesce(public.player_access(p_player), '') not in ('self', 'family') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into x from public.tournament_series where id = p_series;
  if not found or not public.tournament_signup_ok(x.tournament_id, p_player) then raise exception 'closed' using errcode = '22023'; end if;
  -- The organiser changes the same lists: one at a time, and their open screen sees a new revision.
  perform 1 from public.tournament where id = x.tournament_id for update;
  select * into x from public.tournament_series where id = p_series;
  if x.stage <> 'registration' then raise exception 'closed' using errcode = '22023'; end if;
  select * into p from public.player where id = p_player;
  select * into c from public.club where id = p.club_id;
  if p_on then
    if p_series = any (public.tournament_player_series(x.tournament_id, p_player)) then return; end if;
    v_reason := public.tournament_enrol_reason(p_series, p_player);
    if v_reason is not null then raise exception '%', v_reason using errcode = 'P0001'; end if;
    insert into public.tournament_entry (tournament_id, series_id, member_id, first_name, last_name, ranking, club_code, club_name, added_by_hand)
    values (x.tournament_id, p_series, nullif(p.member_number, ''), p.first_name, p.last_name, p.ranking, c.tabt_code, c.name, true)
    returning id into v_entry;
    insert into public.tournament_signup_entry (entry_id, player_id, user_id) values (v_entry, p_player, auth.uid());
  else
    delete from public.tournament_entry e using public.tournament_signup_entry m
    where m.entry_id = e.id and m.player_id = p_player and e.series_id = p_series;
    if not found then return; end if;
    -- E.15.6: no higher series without the own one.
    if (select check_rules from public.tournament_signup where tournament_id = x.tournament_id) then
      v_series := public.tournament_player_series(x.tournament_id, p_player);
      if exists (select 1 from unnest(v_series) o where public.tournament_entry_reason(o, p.ranking, p.birth_date, array_remove(v_series, o)) = 'ownFirst') then
        raise exception 'ownLast' using errcode = 'P0001';
      end if;
    end if;
  end if;
  update public.tournament set revision = revision + 1 where id = x.tournament_id;
  insert into public.tournament_log (tournament_id, user_id, what)
  values (x.tournament_id, auth.uid(), left(concat_ws(' ', p.first_name, p.last_name) || case when p_on then ' schrijft in voor ' else ' schrijft uit voor ' end || x.name, 500));
end;
$$;

-- The same rules for the organiser, on everybody who is in the lists: a warning, not a block.
create function public.tournament_entry_check(p_tournament uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_manage_tournament(p_tournament) then raise exception 'not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'days', coalesce((select jsonb_agg(to_jsonb(r) order by r.day) from public.tournament_room(p_tournament) r), '[]'),
    'reasons', coalesce((
      with e as (
        select x.id, x.series_id, x.ranking, p.birth_date,
               coalesce(nullif(x.member_id, ''), lower(concat_ws('|', x.last_name, x.first_name, x.club_name))) who
        from public.tournament_entry x left join public.player p on p.member_number = nullif(x.member_id, '')
        where x.tournament_id = p_tournament and not x.absent),
      w as (select who, array_agg(series_id) series from e group by who)
      select jsonb_object_agg(q.id, q.reason) from (
        select e.id, public.tournament_entry_reason(e.series_id, e.ranking, e.birth_date, array_remove(w.series, e.series_id)) reason
        from e join w using (who)) q where q.reason is not null), '{}'));
end;
$$;

-- 3. Handicap on the public live page -------------------------------------------------------------------
create or replace function public.tournament_public(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  with t as (select * from public.tournament where public_token = p_token),
       s as (select * from public.tournament_series where tournament_id = (select id from t) and published)
  select case when exists (select 1 from t) then jsonb_build_object(
    'tournament', (select jsonb_build_object('id', id, 'name', name, 'date_from', date_from, 'date_to', date_to,
                                             'venue', venue, 'tables', tables, 'revision', revision) from t),
    'series', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'start_time', start_time, 'format', format, 'gender', gender,
                          'handicap', handicap, 'qualifiers', qualifiers, 'best_of', best_of, 'stage', stage, 'photo_path', photo_path, 'closed_at', closed_at)
                          order by sort, start_time, name) from s), '[]'),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'series_id', e.series_id, 'first_name', e.first_name,
                          'last_name', e.last_name, 'ranking', e.ranking, 'club_name', e.club_name, 'absent', e.absent))
                          from public.tournament_entry e where e.series_id in (select id from s)), '[]'),
    'groups', coalesce((select jsonb_agg(to_jsonb(g) order by g.number) from public.tournament_group g where g.series_id in (select id from s)), '[]'),
    'group_entries', coalesce((select jsonb_agg(to_jsonb(x) order by x.position) from public.tournament_group_entry x
                                join public.tournament_group g on g.id = x.group_id where g.series_id in (select id from s)), '[]'),
    'matches', coalesce((select jsonb_agg(to_jsonb(m) - 'wo_reason' order by m.number) from public.tournament_match m where m.series_id in (select id from s)), '[]'))
  end
$$;

-- 4. Ranking over several tournaments ----------------------------------------------------------------------
create table public.tournament_ranking (
  id uuid primary key default gen_random_uuid(),
  org_type text not null check (org_type in ('club', 'province', 'wing', 'federation')),
  org_id uuid not null,
  name text not null check (char_length(name) between 1 and 120),
  best int not null default 8 check (best between 1 and 50),        -- how many results count (H.4.4)
  per_series boolean not null default true,                          -- a ranking per series name, or all together
  points int[] check (cardinality(points) between 1 and 64),         -- points for place 1, 2, 3 ...; null = table H.4.2
  public_token text not null unique default encode(gen_random_bytes(12), 'hex'),
  standings jsonb not null default '[]',                              -- worked out by the app when a series ends
  updated_at timestamptz,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index tournament_ranking_org_idx on public.tournament_ranking (org_type, org_id);
create index tournament_ranking_standings_idx on public.tournament_ranking using gin (standings jsonb_path_ops);
create table public.tournament_ranking_tournament (
  ranking_id uuid not null references public.tournament_ranking (id) on delete cascade,
  tournament_id uuid not null references public.tournament (id) on delete cascade,
  primary key (ranking_id, tournament_id)
);
create index tournament_ranking_tournament_idx on public.tournament_ranking_tournament (tournament_id);
alter table public.tournament_ranking enable row level security;
alter table public.tournament_ranking_tournament enable row level security;
create function public.can_manage_ranking(p_ranking uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.tournament_ranking r where r.id = p_ranking and public.can_manage_org_tournaments(r.org_type, r.org_id))
$$;
create policy tournament_ranking_all on public.tournament_ranking for all to authenticated
  using (public.can_manage_org_tournaments(org_type, org_id)) with check (public.can_manage_org_tournaments(org_type, org_id));
create policy tournament_ranking_tournament_all on public.tournament_ranking_tournament for all to authenticated
  using (public.can_manage_ranking(ranking_id)) with check (public.can_manage_ranking(ranking_id) and public.can_manage_tournament(tournament_id));
revoke all on public.tournament_ranking, public.tournament_ranking_tournament from anon, authenticated;
grant select, delete on public.tournament_ranking to authenticated;
grant insert (org_type, org_id, name, best, per_series, points) on public.tournament_ranking to authenticated;
grant update (name, best, per_series, points, standings, updated_at) on public.tournament_ranking to authenticated;
grant select, insert, delete on public.tournament_ranking_tournament to authenticated;

-- For everybody with the link, without member numbers.
create function public.tournament_ranking_public(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', r.name, 'best', r.best, 'organiser', public.org_name(r.org_type, r.org_id), 'updated_at', r.updated_at,
    'tournaments', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'date', t.date_from) order by t.date_from, t.name)
                             from public.tournament_ranking_tournament x join public.tournament t on t.id = x.tournament_id where x.ranking_id = r.id), '[]'),
    'standings', coalesce((select jsonb_agg(jsonb_set(g, '{rows}', coalesce((select jsonb_agg(l - 'member_id' order by o) from jsonb_array_elements(g->'rows') with ordinality q (l, o)), '[]')) order by n)
                           from jsonb_array_elements(r.standings) with ordinality z (g, n)), '[]'))
  from public.tournament_ranking r where r.public_token = p_token
$$;

-- Where a player stands, for the Agenda screen.
create function public.my_tournament_rankings(p_player uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.player_access(p_player) in ('self', 'family') then coalesce((
    select jsonb_agg(jsonb_build_object('name', r.name, 'token', r.public_token, 'series', g->>'series', 'place', l->'place', 'points', l->'points') order by r.name, g->>'series')
    from public.player p
    join public.tournament_ranking r on r.updated_at > now() - interval '1 year'
      and r.standings @> jsonb_build_array(jsonb_build_object('rows', jsonb_build_array(jsonb_build_object('member_id', p.member_number))))
    cross join jsonb_array_elements(r.standings) g
    cross join jsonb_array_elements(g->'rows') l
    where p.id = p_player and p.member_number <> '' and l->>'member_id' = p.member_number), '[]') end
$$;

revoke execute on function public.tournament_entry_reason(uuid, text, date, uuid[]), public.tournament_room(uuid),
  public.tournament_series_day(public.tournament_series), public.tournament_player_series(uuid, uuid),
  public.tournament_enrol_reason(uuid, uuid), public.tournament_entry_check(uuid), public.can_manage_ranking(uuid),
  public.tournament_ranking_public(text), public.my_tournament_rankings(uuid) from public, anon, authenticated;
grant execute on function public.tournament_entry_check(uuid), public.can_manage_ranking(uuid), public.my_tournament_rankings(uuid) to authenticated;
grant execute on function public.tournament_ranking_public(text) to anon, authenticated;

notify pgrst, 'reload schema';
