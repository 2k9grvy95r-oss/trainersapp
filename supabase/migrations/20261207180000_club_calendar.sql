-- Club package 4b (Nico, 2026-12-07): recurring club activities (e.g. "jeugdtraining elke woensdag",
-- "clubavond elke 2 weken"), birthdays of members for the club staff, and a public team overview
-- that a club can switch on for its website. The public page shows teams and matches, never player names.

create table public.club_activity (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 150),
  details text check (char_length(details) <= 2000),
  location text check (char_length(location) <= 200),
  starts_on date not null,
  ends_on date,                                        -- null = no end
  every_weeks smallint check (every_weeks between 1 and 8),   -- null = once, on starts_on
  start_time time,
  end_time time,
  skip_dates date[] not null default '{}',
  tag_ids uuid[] not null default '{}',                -- empty = everyone of the club
  public boolean not null default false,              -- also on the public club page
  created_by uuid references public.profile (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  check (ends_on is null or ends_on >= starts_on)
);
create index club_activity_club_idx on public.club_activity (club_id);
alter table public.club_activity enable row level security;
create policy club_activity_read on public.club_activity for select to authenticated
  using (public.in_club(club_id));
create policy club_activity_write on public.club_activity for all to authenticated
  using (public.club_admin(club_id)) with check (public.club_admin(club_id));
grant select, insert, update, delete on public.club_activity to authenticated;

-- Public team overview (opt-in per club).
create table public.club_public (
  club_id uuid primary key references public.club (id) on delete cascade,
  enabled boolean not null default false,
  intro text check (char_length(intro) <= 1000),
  updated_at timestamptz not null default now()
);
alter table public.club_public enable row level security;
create policy club_public_read on public.club_public for select to authenticated using (public.in_club(club_id));
create policy club_public_write on public.club_public for all to authenticated
  using (public.club_admin(club_id)) with check (public.club_admin(club_id));
grant select, insert, update, delete on public.club_public to authenticated;

-- Occurrences between two days (at most 120 days), for members of the club (or for anyone when
-- p_public and the activity is public and the club page is switched on).
create function public.club_activity_dates(p_club uuid, p_from date, p_to date, p_public boolean default false)
returns table (activity_id uuid, title text, details text, location text, day date, start_time time, end_time time)
language sql stable security definer set search_path = public as $$
  select a.id, a.title, a.details, a.location, d::date, a.start_time, a.end_time
  from public.club_activity a
  cross join lateral generate_series(greatest(a.starts_on, p_from), least(coalesce(a.ends_on, p_to), p_to, p_from + 120), interval '1 day') d
  where a.club_id = p_club
    and (case when p_public then a.public and exists (select 1 from public.club_public cp where cp.club_id = p_club and cp.enabled)
              else public.in_club(p_club) end)
    and (case when a.every_weeks is null then d::date = a.starts_on
              else (d::date - a.starts_on) % (7 * a.every_weeks) = 0 end)
    and not (d::date = any (a.skip_dates))
    and (p_public or cardinality(a.tag_ids) = 0 or public.club_admin(p_club)
         or exists (select 1 from public.player_tag pt join public.player p on p.id = pt.player_id
                    where pt.tag_id = any (a.tag_ids) and public.speaks_for_player(p.id)))
  order by d, a.start_time nulls first, a.title
$$;

-- Birthdays in the next days, for the club's administration and its trainers. Only day and age.
create function public.club_birthdays(p_club uuid, p_days integer default 14)
returns table (player_id uuid, name text, day date, age integer)
language sql stable security definer set search_path = public as $$
  with today as (select (now() at time zone 'Europe/Brussels')::date t)
  select p.id, p.first_name || ' ' || p.last_name, x.next, (extract(year from x.next) - extract(year from p.birth_date))::int
  from public.player p cross join today
  cross join lateral (
    select case when make_date(extract(year from t)::int, extract(month from p.birth_date)::int,
                               least(extract(day from p.birth_date)::int, case when extract(month from p.birth_date) = 2 then 28 else 31 end)) >= t
                then make_date(extract(year from t)::int, extract(month from p.birth_date)::int,
                               least(extract(day from p.birth_date)::int, case when extract(month from p.birth_date) = 2 then 28 else 31 end))
                else make_date(extract(year from t)::int + 1, extract(month from p.birth_date)::int,
                               least(extract(day from p.birth_date)::int, case when extract(month from p.birth_date) = 2 then 28 else 31 end)) end next
  ) x
  where p.club_id = p_club and p.active and p.deleted_at is null and p.birth_date is not null
    and x.next <= t + least(greatest(p_days, 1), 60)
    and (public.club_admin(p_club) or public.has_club_role(p_club, array['head_trainer', 'trainer', 'coach']::public.app_role[]))
  order by x.next, p.last_name
$$;

create function public.public_club_page(p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'club', c.name, 'city', c.city, 'intro', cp.intro,
    'teams', coalesce((select jsonb_agg(jsonb_build_object('name', t.name, 'division', t.division) order by t.sort, t.name)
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

do $$
declare f text;
begin
  foreach f in array array['club_activity_dates(uuid, date, date, boolean)', 'club_birthdays(uuid, integer)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke execute on function public.public_club_page(uuid) from public;
grant execute on function public.public_club_page(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
