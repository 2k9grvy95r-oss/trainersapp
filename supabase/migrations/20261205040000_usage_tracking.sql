-- Use of the app, for the platform admin: who logs in when, and who opens which screen.
-- Personal data (many users are minors), so:
--   * only the platform admin can read it (RLS + checks in every function);
--   * screens are stored per user, per day and per screen with a counter (no row per click),
--     and as a route pattern (/players/[id]), never with the ids of what was opened;
--   * kept 1 year (screens) and 2 years (logins), Nico's choice 2026-12-05; cleaned every night by prune_usage();
--   * part of the personal data export and removed when a player is erased.

create table public.usage_login (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profile (id) on delete cascade,
  at timestamptz not null default now(),
  method text not null check (method in ('password', 'link'))
);
create index on public.usage_login (user_id, at desc);
create index on public.usage_login (at desc);

create table public.usage_screen (
  user_id uuid not null references public.profile (id) on delete cascade,
  day date not null,
  screen text not null,
  views integer not null default 1,
  first_at timestamptz not null,
  last_at timestamptz not null,
  primary key (user_id, day, screen)
);
create index on public.usage_screen (day);

alter table public.usage_login enable row level security;
alter table public.usage_screen enable row level security;
create policy usage_login_admin on public.usage_login for select to authenticated using (public.is_admin());
create policy usage_screen_admin on public.usage_screen for select to authenticated using (public.is_admin());
grant select on public.usage_login, public.usage_screen to authenticated;

-- Retention in days; one place to change it.
create function public.usage_retention(p_kind text) returns integer
language sql immutable as $$
  select case p_kind when 'screen' then 365 when 'login' then 730 end
$$;

