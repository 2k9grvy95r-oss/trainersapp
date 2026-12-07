-- Club package 1 "Competitie" (Nico, 2026-12-07: build what MyXNet/Ledenbeheer has):
-- drives to away matches (driver + km, confirmed by the interclubleider), the weekly results
-- digest for all members, and competition wishes for next season.

-- Settings per club: km allowance and whether the wishes form is open.
create table public.interclub_setting (
  club_id uuid primary key references public.club (id) on delete cascade,
  km_rate_cents integer not null default 25 check (km_rate_cents between 0 and 500),
  prefs_open boolean not null default false,
  prefs_season text check (char_length(prefs_season) <= 20)
);
alter table public.interclub_setting enable row level security;
create policy interclub_setting_select on public.interclub_setting for select to authenticated
  using (public.in_club(club_id) or public.can_manage_interclub(club_id));
create policy interclub_setting_write on public.interclub_setting for all to authenticated
  using (public.can_manage_interclub(club_id)) with check (public.can_manage_interclub(club_id));
grant select, insert, update on public.interclub_setting to authenticated;

-- --- Drives ------------------------------------------------------------------------------
create table public.interclub_drive (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.event (id) on delete cascade,
  club_id uuid not null references public.club (id) on delete cascade,
  player_id uuid references public.player (id) on delete set null,
  driver_name text not null check (char_length(driver_name) between 1 and 120),
  km numeric(6,1) not null check (km >= 0 and km <= 2000),
  note text check (char_length(note) <= 300),
  created_by uuid references public.profile (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  confirmed_by uuid references public.profile (id) on delete set null,
  rejected boolean not null default false
);
create index interclub_drive_event_idx on public.interclub_drive (event_id);
create index interclub_drive_club_idx on public.interclub_drive (club_id, created_at desc);
create index interclub_drive_player_idx on public.interclub_drive (player_id);
alter table public.interclub_drive enable row level security;
create policy interclub_drive_select on public.interclub_drive for select to authenticated
  using (public.can_manage_interclub(club_id) or created_by = (select auth.uid())
         or (player_id is not null and public.speaks_for_player(player_id)));
grant select on public.interclub_drive to authenticated;

-- A player (or parent) registers their own drive; the interclubleider registers anyone's.
create function public.add_interclub_drive(p_event uuid, p_player uuid, p_driver text, p_km numeric, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  e public.event;
  v_id uuid;
  v_name text := nullif(trim(coalesce(p_driver, '')), '');
begin
  select * into e from public.event where id = p_event and kind = 'interclub';
  if not found then raise exception 'no match' using errcode = 'P0002'; end if;
  if not (public.can_manage_interclub(e.club_id)
          or (p_player is not null and public.speaks_for_player(p_player)
              and exists (select 1 from public.player p where p.id = p_player and p.club_id = e.club_id))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_player is not null and v_name is null then
    select first_name || ' ' || last_name into v_name from public.player where id = p_player;
  end if;
  if v_name is null then raise exception 'driver' using errcode = '23514'; end if;
  insert into public.interclub_drive (event_id, club_id, player_id, driver_name, km, note)
  values (p_event, e.club_id, p_player, v_name, coalesce(p_km, 0), nullif(trim(coalesce(p_note, '')), ''))
  returning id into v_id;
  return v_id;
end;
$$;

-- Confirm or reject drives (interclubleider); a creator may delete an unconfirmed drive.
create function public.decide_interclub_drive(p_drive uuid, p_decision text) returns void
language plpgsql security definer set search_path = public as $$
declare
  d public.interclub_drive;
begin
  select * into d from public.interclub_drive where id = p_drive;
  if not found then raise exception 'no drive' using errcode = 'P0002'; end if;
  if p_decision = 'delete' then
    if not (public.can_manage_interclub(d.club_id) or (d.created_by = auth.uid() and d.confirmed_at is null)) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    delete from public.interclub_drive where id = p_drive;
    return;
  end if;
  if not public.can_manage_interclub(d.club_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.interclub_drive
  set confirmed_at = case when p_decision = 'confirm' then now() end,
      confirmed_by = case when p_decision = 'confirm' then auth.uid() end,
      rejected = p_decision = 'reject'
  where id = p_drive;
end;
$$;

-- --- Weekly results digest -------------------------------------------------------------------
-- Results of the club's interclub matches in a period, with the games of our players.
create function public.interclub_digest(p_club uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.in_club(p_club) or public.can_manage_interclub(p_club)) then
    return null;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', e.id, 'date', e.date, 'week', e.week_name, 'team', public.event_our_team(e),
      'opponent', coalesce(e.opponent_club, case when e.is_home then e.away_team else e.home_team end),
      'is_home', e.is_home, 'score', e.score, 'division', e.division,
      'players', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'ranking', x.ranking, 'won', x.won, 'played', x.played)
                                            order by x.won desc, x.name)
                           from (select p.first_name || ' ' || p.last_name name, p.ranking,
                                        count(*) filter (where m.won) won, count(*) played
                                 from public.match m join public.player p on p.id = m.player_id
                                 where m.event_id = e.id and m.won is not null
                                 group by p.id, p.first_name, p.last_name, p.ranking) x), '[]'))
      order by e.date, public.event_our_team(e))
    from public.event e
    where e.club_id = p_club and e.kind = 'interclub' and e.date between p_from and p_to), '[]');
