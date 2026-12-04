-- New features (Nico, 2026-12-04):
--   A. head-to-head per opponent (this season from public.match, earlier seasons from TabT);
--   B. interclub preparation: own players against the players of the opposing team;
--   C. availability for interclub per match day (player or parent), staff notified;
--   D. personal goals per player, linked to exercises;
--   E. ranking history per season (TabT).

-- ---------------------------------------------------------------------------
-- E. Ranking per TabT season (27 = 2026-2027). Filled by the nightly TabT import.
-- ---------------------------------------------------------------------------
create table public.player_ranking (
  player_id uuid not null references public.player (id) on delete cascade,
  season integer not null,
  ranking text not null,
  first_seen date not null default current_date,
  primary key (player_id, season, ranking)
);
alter table public.player_ranking enable row level security;
-- Rankings are public in TabT: whoever sees the player sees the ranking.
create policy player_ranking_select on public.player_ranking for select to authenticated
  using (public.can_view_player(player_id));
grant select on public.player_ranking to authenticated;

-- ---------------------------------------------------------------------------
-- A. Individual results of earlier seasons (interclub and tournaments) of app clubs.
--    The current season stays in public.match (with set scores and coach notes).
-- ---------------------------------------------------------------------------
create table public.tabt_result (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.player (id) on delete cascade,
  season integer not null,
  date date not null,
  competition text not null check (competition in ('C', 'T')), -- C = interclub, T = tournament
  label text,
  opponent_member text,
  opponent_name text,
  opponent_ranking text,
  won boolean,
  set_for smallint,
  set_against smallint,
  tabt_key text not null unique
);
create index tabt_result_player_opponent_idx on public.tabt_result (player_id, opponent_member);
alter table public.tabt_result enable row level security;
create policy tabt_result_select on public.tabt_result for select to authenticated
  using (public.can_view_player_details(player_id));
grant select on public.tabt_result to authenticated;

alter table public.club add column if not exists tabt_history_at timestamptz;
create index if not exists match_player_opponent_idx on public.match (player_id, opponent_member);

-- Head-to-head of one player against one opponent (TabT member number).
-- Security invoker: the row rules decide what the viewer sees.
create or replace function public.head_to_head(p_player uuid, p_opponent text)
returns jsonb
language sql
stable
set search_path = public
as $$
  with games as (
    select e.date, e.kind::text as kind, e.name as label, m.won, m.sets, m.set_score, m.opponent_name, m.opponent_ranking,
           m.id as match_id, e.id as event_id,
           (select jsonb_agg(jsonb_build_object('kind', n.kind, 'text', n.text) order by n.kind)
              from public.match_note n where n.match_id = m.id) as notes
    from public.match m join public.event e on e.id = m.event_id
    where m.player_id = p_player and m.opponent_member = p_opponent
    union all
    select r.date, case r.competition when 'T' then 'tournament' else 'interclub' end, r.label, r.won, null,
           case when r.set_for is not null then r.set_for || '-' || r.set_against end,
           r.opponent_name, r.opponent_ranking, null, null, null
    from public.tabt_result r
    where r.player_id = p_player and r.opponent_member = p_opponent
  )
  select jsonb_build_object(
    'opponent', (select opponent_name from games where opponent_name is not null order by date desc limit 1),
    'ranking', (select opponent_ranking from games where opponent_ranking is not null order by date desc limit 1),
    'opponent_player', (select p.id from public.player p where p.member_number = p_opponent),
    'played', (select count(*) from games),
    'won', (select count(*) from games where won),
    'games', coalesce((select jsonb_agg(to_jsonb(g) order by g.date desc) from games g), '[]')
  )
$$;
grant execute on function public.head_to_head(uuid, text) to authenticated;

-- All opponents of one player with the balance (both sources), most played first.
create or replace function public.player_opponents(p_player uuid)
returns table (member text, name text, ranking text, played integer, won integer, last_date date)
language sql
stable
set search_path = public
as $$
  with games as (
    select m.opponent_member as member, m.opponent_name as name, m.opponent_ranking as ranking, m.won, e.date
    from public.match m join public.event e on e.id = m.event_id
    where m.player_id = p_player and m.opponent_member is not null
    union all
    select r.opponent_member, r.opponent_name, r.opponent_ranking, r.won, r.date
    from public.tabt_result r
    where r.player_id = p_player and r.opponent_member is not null
  )
  select member,
         (array_agg(name order by date desc) filter (where name is not null))[1],
         (array_agg(ranking order by date desc) filter (where ranking is not null))[1],
         count(*)::int, count(*) filter (where won)::int, max(date)
  from games
  group by member
  order by count(*) desc, max(date) desc
