-- Live matches (Nico, 2026-12-05): a LIVE button next to the chat shows today's matches.
-- TabT has no live scores, so someone at the table (coach, trainer, the player or a parent)
-- taps every point. Followers see it at once through Supabase Realtime.
--   * players, parents, trainers, coaches and club managers follow their own club's matches;
--   * provincial trainers/managers, wing TDs and the national TD follow the players of their
--     selections (province and wing groups), wherever they play;
--   * someone with several roles sees everything together.
-- The score is kept as one string of points ('w' = our player, 'l' = the opponent); sets and
-- the current set follow from the 11-points-2-ahead rule, so undo is simply "drop the last".
-- After the match the official TabT result (nightly sync) stays the source of truth.

create table public.live_game (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.event (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  match_id uuid references public.match (id) on delete set null,
  opponent_name text check (char_length(opponent_name) <= 120),
  table_no smallint check (table_no between 1 and 99),
  best_of smallint not null default 5 check (best_of in (3, 5, 7)),
  points text not null default '' check (points ~ '^[wl]*$' and char_length(points) <= 400),
  -- Derived from points by the trigger below (handy for lists and realtime payloads).
  sets text[] not null default '{}',
  sets_us smallint not null default 0,
  sets_them smallint not null default 0,
  cur_us smallint not null default 0,
  cur_them smallint not null default 0,
  status text not null default 'live' check (status in ('live', 'done')),
  started_by uuid references public.profile (id) on delete set null default auth.uid(),
  updated_by uuid references public.profile (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index live_game_event_idx on public.live_game (event_id);
create index live_game_player_idx on public.live_game (player_id);
create index live_game_match_idx on public.live_game (match_id);
create index live_game_started_by_idx on public.live_game (started_by);
create index live_game_updated_by_idx on public.live_game (updated_by);
create index live_game_day_idx on public.live_game (created_at);

-- Notifications on or off per match (event): a message after every set and every game.
create table public.live_follow (
  user_id uuid not null references public.profile (id) on delete cascade default auth.uid(),
  event_id uuid not null references public.event (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, event_id)
);
create index live_follow_event_idx on public.live_follow (event_id);

create or replace function public.brussels_today() returns date
language sql stable as $$ select (now() at time zone 'Europe/Brussels')::date $$;

-- ---------------------------------------------------------------------------
-- Score from a string of points
-- ---------------------------------------------------------------------------
create or replace function public.live_score(p_points text, p_best_of smallint default 5,
  out sets text[], out sets_us smallint, out sets_them smallint, out cur_us smallint, out cur_them smallint,
  out finished boolean)
language plpgsql immutable as $$
declare
  c text;
  us int := 0;
  them int := 0;
  need int := (p_best_of / 2) + 1;
begin
  sets := '{}';
  sets_us := 0;
  sets_them := 0;
  finished := false;
  foreach c in array regexp_split_to_array(coalesce(p_points, ''), '') loop
    exit when c = '' or finished;
    if c = 'w' then us := us + 1; else them := them + 1; end if;
    if greatest(us, them) >= 11 and abs(us - them) >= 2 then
      sets := sets || (us || '-' || them);
      if us > them then sets_us := sets_us + 1; else sets_them := sets_them + 1; end if;
      us := 0;
      them := 0;
      finished := sets_us >= need or sets_them >= need;
    end if;
  end loop;
  cur_us := us;
  cur_them := them;
end;
$$;

-- Points that give one set score, in an order that ends exactly at that score:
-- alternate up to the loser's points, then the rest for the winner (11-8, 13-11, ...).
create or replace function public.live_set_points(p_us int, p_them int) returns text
language plpgsql immutable as $$
declare
  lo int := least(p_us, p_them);
begin
  if p_us < 0 or p_them < 0 or greatest(p_us, p_them) < 11 or abs(p_us - p_them) < 2
     or (greatest(p_us, p_them) > 11 and abs(p_us - p_them) <> 2) then
    raise exception 'invalid set score %-%', p_us, p_them using errcode = '22023';
  end if;
  return repeat('wl', lo) || repeat(case when p_us > p_them then 'w' else 'l' end, abs(p_us - p_them));
end;
$$;

create or replace function public.live_game_derive() returns trigger
language plpgsql as $$
declare
  s record;
begin
  s := public.live_score(new.points, new.best_of);
  new.sets := s.sets;
  new.sets_us := s.sets_us;
  new.sets_them := s.sets_them;
  new.cur_us := s.cur_us;
  new.cur_them := s.cur_them;
  -- A finished game is done; undoing the last point reopens it.
  if s.finished then
    new.status := 'done';
  elsif tg_op = 'UPDATE' and old.points is distinct from new.points then
    new.status := 'live';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger live_game_derive before insert or update on public.live_game
  for each row execute function public.live_game_derive();

-- ---------------------------------------------------------------------------
-- Who follows what
-- ---------------------------------------------------------------------------
-- Own club: any role in the club, a player of the club (own login) or a parent of one.
create or replace function public.is_club_member(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
      select 1 from public.role_assignment
      where user_id = (select auth.uid()) and club_id = p_club and public.in_range(valid_from, valid_to))
    or exists (select 1 from public.player where club_id = p_club and user_id = (select auth.uid()) and active)
    or exists (
      select 1 from public.parent_child pc join public.player p on p.id = pc.player_id
      where pc.parent_id = (select auth.uid()) and p.club_id = p_club)
$$;

-- The player is in a province or wing selection this user trains or is responsible for.
create or replace function public.follows_selection_player(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.group_member gm
    join public.training_group g on g.id = gm.group_id
    join public.season s on s.id = g.season_id and s.is_current
    where gm.player_id = p_player and public.in_range(gm.valid_from, gm.valid_to)
      and (g.province_id is not null or g.wing_id is not null)
      and (
        public.is_group_trainer(g.id)
        or (g.province_id is not null and public.has_regional_access_to_province(g.province_id))
        or (g.wing_id is not null and exists (
          select 1 from public.role_assignment ra join public.wing w on w.id = g.wing_id
          where ra.user_id = (select auth.uid()) and public.in_range(ra.valid_from, ra.valid_to)
            and ((ra.role = 'technical_director' and ra.wing_id = w.id)
                 or (ra.role = 'national_technical_director' and ra.federation_id = w.federation_id))))
      )
  )
$$;

create or replace function public.can_follow_event(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.event e
    where e.id = p_event and (public.is_admin() or public.is_club_member(e.club_id) or public.can_view_event(e.id))
  )
$$;

-- Who may tap the score: club staff and coaches of the event, the club's own players and
-- their parents (they are the ones at the table), and selection staff for their players.
create or replace function public.can_enter_live(p_event uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.event e
    where e.id = p_event and (
      public.is_admin()
      or public.is_event_coach(e.id)
      or public.is_club_member(e.club_id)
      or (p_player is not null and public.follows_selection_player(p_player))
    )
  )
$$;

alter table public.live_game enable row level security;
create policy live_game_select on public.live_game for select to authenticated
  using (public.can_follow_event(event_id) or public.follows_selection_player(player_id));
-- Changes only through the functions below.
grant select on public.live_game to authenticated;

alter table public.live_follow enable row level security;
create policy live_follow_own on public.live_follow for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (public.can_follow_event(event_id) or exists (
    select 1 from public.live_game g where g.event_id = live_follow.event_id and public.follows_selection_player(g.player_id))));
grant select, insert, delete on public.live_follow to authenticated;

-- Realtime: followers' screens refresh when a point is tapped.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'live_game') then
    alter publication supabase_realtime add table public.live_game;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Entering the score
-- ---------------------------------------------------------------------------
create or replace function public.live_start(p_event uuid, p_player uuid, p_opponent text default null,
  p_table smallint default null, p_best_of smallint default 5) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_match uuid;
begin
  if not public.can_enter_live(p_event, p_player) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.player where id = p_player) then
    raise exception 'unknown player' using errcode = '22023';
  end if;
  -- Same player already live in this event: continue that game.
  select id into v_id from public.live_game
  where event_id = p_event and player_id = p_player and status = 'live' limit 1;
  if v_id is not null then
    return v_id;
  end if;
  -- An existing match without a result (tournament typed in advance) gets linked.
  select m.id into v_match from public.match m
  where m.event_id = p_event and m.player_id = p_player and m.won is null and cardinality(m.sets) = 0
    and not exists (select 1 from public.live_game lg where lg.match_id = m.id)
  limit 1;
  insert into public.live_game (event_id, player_id, match_id, opponent_name, table_no, best_of)
  values (p_event, p_player, v_match, nullif(trim(p_opponent), ''), p_table, coalesce(p_best_of, 5))
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.live_edit_allowed(p_game uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.live_game g where g.id = p_game and public.can_enter_live(g.event_id, g.player_id))
$$;

-- p_action: 'w' / 'l' (a point), 'undo', or 'set' with p_us/p_them (a whole set typed in).
create or replace function public.live_point(p_game uuid, p_action text, p_us int default null, p_them int default null)
returns public.live_game
language plpgsql security definer set search_path = public as $$
declare
  g public.live_game;
begin
  if not public.live_edit_allowed(p_game) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into g from public.live_game where id = p_game for update;
  if p_action in ('w', 'l') then
    if g.status = 'done' then
      return g;
    end if;
    g.points := g.points || p_action;
  elsif p_action = 'undo' then
    g.points := left(g.points, greatest(char_length(g.points) - 1, 0));
  elsif p_action = 'set' then
    if g.status = 'done' then
      return g;
    end if;
    -- A typed set replaces the points of the set in progress.
    g.points := left(g.points, char_length(g.points) - (g.cur_us + g.cur_them))
                || public.live_set_points(p_us, p_them);
  else
    raise exception 'unknown action' using errcode = '22023';
  end if;
  update public.live_game set points = g.points, updated_by = (select auth.uid())
  where id = p_game returning * into g;
  return g;
end;
$$;

create or replace function public.live_delete(p_game uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.live_edit_allowed(p_game) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  delete from public.live_game where id = p_game;
end;
$$;

-- ---------------------------------------------------------------------------
-- After every set and every game: a notification to whoever switched them on for this
-- match (not per point: too many). When a game ends, the result goes into the match of a
-- hand-made event (tournament, abroad) for those who may edit it. TabT events keep TabT.
-- ---------------------------------------------------------------------------
create or replace function public.live_game_finished() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  e public.event;
  v_name text;
  v_done boolean := new.status = 'done' and old.status <> 'done';
begin
  if not v_done and cardinality(new.sets) <= cardinality(old.sets) then
    return new;
  end if;
  select * into e from public.event where id = new.event_id;
  if v_done and e.tabt_unique_id is null and e.kind <> 'interclub' and public.can_edit_event(e.id) then
    if new.match_id is null then
      insert into public.match (event_id, player_id, opponent_name, sets, won)
      values (e.id, new.player_id, new.opponent_name, new.sets, new.sets_us > new.sets_them)
      returning id into new.match_id;
    else
      update public.match set sets = new.sets, won = new.sets_us > new.sets_them,
        opponent_name = coalesce(opponent_name, new.opponent_name)
      where id = new.match_id and cardinality(sets) = 0;
    end if;
  end if;
  select first_name || ' ' || last_name into v_name from public.player where id = new.player_id;
  insert into public.notification (user_id, kind, payload)
  select f.user_id, case when v_done then 'live_result' else 'live_set' end, jsonb_build_object(
    'event_id', e.id, 'event', e.name, 'player', v_name, 'opponent', new.opponent_name,
    'set', cardinality(new.sets), 'set_score', new.sets[cardinality(new.sets)],
    'score', new.sets_us || '-' || new.sets_them)
  from public.live_follow f
  where f.event_id = e.id and f.user_id is distinct from (select auth.uid());
  return new;
end;
$$;
create trigger live_game_finished before update on public.live_game
  for each row execute function public.live_game_finished();

-- Tagging a linked match (match tagger) fills in the live score too.
create or replace function public.live_from_tags() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_match uuid := coalesce(new.match_id, old.match_id);
begin
  if exists (select 1 from public.live_game where match_id = v_match) then
    update public.live_game set points = coalesce((
      select string_agg(case when outcome = 'won' then 'w' else 'l' end, '' order by seq)
      from public.match_point where match_id = v_match), '')
    where match_id = v_match;
  end if;
  return null;
end;
$$;
create trigger live_from_tags after insert or update or delete on public.match_point
  for each row execute function public.live_from_tags();

-- ---------------------------------------------------------------------------
-- Lists for the LIVE screen
-- ---------------------------------------------------------------------------
-- Events of the user's own clubs from today and the 3 days before (finished matches stay
-- visible for 3 days, Nico 2026-12-05), with the live team score.
create or replace function public.live_club_events(p_day date default null)
returns table (event_id uuid, date date, kind public.event_kind, name text, club_name text, home_team text, away_team text,
               is_home boolean, start_time time, tabt_score text, games_live int, games_won int, games_lost int,
               following boolean)
language sql stable security definer set search_path = public as $$
  with my_clubs as (
    select club_id from public.role_assignment
    where user_id = (select auth.uid()) and club_id is not null and public.in_range(valid_from, valid_to)
    union select club_id from public.player where user_id = (select auth.uid()) and active
    union select p.club_id from public.parent_child pc join public.player p on p.id = pc.player_id
          where pc.parent_id = (select auth.uid())
  )
  select e.id, e.date, e.kind, e.name, c.name, e.home_team, e.away_team, e.is_home, e.start_time, e.score,
         count(*) filter (where g.status = 'live')::int,
         count(*) filter (where g.status = 'done' and g.sets_us > g.sets_them)::int,
         count(*) filter (where g.status = 'done' and g.sets_us < g.sets_them)::int,
         exists (select 1 from public.live_follow f where f.event_id = e.id and f.user_id = (select auth.uid()))
  from public.event e
  join public.club c on c.id = e.club_id
  left join public.live_game g on g.event_id = e.id
  where e.club_id in (select club_id from my_clubs)
    and e.date between coalesce(p_day, public.brussels_today()) - 3 and coalesce(p_day, public.brussels_today())
  group by e.id, c.name
  order by e.date desc, count(*) filter (where g.status = 'live') desc, e.start_time nulls last, e.name
$$;

-- Games of selection players (province and wing groups the user is responsible for) from
-- today and the 3 days before.
create or replace function public.live_selection_games(p_day date default null)
returns table (game_id uuid, day date, event_id uuid, event_name text, player_id uuid, player_name text, club_name text,
               group_name text, opponent_name text, sets text[], sets_us smallint, sets_them smallint,
               cur_us smallint, cur_them smallint, status text, updated_at timestamptz)
language sql stable security definer set search_path = public as $$
  select * from (
  select distinct on (g.id) g.id as gid, (g.created_at at time zone 'Europe/Brussels')::date as gday, e.id as eid,
         e.name as ename, p.id as pid, p.first_name || ' ' || p.last_name as pname, c.name as cname, tg.name as gname,
         g.opponent_name as opp, g.sets as gsets, g.sets_us as sus, g.sets_them as sthem, g.cur_us as cus,
         g.cur_them as cthem, g.status as gstatus, g.updated_at as gupd
  from public.live_game g
  join public.event e on e.id = g.event_id
  join public.player p on p.id = g.player_id
  join public.club c on c.id = p.club_id
  join public.group_member gm on gm.player_id = p.id and public.in_range(gm.valid_from, gm.valid_to)
  join public.training_group tg on tg.id = gm.group_id and (tg.province_id is not null or tg.wing_id is not null)
  join public.season s on s.id = tg.season_id and s.is_current
  where (g.created_at at time zone 'Europe/Brussels')::date
          between coalesce(p_day, public.brussels_today()) - 3 and coalesce(p_day, public.brussels_today())
    and public.follows_selection_player(p.id)
  order by g.id, tg.name
  ) x order by x.gday desc, x.gstatus desc, x.gupd desc
$$;

-- Number of games live right now that this user follows (badge on the LIVE button).
create or replace function public.live_count() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.live_game g
  join public.event e on e.id = g.event_id
  where g.status = 'live'
    and g.created_at > now() - interval '12 hours'
    and (public.is_club_member(e.club_id) or public.follows_selection_player(g.player_id))
$$;

-- One event on the LIVE screen: event, games with player names, and (for those who may
-- enter scores) the club's players and the expected opponents to start a game.
create or replace function public.live_event_info(p_event uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  e public.event;
  v_enter boolean;
begin
  select * into e from public.event where id = p_event;
  if e.id is null or not (public.can_follow_event(e.id)
      or exists (select 1 from public.live_game g where g.event_id = e.id and public.follows_selection_player(g.player_id))) then
    return null;
  end if;
  v_enter := public.can_enter_live(e.id, null);
  return jsonb_build_object(
    'id', e.id, 'kind', e.kind, 'name', e.name, 'date', e.date, 'start_time', e.start_time,
    'home_team', e.home_team, 'away_team', e.away_team, 'is_home', e.is_home, 'score', e.score,
    'division', e.division, 'location', e.location,
    'club_name', (select name from public.club where id = e.club_id),
    'following', exists (select 1 from public.live_follow f where f.event_id = e.id and f.user_id = (select auth.uid())),
    'can_enter', v_enter,
    'games', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'player_id', g.player_id, 'player_name', p.first_name || ' ' || p.last_name,
        'ranking', p.ranking, 'opponent_name', g.opponent_name, 'table_no', g.table_no, 'sets', g.sets,
        'sets_us', g.sets_us, 'sets_them', g.sets_them, 'cur_us', g.cur_us, 'cur_them', g.cur_them,
        'status', g.status, 'updated_at', g.updated_at,
        'can_enter', public.can_enter_live(e.id, g.player_id)) order by g.status desc, g.table_no nulls last, g.created_at)
      from public.live_game g join public.player p on p.id = g.player_id
      where g.event_id = e.id
        and (public.can_follow_event(e.id) or public.follows_selection_player(g.player_id))), '[]'::jsonb),
    'players', case when v_enter then coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.first_name || ' ' || p.last_name, 'ranking', p.ranking,
        'in_event', ep.player_id is not null) order by ep.player_id is null, p.last_name, p.first_name)
      from public.player p
      left join public.event_player ep on ep.event_id = e.id and ep.player_id = p.id
      where p.club_id = e.club_id and (p.active or ep.player_id is not null)), '[]'::jsonb) else '[]'::jsonb end,
    'opponents', case when v_enter then coalesce((
      select jsonb_agg(jsonb_build_object('name', o.name, 'ranking', o.ranking) order by o.appearances desc, o.name)
      from public.event_opponent o where o.event_id = e.id and o.name is not null), '[]'::jsonb) else '[]'::jsonb end
  );
