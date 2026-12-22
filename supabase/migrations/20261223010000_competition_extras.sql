-- Package 3 of the review of 2026-12-22 (Nico: "los op"): players enrol themselves in a tournament
-- of the club, division standings and the evolution of the ELO points (both from TabT).

-- 1. Standings of the divisions our teams play in (public results, filled by scripts/tabt) ---------
create table public.division_standing (
  division_id integer not null,
  season integer not null,
  name text,
  rows jsonb not null default '[]',
  updated_at timestamptz not null default now(),
  primary key (season, division_id)
);
alter table public.division_standing enable row level security;
create policy division_standing_read on public.division_standing for select to authenticated using (true);
revoke insert, update, delete, truncate on public.division_standing from anon, authenticated;

-- The teams of one club with the standing of their division (newest season known for the club).
-- TabT writes a team in the calendar as "Paal A" and in the standing as "KTTC Paal A": the own line is
-- the one of the club with the same team letter.
create function public.club_standings(p_club uuid)
returns table (team text, division_id integer, division text, rows jsonb, updated_at timestamptz, own_line integer)
language sql stable security definer set search_path = public as $$
  with teams as (
    select distinct case when e.is_home then e.home_team else e.away_team end as team, e.tabt_division_id
    from public.event e
    where e.club_id = p_club and e.kind = 'interclub' and e.tabt_division_id is not null and auth.uid() is not null
      and e.date >= (now() at time zone 'Europe/Brussels')::date - 330)
  select t.team, s.division_id, s.name, s.rows, s.updated_at,
         (select (l.n - 1)::integer from jsonb_array_elements(s.rows) with ordinality as l (line, n)
          where l.line ->> 'team' = t.team
             or (l.line ->> 'club' = (select c.tabt_code from public.club c where c.id = p_club)
                 and substring(l.line ->> 'team' from '\S+$') = substring(t.team from '\S+$'))
          order by (l.line ->> 'team' = t.team) desc limit 1)
  from teams t join public.division_standing s on s.division_id = t.tabt_division_id
  where s.season = (select max(x.season) from public.division_standing x join teams y on y.tabt_division_id = x.division_id)
  order by t.team, s.name
$$;

-- 2. ELO points of a player through time (only when they change) ----------------------------------
create table public.player_points (
  player_id uuid not null references public.player (id) on delete cascade,
  measured_on date not null default current_date,
  points integer not null,
  primary key (player_id, measured_on)
);
alter table public.player_points enable row level security;
create policy player_points_read on public.player_points for select to authenticated using (public.can_view_player(player_id));
revoke insert, update, delete, truncate on public.player_points from anon, authenticated;

-- 3. Enrolling in a tournament of the own club, province, wing or federation -----------------------
create table public.tournament_signup (
  tournament_id uuid primary key references public.tournament (id) on delete cascade,
  is_open boolean not null default true,
  until_date date,
  note text check (length(note) <= 1000)
);
create table public.tournament_signup_entry (
  entry_id uuid primary key references public.tournament_entry (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  user_id uuid references public.profile (id) on delete set null,
  created_at timestamptz not null default now()
);
create index tournament_signup_entry_player_idx on public.tournament_signup_entry (player_id);
create index tournament_signup_entry_user_idx on public.tournament_signup_entry (user_id);
alter table public.tournament_signup enable row level security;
alter table public.tournament_signup_entry enable row level security;
create policy tournament_signup_all on public.tournament_signup for all to authenticated
  using (public.can_manage_tournament(tournament_id))
  with check (public.can_manage_tournament(tournament_id)
              and exists (select 1 from public.tournament t where t.id = tournament_id and t.tabt_id is null));
revoke all on public.tournament_signup from anon;
revoke all on public.tournament_signup_entry from anon, authenticated;

-- May this player enrol here? (own place, open, not past the last day, not a tournament of VTTL/AFTT)
create function public.tournament_signup_ok(p_tournament uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.tournament t
    join public.tournament_signup s on s.tournament_id = t.id
    join public.player p on p.id = p_player and p.active and p.deleted_at is null
    join public.club c on c.id = p.club_id
    left join public.province pr on pr.id = c.province_id
    where t.id = p_tournament and t.tabt_id is null and s.is_open
      and coalesce(s.until_date, t.date_from - 1, '9999-12-31') >= (now() at time zone 'Europe/Brussels')::date
      and coalesce(t.date_from, '9999-12-31') >= (now() at time zone 'Europe/Brussels')::date
      and case t.org_type when 'club' then t.org_id = c.id when 'province' then t.org_id = pr.id
                          when 'wing' then t.org_id = pr.wing_id else true end)
$$;

create function public.tournament_signup_list(p_player uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.player_access(p_player) in ('self', 'family') then coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', t.id, 'name', t.name, 'date', t.date_from, 'venue', t.venue, 'until', coalesce(s.until_date, t.date_from - 1), 'note', s.note,
      'organiser', public.org_name(t.org_type, t.org_id),
      'series', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', x.id, 'name', x.name, 'start', x.start_time, 'open', x.stage = 'registration',
          'count', (select count(*) from public.tournament_entry e where e.series_id = x.id and not e.absent),
          'mine', exists (select 1 from public.tournament_signup_entry m join public.tournament_entry e on e.id = m.entry_id where e.series_id = x.id and m.player_id = p_player),
          'listed', exists (select 1 from public.tournament_entry e where e.series_id = x.id and nullif(e.member_id, '') = nullif(p.member_number, '')))
          order by x.sort, x.start_time, x.name)
        from public.tournament_series x where x.tournament_id = t.id), '[]')) order by t.date_from nulls last)
    from public.tournament t join public.tournament_signup s on s.tournament_id = t.id
    join public.player p on p.id = p_player
    where public.tournament_signup_ok(t.id, p_player)), '[]') end