$$;
grant execute on function public.player_opponents(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- B. Interclub preparation: who played for the opposing team this season.
-- ---------------------------------------------------------------------------
alter table public.event add column if not exists opponent_club text;
alter table public.event add column if not exists tabt_division_id integer;

create table public.event_opponent (
  event_id uuid not null references public.event (id) on delete cascade,
  member text not null,
  name text,
  ranking text,
  appearances integer not null default 0,
  primary key (event_id, member)
);
alter table public.event_opponent enable row level security;
create policy event_opponent_select on public.event_opponent for select to authenticated
  using (public.can_view_event(event_id));
grant select on public.event_opponent to authenticated;

-- Staff who prepare a match: coaches of the event, club manager, head trainer, coach, trainers.
create or replace function public.can_prepare_event(p_event uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.event e
    where e.id = p_event and (
      public.is_admin()
      or public.is_event_coach(e.id)
      or public.has_club_role(e.club_id, array['club_manager', 'head_trainer', 'coach', 'trainer']::public.app_role[])
    )
  )
$$;
grant execute on function public.can_prepare_event(uuid) to authenticated;

-- Our team name in an interclub event.
create or replace function public.event_own_team(e public.event)
returns text
language sql
immutable
as $$ select case when e.is_home then e.home_team else e.away_team end $$;

-- Players of the club who played for our team this season (latest first by appearances).
create or replace function public.team_players(p_event uuid)
returns table (player_id uuid, appearances integer)
language sql
stable
security definer
set search_path = public
as $$
  with ev as (select * from public.event where id = p_event)
  select ep.player_id, count(*)::int
  from ev
  join public.event o on o.club_id = ev.club_id and o.kind = 'interclub'
    and public.event_own_team(o) = public.event_own_team(ev)
    and o.date >= (case when extract(month from ev.date) >= 7
                        then make_date(extract(year from ev.date)::int, 7, 1)
                        else make_date(extract(year from ev.date)::int - 1, 7, 1) end)
    and o.date <= ev.date
  join public.event_player ep on ep.event_id = o.id
  group by ep.player_id
$$;
revoke all on function public.team_players(uuid) from public, anon;
grant execute on function public.team_players(uuid) to authenticated;

-- Preparation sheet: own players (team players + whoever said they can play) against the
-- opposing team's players, with the head-to-head balance of each pair.
create or replace function public.interclub_preparation(p_event uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  if not public.can_prepare_event(p_event) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  with ev as (select * from public.event where id = p_event),
  ours as (
    select p.id, p.first_name, p.last_name, p.ranking, p.member_number,
           coalesce(tp.appearances, 0) as appearances, a.status::text as availability, a.note as availability_note
    from public.player p
    left join public.team_players(p_event) tp on tp.player_id = p.id
    left join public.event_availability a on a.event_id = p_event and a.player_id = p.id
    where p.club_id = (select club_id from ev)
      and (tp.player_id is not null or a.player_id is not null)
  ),
  theirs as (
    select o.member, o.name, o.ranking, o.appearances from public.event_opponent o where o.event_id = p_event
  ),
  pairs as (
    select g.player_id, g.member, count(*)::int as played, count(*) filter (where g.won)::int as won
    from (
      select m.player_id, m.opponent_member as member, m.won from public.match m
      where m.player_id in (select id from ours) and m.opponent_member in (select member from theirs)
      union all
      select r.player_id, r.opponent_member, r.won from public.tabt_result r
      where r.player_id in (select id from ours) and r.opponent_member in (select member from theirs)
    ) g
    group by g.player_id, g.member
  )
  select jsonb_build_object(
    'own_team', (select public.event_own_team(ev) from ev),
    'opponent_team', (select case when ev.is_home then ev.away_team else ev.home_team end from ev),
    'ours', coalesce((select jsonb_agg(jsonb_build_object(
                'id', o.id, 'name', o.first_name || ' ' || o.last_name, 'ranking', o.ranking,
                'appearances', o.appearances, 'availability', o.availability, 'note', o.availability_note)
              order by public.ranking_value(o.ranking) nulls last, o.last_name) from ours o), '[]'),
    'theirs', coalesce((select jsonb_agg(jsonb_build_object(
                'member', t.member, 'name', t.name, 'ranking', t.ranking, 'appearances', t.appearances)
              order by public.ranking_value(t.ranking) nulls last, t.name) from theirs t), '[]'),
    'pairs', coalesce((select jsonb_agg(to_jsonb(x)) from pairs x), '[]')
  ) into v;
  return v;
end;
$$;
grant execute on function public.interclub_preparation(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- C. Availability per interclub match day.
-- ---------------------------------------------------------------------------
create type public.availability_status as enum ('yes', 'maybe', 'no');

create table public.event_availability (
  event_id uuid not null references public.event (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  status public.availability_status not null,
  note text check (char_length(note) <= 300),
  updated_by uuid references public.profile (id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now(),
  primary key (event_id, player_id)
);
create index event_availability_player_idx on public.event_availability (player_id);
alter table public.event_availability enable row level security;
create policy event_availability_select on public.event_availability for select to authenticated
  using (public.speaks_for_player(player_id) or public.can_prepare_event(event_id));
grant select on public.event_availability to authenticated;

-- Upcoming interclub matches a player can answer for: the club's matches of the next 6 weeks,
-- the teams the player played for this season first.
create or replace function public.availability_events(p_player uuid)
returns table (event_id uuid, date date, start_time time, name text, own_team text, is_home boolean,
               my_team boolean, status text, note text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_club uuid;
  v_today date := (now() at time zone 'Europe/Brussels')::date;
begin
  if not (public.speaks_for_player(p_player) or public.player_access(p_player) = 'staff') then
    return;
  end if;
  select club_id into v_club from public.player where id = p_player;
  return query
    with teams as (
      select distinct public.event_own_team(o) as team
      from public.event_player ep join public.event o on o.id = ep.event_id
      where ep.player_id = p_player and o.kind = 'interclub'
        and o.date >= v_today - 365
    )
    select e.id, e.date, e.start_time, e.name, public.event_own_team(e), e.is_home,
           exists (select 1 from teams t where t.team = public.event_own_team(e)),
           a.status::text, a.note
    from public.event e
    left join public.event_availability a on a.event_id = e.id and a.player_id = p_player
    where e.club_id = v_club and e.kind = 'interclub' and e.date between v_today and v_today + 42
    order by e.date, e.start_time nulls last, e.name;
end;
$$;
grant execute on function public.availability_events(uuid) to authenticated;

create or replace function public.set_availability(p_event uuid, p_player uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  e public.event;
  v_old text;
  v_name text;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 300), '');
begin
  if not (public.speaks_for_player(p_player) or public.can_prepare_event(p_event)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into e from public.event where id = p_event;
  if not found or e.kind <> 'interclub' or e.club_id <> (select club_id from public.player where id = p_player)
     or e.date < (now() at time zone 'Europe/Brussels')::date then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select status::text into v_old from public.event_availability where event_id = p_event and player_id = p_player;
  if p_status is null or p_status = '' then
    delete from public.event_availability where event_id = p_event and player_id = p_player;
    return;
  end if;
  insert into public.event_availability (event_id, player_id, status, note, updated_by, updated_at)
  values (p_event, p_player, p_status::public.availability_status, v_note, auth.uid(), now())
  on conflict (event_id, player_id) do update
    set status = excluded.status, note = excluded.note, updated_by = excluded.updated_by, updated_at = now();

  -- Somebody cannot play: tell the coaches of the match (or else the club's coaches,
  -- or else the club manager), not the person who entered it.
  if p_status = 'no' and v_old is distinct from 'no' then
    select first_name || ' ' || last_name into v_name from public.player where id = p_player;
    insert into public.notification (user_id, kind, payload)
    select distinct r.user_id, 'availability',
           jsonb_build_object('event_id', p_event, 'event', e.name, 'date', e.date, 'player', v_name,
                              'player_id', p_player, 'note', coalesce(v_note, ''))
    from (
      select ec.user_id from public.event_coach ec where ec.event_id = p_event
      union
      select ra.user_id from public.role_assignment ra
      where not exists (select 1 from public.event_coach ec where ec.event_id = p_event)
        and ra.club_id = e.club_id and ra.role = 'coach' and public.in_range(ra.valid_from, ra.valid_to)
      union
      select ra.user_id from public.role_assignment ra
      where not exists (select 1 from public.event_coach ec where ec.event_id = p_event)
        and not exists (select 1 from public.role_assignment c where c.club_id = e.club_id and c.role = 'coach'
                        and public.in_range(c.valid_from, c.valid_to))
        and ra.club_id = e.club_id and ra.role = 'club_manager' and public.in_range(ra.valid_from, ra.valid_to)
    ) r
    where r.user_id is distinct from auth.uid();
  end if;
end;
$$;
grant execute on function public.set_availability(uuid, uuid, text, text) to authenticated;

-- Overview for staff: every answer for one match.
create or replace function public.event_availability_list(p_event uuid)
returns table (player_id uuid, name text, ranking text, status text, note text, updated_at timestamptz, in_team boolean)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.can_prepare_event(p_event) then
    return;
  end if;
  return query
    select p.id, p.first_name || ' ' || p.last_name, p.ranking, a.status::text, a.note, a.updated_at,
           tp.player_id is not null
    from public.player p
    left join public.event_availability a on a.event_id = p_event and a.player_id = p.id
    left join public.team_players(p_event) tp on tp.player_id = p.id
    where p.club_id = (select club_id from public.event where id = p_event)
      and (a.player_id is not null or tp.player_id is not null)
    order by case a.status when 'yes' then 0 when 'maybe' then 1 when 'no' then 3 else 2 end,
             public.ranking_value(p.ranking) nulls last, p.last_name;
end;
$$;
grant execute on function public.event_availability_list(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- D. Personal goals per player.
-- ---------------------------------------------------------------------------
create table public.player_goal (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.player (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  note text check (char_length(note) <= 1000),
  target_date date,
  status text not null default 'open' check (status in ('open', 'achieved', 'dropped')),
  progress smallint check (progress between 1 and 5),
  created_by uuid references public.profile (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz
);
create index player_goal_player_idx on public.player_goal (player_id, status);
create index player_goal_created_by_idx on public.player_goal (created_by);
alter table public.player_goal enable row level security;
create policy player_goal_select on public.player_goal for select to authenticated
  using (public.can_view_player_details(player_id));
create policy player_goal_insert on public.player_goal for insert to authenticated
  with check (public.player_access(player_id) = 'staff');
create policy player_goal_update on public.player_goal for update to authenticated
  using (public.player_access(player_id) = 'staff') with check (public.player_access(player_id) = 'staff');
create policy player_goal_delete on public.player_goal for delete to authenticated
  using (public.player_access(player_id) = 'staff');
grant select, insert, update, delete on public.player_goal to authenticated;

create table public.player_goal_exercise (
  goal_id uuid not null references public.player_goal (id) on delete cascade,
  exercise_id uuid not null references public.exercise (id) on delete cascade,
  primary key (goal_id, exercise_id)
);
create index player_goal_exercise_exercise_idx on public.player_goal_exercise (exercise_id);
alter table public.player_goal_exercise enable row level security;
create policy player_goal_exercise_select on public.player_goal_exercise for select to authenticated
  using (exists (select 1 from public.player_goal g where g.id = goal_id and public.can_view_player_details(g.player_id)));
create policy player_goal_exercise_write on public.player_goal_exercise for all to authenticated
  using (exists (select 1 from public.player_goal g where g.id = goal_id and public.player_access(g.player_id) = 'staff'))
  with check (exists (select 1 from public.player_goal g where g.id = goal_id and public.player_access(g.player_id) = 'staff'));
grant select, insert, update, delete on public.player_goal_exercise to authenticated;

-- Keep updated_at and closed_at right.
create or replace function public.touch_player_goal() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  if new.status <> 'open' and (tg_op = 'INSERT' or old.status = 'open') then
    new.closed_at := now();
  elsif new.status = 'open' then
    new.closed_at := null;
  end if;
  return new;
end;
$$;
create trigger player_goal_touch before insert or update on public.player_goal
  for each row execute function public.touch_player_goal();
