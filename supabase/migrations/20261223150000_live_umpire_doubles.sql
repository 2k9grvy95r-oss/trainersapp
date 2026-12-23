-- Package 4 of the comparison with the regulations (Nico, 2026-12-22: "ben klaar", all Ja):
--   * help for whoever umpires in live scoring: who serves, change of ends, the time-outs (C6);
--   * doubles, in live scoring and as a series of a tournament (C7).

-- 1. Live scoring: service, time-outs and doubles ---------------------------------------------------
alter table public.live_game
  add column doubles boolean not null default false,
  add column partner_id uuid references public.player (id) on delete set null,
  add column opponent_partner text check (char_length(opponent_partner) <= 120),
  -- Who serves first in the first set. In doubles also who of the pair serves first in every set
  -- (position = set, 0 = the first name, 1 = the partner) and who receives first in the first set.
  -- The rest follows from the score (src/lib/live-service.ts).
  add column first_server text check (first_server in ('w', 'l')),
  add column set_servers text not null default '' check (set_servers ~ '^[01]{0,7}$'),
  add column first_receiver smallint not null default 0 check (first_receiver in (0, 1)),
  add column timeout_us_at timestamptz,
  add column timeout_them_at timestamptz;
create index live_game_partner_idx on public.live_game (partner_id) where partner_id is not null;

-- "Jan Peeters / Piet Maes", and the same for the other side.
create function public.live_us(g public.live_game) returns text
language sql stable set search_path = public as $$
  select concat_ws(' / ', (select first_name || ' ' || last_name from public.player where id = g.player_id),
                          (select first_name || ' ' || last_name from public.player where id = g.partner_id))
$$;
create function public.live_them(g public.live_game) returns text
language sql immutable set search_path = public as $$
  select nullif(concat_ws(' / ', g.opponent_name, g.opponent_partner), '')
$$;
revoke execute on function public.live_us(public.live_game), public.live_them(public.live_game) from public, anon, authenticated;

drop function public.live_start(uuid, uuid, text, smallint, smallint);
create function public.live_start(p_event uuid, p_player uuid, p_opponent text default null,
  p_table smallint default null, p_best_of smallint default 5, p_doubles boolean default false,
  p_partner uuid default null, p_opponent2 text default null) returns uuid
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
  -- The partner plays for the same club.
  if p_doubles and p_partner is not null and (p_partner = p_player or not exists (
       select 1 from public.player a join public.player b on b.club_id = a.club_id where a.id = p_player and b.id = p_partner)) then
    raise exception 'unknown partner' using errcode = '22023';
  end if;
  -- Same player (or pair) already live in this event: continue that game.
  select id into v_id from public.live_game g
  where g.event_id = p_event and g.status = 'live' and g.doubles = p_doubles
    and (not p_doubles and g.player_id = p_player
         or p_doubles and (g.player_id = p_player and g.partner_id is not distinct from p_partner
                           or g.player_id = p_partner and g.partner_id = p_player))
  limit 1;
  if v_id is not null then
    return v_id;
  end if;
  -- An existing match without a result (tournament typed in advance) gets linked; a match is for one player.
  if not p_doubles then
    select m.id into v_match from public.match m
    where m.event_id = p_event and m.player_id = p_player and m.won is null and cardinality(m.sets) = 0
      and not exists (select 1 from public.live_game lg where lg.match_id = m.id)
    limit 1;
  end if;
  insert into public.live_game (event_id, player_id, match_id, opponent_name, table_no, best_of, doubles, partner_id, opponent_partner)
  values (p_event, p_player, v_match, nullif(trim(p_opponent), ''), p_table, coalesce(p_best_of, 5), p_doubles,
          case when p_doubles then p_partner end, case when p_doubles then nullif(trim(p_opponent2), '') end)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.live_start(uuid, uuid, text, smallint, smallint, boolean, uuid, text) from public, anon;
grant execute on function public.live_start(uuid, uuid, text, smallint, smallint, boolean, uuid, text) to authenticated;