$$;

create function public.tournament_enrol(p_series uuid, p_player uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  x public.tournament_series;
  p public.player;
  c public.club;
  v_entry uuid;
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
    if exists (select 1 from public.tournament_entry e left join public.tournament_signup_entry m on m.entry_id = e.id
               where e.series_id = p_series and (m.player_id = p_player or nullif(e.member_id, '') = nullif(p.member_number, ''))) then
      return;
    end if;
    insert into public.tournament_entry (tournament_id, series_id, member_id, first_name, last_name, ranking, club_code, club_name, added_by_hand)
    values (x.tournament_id, p_series, nullif(p.member_number, ''), p.first_name, p.last_name, p.ranking, c.tabt_code, c.name, true)
    returning id into v_entry;
    insert into public.tournament_signup_entry (entry_id, player_id, user_id) values (v_entry, p_player, auth.uid());
  else
    delete from public.tournament_entry e using public.tournament_signup_entry m
    where m.entry_id = e.id and m.player_id = p_player and e.series_id = p_series;
    if not found then return; end if;
  end if;
  update public.tournament set revision = revision + 1 where id = x.tournament_id;
  insert into public.tournament_log (tournament_id, user_id, what)
  values (x.tournament_id, auth.uid(), left(concat_ws(' ', p.first_name, p.last_name) || case when p_on then ' schrijft in voor ' else ' schrijft uit voor ' end || x.name, 500));
end;
$$;

revoke execute on function public.club_standings(uuid), public.tournament_signup_ok(uuid, uuid), public.tournament_signup_list(uuid),
  public.tournament_enrol(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.club_standings(uuid), public.tournament_signup_list(uuid), public.tournament_enrol(uuid, uuid, boolean) to authenticated;

-- 4. The new data in the export of a player (GDPR) ------------------------------------------------
alter function public.personal_data_export(uuid) rename to personal_data_export_v3;
revoke execute on function public.personal_data_export_v3(uuid) from public, anon, authenticated;
create function public.personal_data_export(p_player uuid) returns jsonb
language sql security definer set search_path = public as $$
  select public.personal_data_export_v3(p_player) || jsonb_build_object(
    'elo_punten', coalesce((
      select jsonb_agg(jsonb_build_object('datum', x.measured_on, 'punten', x.points) order by x.measured_on)
      from public.player_points x where x.player_id = p_player), '[]'),
    'tornooi_inschrijvingen', coalesce((
      select jsonb_agg(jsonb_build_object('datum', m.created_at, 'tornooi', t.name, 'reeks', s.name) order by m.created_at)
      from public.tournament_signup_entry m join public.tournament_entry e on e.id = m.entry_id
      join public.tournament t on t.id = e.tournament_id left join public.tournament_series s on s.id = e.series_id
      where m.player_id = p_player), '[]'))
$$;
revoke execute on function public.personal_data_export(uuid) from public, anon;
grant execute on function public.personal_data_export(uuid) to authenticated;