-- Called by the app right after a successful login.
create function public.log_login(p_method text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or p_method not in ('password', 'link') then
    return;
  end if;
  insert into public.usage_login (user_id, method) values (auth.uid(), p_method);
end;
$$;

-- Called by the app with a batch of screen visits: [{"s": "/players/[id]", "t": "2026-12-05T10:00:00Z"}, ...].
-- At most 100 per call; odd screens and times are skipped. Days are Belgian days.
create function public.log_screens(p_views jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  if auth.uid() is null or jsonb_typeof(p_views) <> 'array' then
    return 0;
  end if;
  with raw as (
    select left(e ->> 's', 100) as screen,
           least(now(), (e ->> 't')::timestamptz) as at
    from (select e from jsonb_array_elements(p_views) e limit 100) x
    where jsonb_typeof(e) = 'object'
      and e ->> 's' ~ '^/[a-z0-9/_\[\]-]*$'
      and e ->> 't' ~ '^\d{4}-\d{2}-\d{2}T[0-9:.]+Z$'
  ), ok as (
    select screen, at, (at at time zone 'Europe/Brussels')::date as day
    from raw where at > now() - interval '2 days'
  ), agg as (
    select day, screen, count(*)::int as views, min(at) as first_at, max(at) as last_at
    from ok group by day, screen
  ), ins as (
    insert into public.usage_screen (user_id, day, screen, views, first_at, last_at)
    select auth.uid(), day, screen, views, first_at, last_at from agg
    on conflict (user_id, day, screen) do update
      set views = usage_screen.views + excluded.views,
          first_at = least(usage_screen.first_at, excluded.first_at),
          last_at = greatest(usage_screen.last_at, excluded.last_at)
    returning 1
  )
  select count(*)::int into v_count from ins;
  return v_count;
exception when invalid_datetime_format or datetime_field_overflow then
  return 0;
end;
$$;

-- Nightly: remove what is older than the retention.
create function public.prune_usage() returns integer
language plpgsql security definer set search_path = public as $$
declare
  a integer;
  b integer;
begin
  delete from public.usage_screen where day < current_date - public.usage_retention('screen');
  get diagnostics a = row_count;
  delete from public.usage_login where at < now() - make_interval(days => public.usage_retention('login'));
  get diagnostics b = row_count;
  return a + b;
end;
$$;

-- Does this user have the role / belong to the club? (current roles, player and parent links)
create function public.usage_user_matches(p_user uuid, p_role text, p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select
    (p_role is null or p_role = '' or
      case p_role
        when 'admin' then exists (select 1 from public.profile where id = p_user and is_admin)
        when 'player' then exists (select 1 from public.player where user_id = p_user and active)
        when 'parent' then exists (select 1 from public.parent_child where parent_id = p_user)
        else exists (select 1 from public.role_assignment ra where ra.user_id = p_user
                     and ra.role::text = p_role and public.in_range(ra.valid_from, ra.valid_to))
      end)
    and
    (p_club is null or
      exists (select 1 from public.role_assignment ra where ra.user_id = p_user and ra.club_id = p_club
              and public.in_range(ra.valid_from, ra.valid_to))
      or exists (select 1 from public.player where user_id = p_user and club_id = p_club)
      or exists (select 1 from public.parent_child pc join public.player p on p.id = pc.player_id
                 where pc.parent_id = p_user and p.club_id = p_club))
$$;

-- Admin overview for a period: per day, per screen and per user, with the same filters.
create function public.usage_overview(p_from date, p_to date, p_role text default null, p_club uuid default null,
  p_user uuid default null, p_q text default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v jsonb;
  v_start timestamptz := (p_from::timestamp at time zone 'Europe/Brussels');
  v_end timestamptz := ((p_to + 1)::timestamp at time zone 'Europe/Brussels');
  v_q text := nullif(trim(coalesce(p_q, '')), '');
begin
  if not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  with users as (
    select pr.id, coalesce(nullif(pr.full_name, ''), pr.email) as name, pr.email
    from public.profile pr
    where (p_user is null or pr.id = p_user)
      and (v_q is null or pr.full_name ilike '%' || v_q || '%' or pr.email ilike '%' || v_q || '%')
      and ((p_role is null or p_role = '') and p_club is null or public.usage_user_matches(pr.id, p_role, p_club))
  ), logins as (
    select l.user_id, l.at, l.method from public.usage_login l join users u on u.id = l.user_id
    where l.at >= v_start and l.at < v_end
  ), screens as (
    select s.* from public.usage_screen s join users u on u.id = s.user_id
    where s.day between p_from and p_to
  ), lu as (
    select user_id, max(at) as last_login, count(*)::int as logins from logins group by user_id
  ), su as (
    select user_id, max(last_at) as last_seen, count(distinct day)::int as days, sum(views)::int as views
    from screens group by user_id
  ), per_user as (
    select u.id, u.name, u.email, lu.last_login, coalesce(lu.logins, 0) as logins,
           su.last_seen, coalesce(su.days, 0) as days, coalesce(su.views, 0) as views
    from users u
    left join lu on lu.user_id = u.id
    left join su on su.user_id = u.id
    where lu.user_id is not null or su.user_id is not null
  ), active as (
    select day, user_id from screens
    union
    select (at at time zone 'Europe/Brussels')::date, user_id from logins
  )
  select jsonb_build_object(
    'period', jsonb_build_object('from', p_from, 'to', p_to),
    'totals', jsonb_build_object(
      'users', (select count(*) from per_user),
      'logins', (select count(*) from logins),
      'views', (select coalesce(sum(views), 0) from screens)),
    'days', coalesce((select jsonb_agg(d order by d.day) from (
        select g::date as day,
               (select count(*) from active a where a.day = g::date)::int as users,
               (select count(*) from logins l where (l.at at time zone 'Europe/Brussels')::date = g::date)::int as logins
        from generate_series(p_from, p_to, interval '1 day') g) d), '[]'),
    'screens', coalesce((select jsonb_agg(x order by x.views desc) from (
        select screen, sum(views)::int as views, count(distinct user_id)::int as users
        from screens group by screen order by sum(views) desc limit 30) x), '[]'),
    'users', coalesce((select jsonb_agg(x) from (
        select pu.*,
               (select string_agg(distinct c.role, ', ') from public.my_contexts_of(pu.id) c) as roles,
               (select string_agg(distinct c.scope_name, ', ') from public.my_contexts_of(pu.id) c
                where c.scope_type <> 'platform') as scopes
        from per_user pu
        order by greatest(pu.last_login, pu.last_seen) desc nulls last
        limit greatest(1, least(p_limit, 200)) offset greatest(0, p_offset)) x), '[]'),
    'visits', case when p_user is null then null else coalesce((select jsonb_agg(x order by x.last_at desc) from (
        select day, screen, views, first_at, last_at from screens order by last_at desc limit 300) x), '[]') end,
    'login_list', case when p_user is null then null else coalesce((select jsonb_agg(x order by x.at desc) from (
        select at, method from logins order by at desc limit 100) x), '[]') end
  ) into v;
  return v;
end;
$$;

-- Roles and scopes of any user (my_contexts works for the logged-in user only).
create function public.my_contexts_of(p_user uuid)
returns table (role text, scope_type text, scope_name text)
language sql stable security definer set search_path = public as $$
  select 'admin', 'platform', 'Platform' from public.profile where id = p_user and is_admin
  union all
  select ra.role::text,
         case when ra.club_id is not null then 'club' when ra.province_id is not null then 'province'
              when ra.wing_id is not null then 'wing' else 'federation' end,
         coalesce(c.name, pr.name, w.name, f.name)
  from public.role_assignment ra
  left join public.club c on c.id = ra.club_id
  left join public.province pr on pr.id = ra.province_id
  left join public.wing w on w.id = ra.wing_id
  left join public.federation f on f.id = ra.federation_id
  where ra.user_id = p_user and public.in_range(ra.valid_from, ra.valid_to)
  union all
  select 'player', 'club', c.name from public.player p join public.club c on c.id = p.club_id
  where p.user_id = p_user and p.active
  union all
  select 'parent', 'club', c.name from public.parent_child pc join public.player p on p.id = pc.player_id
  join public.club c on c.id = p.club_id where pc.parent_id = p_user
$$;

-- Usage data of one account, for the GDPR export: of a player (own login) or of oneself.
create function public.usage_export(p_player uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid;
begin
  if p_player is null then
    v_user := auth.uid();
  else
    if not public.can_access_personal_data(p_player) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    select user_id into v_user from public.player where id = p_player;
  end if;
  if v_user is null then
    return jsonb_build_object('logins', '[]'::jsonb, 'schermen', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'uitleg', 'Wanneer ingelogd werd (2 jaar bewaard) en welke schermen per dag geopend werden (1 jaar bewaard). Enkel de platformbeheerder ziet dit.',
    'logins', coalesce((select jsonb_agg(jsonb_build_object('wanneer', at, 'hoe', method) order by at)
                        from public.usage_login where user_id = v_user), '[]'),
    'schermen', coalesce((select jsonb_agg(jsonb_build_object('dag', day, 'scherm', screen, 'aantal', views,
                          'eerste', first_at, 'laatste', last_at) order by day, screen)
                        from public.usage_screen where user_id = v_user), '[]'));
end;
$$;

-- Erasure: when an erased player is finally deleted, their usage goes too.
create function public.usage_forget_player() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.user_id is not null and old.deleted_at is not null then
    delete from public.usage_login where user_id = old.user_id;
    delete from public.usage_screen where user_id = old.user_id;
  end if;
  return old;
end;
$$;
create trigger usage_forget_player before delete on public.player
  for each row execute function public.usage_forget_player();

revoke execute on function public.log_login(text) from public, anon;
revoke execute on function public.log_screens(jsonb) from public, anon;
revoke execute on function public.prune_usage() from public, anon, authenticated;
revoke execute on function public.usage_user_matches(uuid, text, uuid) from public, anon, authenticated;
revoke execute on function public.my_contexts_of(uuid) from public, anon, authenticated;
revoke execute on function public.usage_overview(date, date, text, uuid, uuid, text, integer, integer) from public, anon;
revoke execute on function public.usage_export(uuid) from public, anon;
grant execute on function public.log_login(text) to authenticated;
grant execute on function public.log_screens(jsonb) to authenticated;
grant execute on function public.usage_overview(date, date, text, uuid, uuid, text, integer, integer) to authenticated;
grant execute on function public.usage_export(uuid) to authenticated;

-- Fix found while testing: the final erasure of a player with ratings or injuries failed,
-- because the audit triggers of the cascaded rows logged the already deleted player id.
-- Such rows are now logged without the player id (the name is anonymised anyway).
create or replace function public.write_audit(p_action text, p_player uuid, p_details jsonb default '{}')
returns void
language sql security definer set search_path = public as $$
  insert into public.audit_log (actor_id, actor_label, action, player_id, player_label, details)
  select auth.uid(),
         (select coalesce(full_name, email) from public.profile where id = auth.uid()),
         p_action, (select id from public.player where id = p_player),
         (select first_name || ' ' || last_name from public.player where id = p_player),
         coalesce(p_details, '{}')
$$;
revoke execute on function public.write_audit(text, uuid, jsonb) from public, anon, authenticated;