-- What the umpire notes besides the points:
--   'first'    p_value 'w' or 'l': the side that serves first in the first set ('' = not known)
--   'server'   p_value '0' or '1', p_set 1..7: who of the pair serves first in that set
--   'receiver' p_value '0' or '1': who of the pair receives first in the first set
--   'timeout'  p_value 'w' or 'l': the time-out of that side starts now; 'timeout_undo' takes it back
create function public.live_umpire(p_game uuid, p_action text, p_value text default '', p_set int default 1) returns public.live_game
language plpgsql security definer set search_path = public as $$
declare
  g public.live_game;
begin
  if not public.live_edit_allowed(p_game) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into g from public.live_game where id = p_game for update;
  if p_action = 'first' and p_value in ('w', 'l', '') then
    g.first_server := nullif(p_value, '');
  elsif p_action = 'server' and p_value in ('0', '1') and p_set between 1 and 7 then
    g.set_servers := overlay(rpad(g.set_servers, greatest(p_set, char_length(g.set_servers)), '0') placing p_value from p_set for 1);
  elsif p_action = 'receiver' and p_value in ('0', '1') then
    g.first_receiver := p_value::smallint;
  elsif p_action = 'timeout' and p_value = 'w' then
    g.timeout_us_at := coalesce(g.timeout_us_at, now());
  elsif p_action = 'timeout' and p_value = 'l' then
    g.timeout_them_at := coalesce(g.timeout_them_at, now());
  elsif p_action = 'timeout_undo' and p_value = 'w' then
    g.timeout_us_at := null;
  elsif p_action = 'timeout_undo' and p_value = 'l' then
    g.timeout_them_at := null;
  else
    raise exception 'unknown action' using errcode = '22023';
  end if;
  update public.live_game set first_server = g.first_server, set_servers = g.set_servers, first_receiver = g.first_receiver,
    timeout_us_at = g.timeout_us_at, timeout_them_at = g.timeout_them_at, updated_by = (select auth.uid())
  where id = p_game returning * into g;
  return g;
end;
$$;
revoke execute on function public.live_umpire(uuid, text, text, int) from public, anon;
grant execute on function public.live_umpire(uuid, text, text, int) to authenticated;

-- One game for the scoring screen: also the pairs, the service and the time-outs.
create or replace function public.live_game_info(p_game uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', g.id, 'event_id', g.event_id, 'event_name', e.name, 'player_name', public.live_us(g),
    'opponent_name', public.live_them(g), 'table_no', g.table_no, 'best_of', g.best_of, 'points', g.points,
    'sets', g.sets, 'sets_us', g.sets_us, 'sets_them', g.sets_them, 'cur_us', g.cur_us, 'cur_them', g.cur_them,
    'status', g.status, 'can_enter', public.can_enter_live(g.event_id, g.player_id),
    'updated_by', (select full_name from public.profile where id = g.updated_by),
    'doubles', g.doubles,
    'us', jsonb_build_array(p.first_name, (select first_name from public.player where id = g.partner_id)),
    'them', jsonb_build_array(g.opponent_name, g.opponent_partner),
    'first_server', g.first_server, 'set_servers', g.set_servers, 'first_receiver', g.first_receiver,
    'timeout_us_at', g.timeout_us_at, 'timeout_them_at', g.timeout_them_at)
  from public.live_game g
  join public.event e on e.id = g.event_id
  join public.player p on p.id = g.player_id
  where g.id = p_game
    and (public.can_follow_event(g.event_id) or public.follows_selection_player(g.player_id))
$$;

-- The match page, the list of selection players and the messages show both names of a pair. A pair never
-- becomes a match of one player. Patched in place, so the rest of these functions stays as it is.
do $$
declare
  v_def text;
