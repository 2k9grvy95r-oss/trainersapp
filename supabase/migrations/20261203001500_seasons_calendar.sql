-- Seasons: the admin switches the current season; club managers carry their groups
-- (trainers, optionally players) over to the next season.
-- Calendar: a personal, secret iCal link with trainings and match days.

create function public.set_current_season(p_season uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.season where id = p_season) then
    raise exception 'unknown season' using errcode = 'P0002';
  end if;
  update public.season set is_current = false where is_current and id <> p_season;
  update public.season set is_current = true where id = p_season;
end;
$$;

-- Copies the club's groups of the current season into p_to (groups with the same name
-- there are skipped). Returns the number of groups made.
create function public.copy_groups_to_season(p_club uuid, p_to uuid, p_members boolean default true)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_from uuid;
  g public.training_group;
  v_new uuid;
  n integer := 0;
begin
  if not (public.is_admin() or public.has_club_role(p_club, array['club_manager']::public.app_role[])) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select id into v_from from public.season where is_current;
  if v_from is null or v_from = p_to or not exists (select 1 from public.season where id = p_to) then
    raise exception 'choose another season' using errcode = '22023';
  end if;
  for g in
    select * from public.training_group tg
    where tg.club_id = p_club and tg.season_id = v_from
      and not exists (select 1 from public.training_group x where x.club_id = p_club and x.season_id = p_to and x.name = tg.name)
  loop
    insert into public.training_group (season_id, club_id, name, kind)
    values (p_to, p_club, g.name, g.kind) returning id into v_new;
    insert into public.group_trainer (group_id, user_id)
    select distinct v_new, gt.user_id from public.group_trainer gt
    where gt.group_id = g.id and (gt.valid_to is null or gt.valid_to >= current_date);
    if p_members then
      insert into public.group_member (group_id, player_id)
      select distinct v_new, gm.player_id
      from public.group_member gm join public.player p on p.id = gm.player_id
      where gm.group_id = g.id and public.in_range(gm.valid_from, gm.valid_to)
        and p.active and p.deleted_at is null;
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Calendar feed
-- ---------------------------------------------------------------------------
-- Own table without policies: nobody reads tokens directly, only through the functions below.
create table public.calendar_token (
  user_id uuid primary key references public.profile (id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now()
);
alter table public.calendar_token enable row level security;

-- The user's secret calendar token; p_reset makes a new one (old links stop working).
create function public.my_calendar_token(p_reset boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare
  v text;
begin
  if auth.uid() is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select token into v from public.calendar_token where user_id = auth.uid();
  if v is null or p_reset then
    v := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    insert into public.calendar_token (user_id, token) values (auth.uid(), v)
    on conflict (user_id) do update set token = excluded.token, created_at = now();
  end if;
  return v;
end;
$$;

-- Read by calendar apps without a login, so only with the secret token.
-- Trainings of the groups the user trains or plays in (or their children do),
-- and match days the user coaches or is selected for; 30 days back, a year ahead.
create function public.calendar_feed(p_token text) returns table (
  uid text, kind text, title text, date date, start_time time, end_time time,
  location text, cancelled boolean, path text
)
language sql stable security definer set search_path = public as $$
  with u as (
    select user_id as id from public.calendar_token where p_token is not null and length(p_token) >= 32 and token = p_token
  ), my_players as (
    select p.id from public.player p join u on p.user_id = u.id where p.deleted_at is null
    union
    select pc.player_id from public.parent_child pc join u on pc.parent_id = u.id
  ), my_groups as (
    select gt.group_id from public.group_trainer gt join u on gt.user_id = u.id
    where public.in_range(gt.valid_from, gt.valid_to)
    union
    select gm.group_id from public.group_member gm
    where gm.player_id in (select id from my_players) and public.in_range(gm.valid_from, gm.valid_to)
  )
  select 'training-' || t.id, 'training', g.name, t.date, t.start_time, t.end_time, t.venue,
         t.status = 'cancelled', '/trainings/' || t.id
  from public.training t
  join public.training_group g on g.id = t.group_id
  where (t.group_id in (select group_id from my_groups) or t.trainer_id in (select id from u))
    and t.date between current_date - 30 and current_date + 365
  union all
  select 'event-' || e.id, e.kind::text, e.name, e.date, null, null, e.location, false, '/matches/' || e.id
  from public.event e
  where (e.id in (select ec.event_id from public.event_coach ec join u on ec.user_id = u.id)
         or e.id in (select ep.event_id from public.event_player ep where ep.player_id in (select id from my_players)))
    and e.date between current_date - 30 and current_date + 365
$$;

revoke execute on function public.set_current_season(uuid) from public, anon;
revoke execute on function public.copy_groups_to_season(uuid, uuid, boolean) from public, anon;
revoke execute on function public.my_calendar_token(boolean) from public, anon;
grant execute on function public.set_current_season(uuid) to authenticated;
grant execute on function public.copy_groups_to_season(uuid, uuid, boolean) to authenticated;
grant execute on function public.my_calendar_token(boolean) to authenticated;
grant execute on function public.calendar_feed(text) to anon, authenticated;