end;
$$;

-- Send the digest to every member of the club (players with an account and their parents).
create function public.send_interclub_digest(p_club uuid, p_from date, p_to date) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_n integer;
  v_name text;
begin
  if not public.can_manage_interclub(p_club) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select name into v_name from public.club where id = p_club;
  insert into public.notification (user_id, kind, payload)
  select distinct x.u, 'weekdigest', jsonb_build_object('club_id', p_club, 'club', v_name, 'from', p_from, 'to', p_to)
  from public.player p
  cross join lateral (select p.user_id u union select pc.parent_id from public.parent_child pc where pc.player_id = p.id) x
  where p.club_id = p_club and p.active and p.deleted_at is null and x.u is not null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- --- Wishes for next season -----------------------------------------------------------------
create table public.interclub_preference (
  player_id uuid not null references public.player (id) on delete cascade,
  season text not null check (char_length(season) between 1 and 20),
  wants text not null check (wants in ('yes', 'maybe', 'no')),
  team_wish text check (char_length(team_wish) <= 60),
  per_month smallint check (per_month between 0 and 8),
  veterans boolean not null default false,
  note text check (char_length(note) <= 500),
  updated_by uuid references public.profile (id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now(),
  primary key (player_id, season)
);
alter table public.interclub_preference enable row level security;
create policy interclub_preference_select on public.interclub_preference for select to authenticated
  using (public.speaks_for_player(player_id)
         or public.can_manage_interclub((select p.club_id from public.player p where p.id = player_id)));
grant select on public.interclub_preference to authenticated;

create function public.save_interclub_preference(p_player uuid, p_wants text, p_team text, p_per_month integer,
                                                 p_veterans boolean, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare
  s public.interclub_setting;
  v_club uuid;
begin
  select club_id into v_club from public.player where id = p_player;
  if not (public.speaks_for_player(p_player) or public.can_manage_interclub(v_club)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into s from public.interclub_setting where club_id = v_club;
  if not coalesce(s.prefs_open, false) or s.prefs_season is null then
    raise exception 'closed' using errcode = '22023';
  end if;
  insert into public.interclub_preference (player_id, season, wants, team_wish, per_month, veterans, note)
  values (p_player, s.prefs_season, p_wants, nullif(trim(coalesce(p_team, '')), ''), p_per_month, coalesce(p_veterans, false),
          nullif(trim(coalesce(p_note, '')), ''))
  on conflict (player_id, season) do update
  set wants = excluded.wants, team_wish = excluded.team_wish, per_month = excluded.per_month,
      veterans = excluded.veterans, note = excluded.note, updated_by = auth.uid(), updated_at = now();
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['add_interclub_drive(uuid, uuid, text, numeric, text)', 'decide_interclub_drive(uuid, text)',
                           'interclub_digest(uuid, date, date)', 'send_interclub_digest(uuid, date, date)',
                           'save_interclub_preference(uuid, text, text, integer, boolean, text)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

create or replace function public.default_email(p_kind text) returns boolean
language sql immutable as $$
  select p_kind in ('consent_requested', 'consent_expiring', 'join_request', 'join_approved',
                    'erasure_requested', 'selected', 'training_cancelled', 'training_planned', 'app_error',
                    'club_manager_request', 'club_manager_approved', 'club_manager_rejected', 'monthly_report',
                    'volunteer_call', 'volunteer_reminder', 'lineup_published', 'board_meeting', 'expense_claim',
                    'weekdigest')
$$;

notify pgrst, 'reload schema';
