-- Club section, phase 2: interclub.
-- The interclubleider (club function interclub_manager) makes the lineups, not the captain.
-- Teams per club and season, fixed players per team, a weekly lineup per interclub match,
-- player confirmations, and a recurring weekday rule ("never on Friday") next to the existing
-- per-match availability (event_availability) and absence periods (absence).
-- Interclub matches themselves keep coming from TabT (event.kind = 'interclub').

-- ---------------------------------------------------------------------------
-- 1. Who may do what
-- ---------------------------------------------------------------------------
create function public.can_manage_interclub(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_manage_club_functions(p_club) or public.has_club_function(p_club, array['interclub_manager'])
$$;
revoke execute on function public.can_manage_interclub(uuid) from public, anon;
grant execute on function public.can_manage_interclub(uuid) to authenticated;

-- The player is me, or my child.
create function public.is_my_player(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.player where id = p_player and user_id = (select auth.uid()))
      or exists (select 1 from public.parent_child where player_id = p_player and parent_id = (select auth.uid()))
$$;
revoke execute on function public.is_my_player(uuid) from public, anon;
grant execute on function public.is_my_player(uuid) to authenticated;

-- Our side of an interclub match ("Sint-Truiden A").
create function public.event_our_team(e public.event) returns text
language sql immutable as $$
  select case when e.is_home then e.home_team when e.is_home is false then e.away_team end
$$;

-- ---------------------------------------------------------------------------
-- 2. Teams and fixed players
-- ---------------------------------------------------------------------------
create table public.interclub_team (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  season_id uuid references public.season (id) on delete set null,
  name text not null check (char_length(name) between 1 and 80),   -- as in TabT, e.g. "Sint-Truiden A"
  division text check (char_length(division) <= 120),
  size smallint not null default 4 check (size between 1 and 6),
  captain_player_id uuid references public.player (id) on delete set null,
  sort integer not null default 0,
  created_at timestamptz not null default now()
);
create unique index interclub_team_name on public.interclub_team (club_id, coalesce(season_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

create table public.interclub_team_player (
  team_id uuid not null references public.interclub_team (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  sort integer not null default 0,
  primary key (team_id, player_id)
);
create index on public.interclub_team_player (player_id);

-- The team is managed by me and the player is of the same club (security definer: the
-- interclubleider may not see every player row through the player policies).
create function public.interclub_can_place(p_team uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.interclub_team t join public.player p on p.id = p_player
                 where t.id = p_team and p.club_id = t.club_id and public.can_manage_interclub(t.club_id))
$$;
revoke execute on function public.interclub_can_place(uuid, uuid) from public, anon;
grant execute on function public.interclub_can_place(uuid, uuid) to authenticated;

alter table public.interclub_team enable row level security;
alter table public.interclub_team_player enable row level security;
create policy interclub_team_read on public.interclub_team for select to authenticated using (public.in_club(club_id));
create policy interclub_team_write on public.interclub_team for all to authenticated
  using (public.can_manage_interclub(club_id)) with check (public.can_manage_interclub(club_id));
create policy interclub_team_player_read on public.interclub_team_player for select to authenticated
  using (exists (select 1 from public.interclub_team t where t.id = team_id and public.in_club(t.club_id)));
create policy interclub_team_player_write on public.interclub_team_player for all to authenticated
  using (exists (select 1 from public.interclub_team t where t.id = team_id and public.can_manage_interclub(t.club_id)))
  with check (public.interclub_can_place(team_id, player_id));
grant select, insert, update, delete on public.interclub_team, public.interclub_team_player to authenticated;

-- Teams of the last interclub matches as found in TabT, to start a season quickly.
create function public.interclub_tabt_teams(p_club uuid) returns table (name text, division text)
language sql stable security definer set search_path = public as $$
  select distinct on (lower(public.event_our_team(e))) public.event_our_team(e), e.division
  from public.event e
  where e.club_id = p_club and e.kind = 'interclub' and public.event_our_team(e) is not null
    and e.date > public.brussels_today() - 300 and public.can_manage_interclub(p_club)
  order by lower(public.event_our_team(e)), e.date desc
$$;
revoke execute on function public.interclub_tabt_teams(uuid) from public, anon;
grant execute on function public.interclub_tabt_teams(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Recurring weekday rule: the player can never play on these weekdays (1 = Monday).
-- ---------------------------------------------------------------------------
create table public.player_weekday_rule (
  player_id uuid not null references public.player (id) on delete cascade,
  weekday smallint not null check (weekday between 1 and 7),
  note text check (char_length(note) <= 200),
  updated_at timestamptz not null default now(),
  primary key (player_id, weekday)
);
alter table public.player_weekday_rule enable row level security;
create policy player_weekday_rule_read on public.player_weekday_rule for select to authenticated
  using (public.is_my_player(player_id)
         or exists (select 1 from public.player p where p.id = player_id and public.can_manage_interclub(p.club_id)));
create policy player_weekday_rule_write on public.player_weekday_rule for all to authenticated
  using (public.is_my_player(player_id)
         or exists (select 1 from public.player p where p.id = player_id and public.can_manage_interclub(p.club_id)))
  with check (public.is_my_player(player_id)
         or exists (select 1 from public.player p where p.id = player_id and public.can_manage_interclub(p.club_id)));
grant select, insert, update, delete on public.player_weekday_rule to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Lineups
-- ---------------------------------------------------------------------------
create table public.interclub_lineup (
  event_id uuid not null references public.event (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  position smallint not null check (position between 1 and 6),
  status text not null default 'pending' check (status in ('pending', 'yes', 'no')),
  answered_at timestamptz,
  primary key (event_id, player_id),
  unique (event_id, position)
);
create index on public.interclub_lineup (player_id);

create table public.interclub_lineup_state (
  event_id uuid primary key references public.event (id) on delete cascade,
  published_at timestamptz,
  published_by uuid references public.profile (id) on delete set null,
  note text check (char_length(note) <= 500)
);

alter table public.interclub_lineup enable row level security;
alter table public.interclub_lineup_state enable row level security;
-- Managers see everything; club members see published lineups.
create function public.can_see_interclub_lineup(p_event uuid, p_published_only boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.event e where e.id = p_event
                 and (public.can_manage_interclub(e.club_id)
                      or (public.in_club(e.club_id)
                          and (not p_published_only
                               or exists (select 1 from public.interclub_lineup_state s where s.event_id = e.id and s.published_at is not null)))))
$$;
revoke execute on function public.can_see_interclub_lineup(uuid, boolean) from public, anon;
grant execute on function public.can_see_interclub_lineup(uuid, boolean) to authenticated;
create policy interclub_lineup_read on public.interclub_lineup for select to authenticated
  using (public.can_see_interclub_lineup(event_id, true));
create policy interclub_lineup_state_read on public.interclub_lineup_state for select to authenticated
  using (public.can_see_interclub_lineup(event_id, false));
grant select on public.interclub_lineup, public.interclub_lineup_state to authenticated;

-- Save the lineup of one match (players in order of position). Keeps answers of players that stay.
create function public.set_interclub_lineup(p_event uuid, p_players uuid[], p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare
  e public.event;
  v_old jsonb;
begin
  select * into e from public.event where id = p_event and kind = 'interclub';
  if not found or not public.can_manage_interclub(e.club_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(p_players) x join public.player p on p.id = x where p.club_id <> e.club_id) then
    raise exception 'other club' using errcode = '42501';
  end if;
  if (select count(*) from unnest(p_players) x) <> (select count(distinct x) from unnest(p_players) x) then
    raise exception 'twice' using errcode = '23505';
  end if;
  -- Rebuild the rows; players that stay keep their answer.
  select coalesce(jsonb_object_agg(player_id, jsonb_build_object('s', status, 'a', answered_at)), '{}') into v_old
  from public.interclub_lineup where event_id = p_event;
  delete from public.interclub_lineup where event_id = p_event;
  insert into public.interclub_lineup (event_id, player_id, position, status, answered_at)
  select p_event, x.pid, x.pos, coalesce(v_old -> x.pid::text ->> 's', 'pending'), (v_old -> x.pid::text ->> 'a')::timestamptz
  from unnest(p_players) with ordinality x(pid, pos)
  where x.pid is not null and x.pos <= 6;
  insert into public.interclub_lineup_state (event_id, note) values (p_event, nullif(trim(coalesce(p_note, '')), ''))
  on conflict (event_id) do update set note = excluded.note;
end;
$$;
revoke execute on function public.set_interclub_lineup(uuid, uuid[], text) from public, anon;
grant execute on function public.set_interclub_lineup(uuid, uuid[], text) to authenticated;

-- Publish: players (and parents) get a notification and can confirm.
create function public.publish_interclub_lineup(p_event uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  e public.event;
  v_n integer;
begin
  select * into e from public.event where id = p_event and kind = 'interclub';
  if not found or not public.can_manage_interclub(e.club_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.interclub_lineup_state (event_id, published_at, published_by) values (p_event, now(), auth.uid())
  on conflict (event_id) do update set published_at = now(), published_by = auth.uid();
  insert into public.notification (user_id, kind, payload)
  select distinct u, 'lineup_published',
         jsonb_build_object('event_id', e.id, 'event', coalesce(public.event_our_team(e), e.name) || ' - ' || coalesce(e.opponent_club, case when e.is_home then e.away_team else e.home_team end, ''),
                            'date', e.date, 'time', to_char(e.start_time, 'HH24:MI'), 'player', p.first_name)
  from public.interclub_lineup l
  join public.player p on p.id = l.player_id
  cross join lateral (select p.user_id u union select pc.parent_id from public.parent_child pc where pc.player_id = p.id) x
  where l.event_id = p_event and l.status = 'pending' and x.u is not null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke execute on function public.publish_interclub_lineup(uuid) from public, anon;
grant execute on function public.publish_interclub_lineup(uuid) to authenticated;

-- The player (or a parent) answers. A "no" warns the interclub managers.
create function public.answer_interclub_lineup(p_event uuid, p_player uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare
  e public.event;
begin
  if p_status not in ('yes', 'no') or not public.is_my_player(p_player) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.interclub_lineup set status = p_status, answered_at = now()
  where event_id = p_event and player_id = p_player
    and exists (select 1 from public.interclub_lineup_state s where s.event_id = p_event and s.published_at is not null);
  if not found then
    raise exception 'not in lineup' using errcode = '42501';
  end if;
  if p_status = 'no' then
    select * into e from public.event where id = p_event;
    insert into public.notification (user_id, kind, payload)
    select distinct f.user_id, 'lineup_declined',
           jsonb_build_object('event_id', e.id, 'event', coalesce(public.event_our_team(e), e.name), 'date', e.date,
                              'player', (select first_name || ' ' || last_name from public.player where id = p_player),
                              'club_id', e.club_id)
    from public.club_function f
    where f.club_id = e.club_id and f.function = 'interclub_manager' and public.in_range(f.valid_from, f.valid_to);
  end if;
end;
$$;
revoke execute on function public.answer_interclub_lineup(uuid, uuid, text) from public, anon;
grant execute on function public.answer_interclub_lineup(uuid, uuid, text) to authenticated;

-- My (or my children's) published lineups from today on.
create function public.my_interclub_lineups()
returns table (event_id uuid, player_id uuid, player text, date date, start_time time, team text, opponent text,
               is_home boolean, location text, lineup_position smallint, status text)
language sql stable security definer set search_path = public as $$
  select e.id, p.id, p.first_name || ' ' || p.last_name, e.date, e.start_time, public.event_our_team(e),
         coalesce(e.opponent_club, case when e.is_home then e.away_team else e.home_team end), e.is_home, e.location,
         l.position, l.status
  from public.interclub_lineup l
  join public.interclub_lineup_state s on s.event_id = l.event_id and s.published_at is not null
  join public.event e on e.id = l.event_id
  join public.player p on p.id = l.player_id
  where e.date >= public.brussels_today() and public.is_my_player(p.id)
  order by e.date, e.start_time, p.first_name
$$;
revoke execute on function public.my_interclub_lineups() from public, anon;
grant execute on function public.my_interclub_lineups() to authenticated;

-- ---------------------------------------------------------------------------
-- 5. The weekly board of the interclubleider
-- ---------------------------------------------------------------------------
-- All interclub matches of the club in a date range, with lineups, and every active player with
-- ranking, team, availability per match, absences and weekday rules. Warnings are made in the app.
create function public.interclub_board(p_club uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_manage_interclub(p_club) then
    return null;
  end if;
  return jsonb_build_object(
    'matches', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'date', e.date, 'time', to_char(e.start_time, 'HH24:MI'), 'week', e.week_name,
        'team', public.event_our_team(e), 'opponent', coalesce(e.opponent_club, case when e.is_home then e.away_team else e.home_team end),
        'is_home', e.is_home, 'division', e.division, 'score', e.score,
        'team_id', (select t.id from public.interclub_team t where t.club_id = p_club and lower(t.name) = lower(public.event_our_team(e))
                    order by t.season_id is null, t.created_at desc limit 1),
        'size', coalesce((select t.size from public.interclub_team t where t.club_id = p_club and lower(t.name) = lower(public.event_our_team(e))
                    order by t.season_id is null, t.created_at desc limit 1), 4),
        'published', (select s.published_at from public.interclub_lineup_state s where s.event_id = e.id),
        'note', (select s.note from public.interclub_lineup_state s where s.event_id = e.id),
        'lineup', coalesce((select jsonb_agg(jsonb_build_object('player', l.player_id, 'position', l.position, 'status', l.status) order by l.position)
                            from public.interclub_lineup l where l.event_id = e.id), '[]'))
        order by e.date, e.start_time, public.event_our_team(e))
      from public.event e
      where e.club_id = p_club and e.kind = 'interclub' and e.date between p_from and p_to), '[]'),
    'players', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.first_name || ' ' || p.last_name, 'ranking', p.ranking,
        'teams', coalesce((select jsonb_agg(tp.team_id) from public.interclub_team_player tp where tp.player_id = p.id), '[]'),
        'weekdays', coalesce((select jsonb_agg(w.weekday order by w.weekday) from public.player_weekday_rule w where w.player_id = p.id), '[]'),
        'absences', coalesce((select jsonb_agg(jsonb_build_object('from', a.from_date, 'to', a.to_date))
                              from public.absence a where a.player_id = p.id and a.to_date >= p_from and a.from_date <= p_to), '[]'),
        'availability', coalesce((select jsonb_object_agg(av.event_id, av.status)
                                  from public.event_availability av join public.event e on e.id = av.event_id
                                  where av.player_id = p.id and e.date between p_from and p_to), '{}'))
        order by p.last_name, p.first_name)
      from public.player p
      where p.club_id = p_club and p.active and p.deleted_at is null), '[]'));
end;
$$;
revoke execute on function public.interclub_board(uuid, date, date) from public, anon;
grant execute on function public.interclub_board(uuid, date, date) to authenticated;

-- Published lineups of the club for every club member (team sheets are public in TabT too).
create function public.club_published_lineups(p_club uuid, p_from date, p_to date)
returns table (event_id uuid, date date, start_time time, team text, opponent text, is_home boolean,
               note text, lineup_position smallint, player text, status text)
language sql stable security definer set search_path = public as $$
  select e.id, e.date, e.start_time, public.event_our_team(e),
         coalesce(e.opponent_club, case when e.is_home then e.away_team else e.home_team end), e.is_home,
         s.note, l.position, p.first_name || ' ' || p.last_name, l.status
  from public.event e
  join public.interclub_lineup_state s on s.event_id = e.id and s.published_at is not null
  join public.interclub_lineup l on l.event_id = e.id
  join public.player p on p.id = l.player_id
  where e.club_id = p_club and e.kind = 'interclub' and e.date between p_from and p_to and public.in_club(p_club)
  order by e.date, e.start_time, public.event_our_team(e), l.position
$$;
revoke execute on function public.club_published_lineups(uuid, date, date) from public, anon;
grant execute on function public.club_published_lineups(uuid, date, date) to authenticated;

notify pgrst, 'reload schema';