begin
  v_def := pg_get_functiondef('public.live_event_info(uuid)'::regprocedure);
  if strpos(v_def, '''player_name'', p.first_name || '' '' || p.last_name,
        ''ranking'', p.ranking, ''opponent_name'', g.opponent_name') = 0 then raise exception 'live_event_info changed'; end if;
  execute replace(v_def, '''player_name'', p.first_name || '' '' || p.last_name,
        ''ranking'', p.ranking, ''opponent_name'', g.opponent_name',
        '''player_name'', public.live_us(g), ''doubles'', g.doubles,
        ''ranking'', case when not g.doubles then p.ranking end, ''opponent_name'', public.live_them(g)');

  v_def := pg_get_functiondef('public.live_selection_games(date)'::regprocedure);
  if strpos(v_def, 'p.first_name || '' '' || p.last_name as pname') = 0 or strpos(v_def, 'g.opponent_name as opp') = 0 then
    raise exception 'live_selection_games changed'; end if;
  execute replace(replace(v_def, 'p.first_name || '' '' || p.last_name as pname', 'public.live_us(g) as pname'),
                  'g.opponent_name as opp', 'public.live_them(g) as opp');

  v_def := pg_get_functiondef('public.live_game_finished()'::regprocedure);
  if strpos(v_def, 'if v_done and e.tabt_unique_id is null') = 0 or strpos(v_def, '''opponent'', new.opponent_name') = 0
     or strpos(v_def, 'select first_name || '' '' || last_name into v_name from public.player where id = new.player_id;') = 0 then
    raise exception 'live_game_finished changed'; end if;
  v_def := replace(v_def, 'if v_done and e.tabt_unique_id is null', 'if v_done and not new.doubles and e.tabt_unique_id is null');
  v_def := replace(v_def, '''opponent'', new.opponent_name', '''opponent'', public.live_them(new)');
  execute replace(v_def, 'select first_name || '' '' || last_name into v_name from public.player where id = new.player_id;',
                  'v_name := public.live_us(new);');
end $$;

-- 2. Doubles as a series of a tournament -------------------------------------------------------------
alter table public.tournament_series add column doubles boolean not null default false;
-- The second player of the pair: {member_id, first_name, last_name, ranking, club_code, club_name}.
alter table public.tournament_entry add column partner jsonb check (partner is null or jsonb_typeof(partner) = 'object');
create index tournament_entry_partner_idx on public.tournament_entry ((partner ->> 'member_id')) where partner is not null;

-- "Jan Peeters / Piet Maes" (first names first), or the last names first as on the tournament screens.
create function public.tournament_entry_name(p_entry uuid, p_last_first boolean default false) returns text
language sql stable set search_path = public as $$
  select case when p_last_first
    then concat_ws(' / ', nullif(concat_ws(' ', last_name, first_name), ''), nullif(concat_ws(' ', partner ->> 'last_name', partner ->> 'first_name'), ''))
    else concat_ws(' / ', nullif(concat_ws(' ', first_name, last_name), ''), nullif(concat_ws(' ', partner ->> 'first_name', partner ->> 'last_name'), '')) end
  from public.tournament_entry where id = p_entry
$$;
revoke execute on function public.tournament_entry_name(uuid, boolean) from public, anon, authenticated;

-- 0 = A, 10 = B0 ... 46 = E6, 99 = no ranking.
create function public.ranking_strength(p_ranking text) returns int
language sql immutable set search_path = public as $$
  select case when upper(trim(coalesce(p_ranking, ''))) ~ '^A' then 0
              when upper(trim(coalesce(p_ranking, ''))) ~ '^[B-E][0-9]$'
                then (strpos('ABCDE', left(upper(trim(p_ranking)), 1)) - 1) * 10 + right(trim(p_ranking), 1)::int
              else 99 end
$$;

-- Everybody in the lists: one row per person, so a pair gives two. `ranking` counts for the series (E.15.7:
-- a pair plays in the series of its strongest player).
create function public.tournament_people(p_tournament uuid)
returns table (entry_id uuid, series_id uuid, member_id text, last_name text, first_name text, club_name text, ranking text, absent boolean)
language sql stable set search_path = public as $$
  select e.id, e.series_id, nullif(x.member_id, ''), x.last_name, x.first_name, x.club_name,
         case when e.partner is null then e.ranking
              when public.ranking_strength(e.partner ->> 'ranking') < public.ranking_strength(e.ranking) then e.partner ->> 'ranking'
              else e.ranking end, e.absent
  from public.tournament_entry e
  cross join lateral (
    select e.member_id, e.last_name, e.first_name, e.club_name
    union all
    select e.partner ->> 'member_id', e.partner ->> 'last_name', e.partner ->> 'first_name', e.partner ->> 'club_name' where e.partner is not null) x
  where e.tournament_id = p_tournament
$$;
revoke execute on function public.tournament_people(uuid) from public, anon, authenticated;

create or replace function public.tournament_player_series(p_tournament uuid, p_player uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct e.series_id), '{}')
  from public.tournament_people(p_tournament) e
  left join public.tournament_signup_entry m on m.entry_id = e.entry_id
  where m.player_id = p_player or e.member_id = (select nullif(member_number, '') from public.player where id = p_player)
$$;

-- The own series is a singles series; a doubles series is the second choice (E.15.4.2.3).
do $$
declare
  v_def text := pg_get_functiondef('public.tournament_entry_reason(uuid, text, date, uuid[])'::regprocedure);
  v_new text;
begin
  v_new := replace(v_def, 'and s.category = x.category and s.rankings <> ''{}''', 'and s.category = x.category and s.doubles = x.doubles and s.rankings <> ''{}''');
  v_new := replace(v_new, 'and s.category = x.category and v_letter = any (s.rankings);', 'and s.category = x.category and not s.doubles and v_letter = any (s.rankings);');
  v_new := replace(v_new, 'if v_own is not null and not v_own &&', 'if not x.doubles and v_own is not null and not v_own &&');
  if length(v_new) <> length(v_def) + length('and s.doubles = x.doubles ') + length('and not s.doubles ') + length('not x.doubles and ') then
    raise exception 'tournament_entry_reason changed';
  end if;
  execute v_new;
end $$;

-- A pair is written in by the organiser.
create or replace function public.tournament_enrol_reason(p_series uuid, p_player uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when x.doubles then 'doubles' when not s.check_rules then null else coalesce(
           public.tournament_entry_reason(x.id, p.ranking, p.birth_date, public.tournament_player_series(x.tournament_id, p.id)),
           (select 'full' from public.tournament_room(x.tournament_id) r where r.day is not distinct from public.tournament_series_day(x) and r.entries >= r.room)) end
  from public.tournament_series x
  join public.tournament_signup s on s.tournament_id = x.tournament_id
  join public.player p on p.id = p_player
  where x.id = p_series
$$;

create or replace function public.tournament_entry_check(p_tournament uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_manage_tournament(p_tournament) then raise exception 'not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'days', coalesce((select jsonb_agg(to_jsonb(r) order by r.day) from public.tournament_room(p_tournament) r), '[]'),
    'reasons', coalesce((
      with e as (
        select x.entry_id as id, x.series_id, x.ranking, p.birth_date,
               coalesce(x.member_id, lower(concat_ws('|', x.last_name, x.first_name, x.club_name))) who
        from public.tournament_people(p_tournament) x left join public.player p on p.member_number = x.member_id
        where not x.absent),
      w as (select who, array_agg(series_id) series from e group by who)
      select jsonb_object_agg(q.id, q.reason) from (
        select distinct on (y.id) y.id, y.reason from (
          select e.id, public.tournament_entry_reason(e.series_id, e.ranking, e.birth_date, array_remove(w.series, e.series_id)) reason
          from e join w using (who)) y where y.reason is not null order by y.id, y.reason) q), '{}'));
end;
$$;

-- 'listed' also for the second player of a pair.
do $$
declare
  v_def text := pg_get_functiondef('public.tournament_signup_list(uuid)'::regprocedure);
begin
  if strpos(v_def, 'nullif(e.member_id, '''') = nullif(p.member_number, '''')') = 0 then raise exception 'tournament_signup_list changed'; end if;
  execute replace(v_def, 'nullif(e.member_id, '''') = nullif(p.member_number, '''')',
                  'nullif(p.member_number, '''') in (e.member_id, e.partner ->> ''member_id'')');
end $$;

-- Messages: both players of a pair (and the parents of a young player).
create or replace function public.tournament_entry_users(p_entry uuid) returns table (user_id uuid)
language sql stable security definer set search_path = public as $$
  with p as (
    select p.id, p.user_id from public.tournament_entry e
    join public.player p on p.member_number = nullif(e.member_id, '') or p.member_number = nullif(e.partner ->> 'member_id', '')
    where e.id = p_entry)
  select p.user_id from p where p.user_id is not null
  union
  select pc.parent_id from p join public.parent_child pc on pc.player_id = p.id
$$;
do $$
declare
  v_def text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.tournament_match_called()'::regprocedure);
  v_new := replace(v_def, 'select concat_ws('' '', first_name, last_name) into v_name1 from public.tournament_entry where id = new.player1_id;', 'v_name1 := public.tournament_entry_name(new.player1_id);');
  v_new := replace(v_new, 'select concat_ws('' '', first_name, last_name) into v_name2 from public.tournament_entry where id = new.player2_id;', 'v_name2 := public.tournament_entry_name(new.player2_id);');
  v_new := replace(v_new, '(select concat_ws('' '', first_name, last_name) from public.tournament_entry where id = new.umpire_entry_id)', 'public.tournament_entry_name(new.umpire_entry_id)');
  if strpos(v_new, 'concat_ws(') > 0 then raise exception 'tournament_match_called changed'; end if;
  execute v_new;

  v_def := pg_get_functiondef('public.tournament_match_watch()'::regprocedure);
  v_new := regexp_replace(v_def, '\(select concat_ws\('' '', last_name, first_name\) from public\.tournament_entry where id = (new\.\w+)\)', 'public.tournament_entry_name(\1, true)', 'g');
  if strpos(v_new, 'concat_ws(') > 0 then raise exception 'tournament_match_watch changed'; end if;
  execute v_new;

  v_def := pg_get_functiondef('public.my_tournaments()'::regprocedure);
  v_new := replace(v_def, 'join me on me.member_number = e.member_id where', 'join me on me.member_number = e.member_id or me.member_number = e.partner ->> ''member_id'' where');
  v_new := replace(v_new, 'concat_ws('' '', a.first_name, a.last_name) as p1, concat_ws('' '', b.first_name, b.last_name) as p2', 'public.tournament_entry_name(m.player1_id) as p1, public.tournament_entry_name(m.player2_id) as p2');
  if strpos(v_new, 'concat_ws(') > 0 or strpos(v_new, 'e.partner') = 0 then raise exception 'my_tournaments changed'; end if;
  execute v_new;
end $$;

-- Helpers, umpires and the public page never get a member number, also not of the second player.
create or replace function public.tournament_document_limited(p_tournament uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select d || jsonb_build_object('entries', coalesce((
    select jsonb_agg(x || jsonb_build_object('member_id', null, 'absent_reason', null,
                                             'partner', case when jsonb_typeof(x -> 'partner') = 'object' then (x -> 'partner') - 'member_id' end))
    from jsonb_array_elements(d->'entries') x), '[]'))
  from public.tournament_document(p_tournament) d
$$;
do $$
declare
  v_def text := pg_get_functiondef('public.tournament_public(text)'::regprocedure);
begin
  if strpos(v_def, '''club_name'', e.club_name, ''absent'', e.absent') = 0 or strpos(v_def, '''handicap'', handicap,') = 0 then
    raise exception 'tournament_public changed'; end if;
  execute replace(replace(v_def,
    '''club_name'', e.club_name, ''absent'', e.absent',
    '''club_name'', e.club_name, ''absent'', e.absent,
                          ''partner'', case when e.partner is not null then jsonb_build_object(''first_name'', e.partner ->> ''first_name'', ''last_name'', e.partner ->> ''last_name'',
                                       ''ranking'', e.partner ->> ''ranking'', ''club_name'', e.partner ->> ''club_name'') end'),
    '''handicap'', handicap,', '''handicap'', handicap, ''doubles'', doubles,');
end $$;

notify pgrst, 'reload schema';