end;
$$;

-- One game for the scoring screen.
create or replace function public.live_game_info(p_game uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', g.id, 'event_id', g.event_id, 'event_name', e.name, 'player_name', p.first_name || ' ' || p.last_name,
    'opponent_name', g.opponent_name, 'table_no', g.table_no, 'best_of', g.best_of, 'points', g.points,
    'sets', g.sets, 'sets_us', g.sets_us, 'sets_them', g.sets_them, 'cur_us', g.cur_us, 'cur_them', g.cur_them,
    'status', g.status, 'can_enter', public.can_enter_live(g.event_id, g.player_id),
    'updated_by', (select full_name from public.profile where id = g.updated_by))
  from public.live_game g
  join public.event e on e.id = g.event_id
  join public.player p on p.id = g.player_id
  where g.id = p_game
    and (public.can_follow_event(g.event_id) or public.follows_selection_player(g.player_id))
$$;

revoke execute on function public.live_start(uuid, uuid, text, smallint, smallint) from public, anon;
revoke execute on function public.live_point(uuid, text, int, int) from public, anon;
revoke execute on function public.live_delete(uuid) from public, anon;
revoke execute on function public.live_club_events(date) from public, anon;
revoke execute on function public.live_selection_games(date) from public, anon;
revoke execute on function public.live_count() from public, anon;
revoke execute on function public.live_event_info(uuid) from public, anon;
revoke execute on function public.live_game_info(uuid) from public, anon;
grant execute on function public.live_start(uuid, uuid, text, smallint, smallint) to authenticated;
grant execute on function public.live_point(uuid, text, int, int) to authenticated;
grant execute on function public.live_delete(uuid) to authenticated;
grant execute on function public.live_club_events(date) to authenticated;
grant execute on function public.live_selection_games(date) to authenticated;
grant execute on function public.live_count() to authenticated;
grant execute on function public.live_event_info(uuid) to authenticated;
grant execute on function public.live_game_info(uuid) to authenticated;
grant execute on function public.can_enter_live(uuid, uuid) to authenticated;
