-- Club activities and the free-play moments a member signed up for also show in the member's
-- own agenda: the Agenda screen and the iCal feed (Nico, 2026-12-22).

-- What the club has planned for one player. Internal: callers check who may see the player.
create function public.player_club_days(p_player uuid, p_from date, p_to date)
returns table (ref_id uuid, club_id uuid, kind text, title text, location text, day date, start_time time, end_time time)
language sql stable security definer set search_path = public as $$
  select a.id, a.club_id, 'activity', a.title, a.location, d::date, a.start_time, a.end_time
  from public.player p
  join public.club_activity a on a.club_id = p.club_id
  cross join lateral generate_series(greatest(a.starts_on, p_from),
                                     least(coalesce(a.ends_on, p_to), p_to), interval '1 day') d
  where p.id = p_player and p.active and p.deleted_at is null
    and (case when a.every_weeks is null then d::date = a.starts_on
              else (d::date - a.starts_on) % (7 * a.every_weeks) = 0 end)
    and not (d::date = any (a.skip_dates))
    and (cardinality(a.tag_ids) = 0
         or exists (select 1 from public.player_tag pt where pt.player_id = p.id and pt.tag_id = any (a.tag_ids)))
  union all
  select pt.id, pt.club_id, 'playtime', pt.name, pt.location, att.date, pt.start_time, pt.end_time
  from public.playtime_attendance att
  join public.club_playtime pt on pt.id = att.playtime_id and pt.active
  join public.player p on p.id = att.player_id and p.club_id = pt.club_id and p.active and p.deleted_at is null
  where att.player_id = p_player and att.signed_up and att.date between p_from and p_to
$$;
revoke execute on function public.player_club_days(uuid, date, date) from public, anon, authenticated;

-- For the Agenda screen: the player, or a parent of the player.
create function public.player_club_agenda(p_player uuid, p_days integer default 56)
returns table (ref_id uuid, club_id uuid, kind text, title text, location text, day date, start_time time, end_time time)
language sql stable security definer set search_path = public as $$
  select x.*
  from (select (now() at time zone 'Europe/Brussels')::date t) n
  cross join lateral public.player_club_days(p_player, n.t, n.t + least(greatest(p_days, 1), 120)) x
  where public.speaks_for_player(p_player)
  order by x.day, x.start_time nulls first, x.title
$$;
revoke execute on function public.player_club_agenda(uuid, integer) from public, anon;
grant execute on function public.player_club_agenda(uuid, integer) to authenticated;

-- The personal iCal feed: as before, plus the club activities and free-play moments.
create or replace function public.calendar_feed(p_token text) returns table (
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
  where (t.group_id in (select group_id from my_groups) or t.trainer_id in (select id from u) or t.co_trainer_id in (select id from u))
    and t.date between current_date - 30 and current_date + 365
  union all
  select 'event-' || e.id, e.kind::text, e.name, e.date, null, null, e.location, false, '/matches/' || e.id
  from public.event e
  where (e.id in (select ec.event_id from public.event_coach ec join u on ec.user_id = u.id)
         or e.id in (select ep.event_id from public.event_player ep where ep.player_id in (select id from my_players)))
    and e.date between current_date - 30 and current_date + 365
  union all
  -- Two children in the same club: the activity is listed once.
  select distinct x.kind || '-' || x.ref_id || '-' || x.day, x.kind, x.title, x.day, x.start_time, x.end_time, x.location, false,
         '/club/' || x.club_id || case x.kind when 'activity' then '/activities' else '/playtimes' end
  from my_players mp
  cross join lateral public.player_club_days(mp.id, current_date - 30, current_date + 180) x
$$;

notify pgrst, 'reload schema';
