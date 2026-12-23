-- Nico, 2026-12-23: "the tournament no longer shows for the player".
-- 1. Since the check on the regulations (20261223130000) enrolling ends four days before the tournament, and
--    a tournament past its last day disappeared from the list. It now stays until the day itself, as closed.
-- 2. A player without a member number who enrolled himself did not get the tournament on Home and in the
--    agenda, nor the message when called to a table: only the member number was looked at.

-- Which tournaments a player gets to see: open for the players of the organiser, up to the day itself.
create function public.tournament_signup_visible(p_tournament uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.tournament t
    join public.tournament_signup s on s.tournament_id = t.id
    join public.player p on p.id = p_player and p.active and p.deleted_at is null
    join public.club c on c.id = p.club_id
    left join public.province pr on pr.id = c.province_id
    where t.id = p_tournament and t.tabt_id is null and s.is_open
      and coalesce(t.date_from, '9999-12-31') >= (now() at time zone 'Europe/Brussels')::date
      and case t.org_type when 'club' then t.org_id = c.id when 'province' then t.org_id = pr.id
                          when 'wing' then t.org_id = pr.wing_id else true end)
$$;

create function public.tournament_signup_closed(t public.tournament, s public.tournament_signup) returns boolean
language sql stable set search_path = public as $$
  select coalesce(public.tournament_signup_until(t, s), '9999-12-31') < (now() at time zone 'Europe/Brussels')::date
$$;

create or replace function public.tournament_signup_ok(p_tournament uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.tournament_signup_visible(p_tournament, p_player) and exists (
    select 1 from public.tournament t join public.tournament_signup s on s.tournament_id = t.id
    where t.id = p_tournament and not public.tournament_signup_closed(t, s))
$$;
revoke execute on function public.tournament_signup_visible(uuid, uuid),
  public.tournament_signup_closed(public.tournament, public.tournament_signup) from public, anon, authenticated;

create or replace function public.tournament_signup_list(p_player uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.player_access(p_player) in ('self', 'family') then coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', t.id, 'name', t.name, 'date', t.date_from, 'venue', t.venue, 'until', public.tournament_signup_until(t, s), 'closed', k.closed, 'note', s.note,
      'rules', s.check_rules, 'organiser', public.org_name(t.org_type, t.org_id),
      'series', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', x.id, 'name', x.name, 'start', x.start_time, 'open', x.stage = 'registration' and not k.closed, 'handicap', x.handicap,
          'count', (select count(*) from public.tournament_entry e where e.series_id = x.id and not e.absent),
          'mine', exists (select 1 from public.tournament_signup_entry m join public.tournament_entry e on e.id = m.entry_id where e.series_id = x.id and m.player_id = p_player),
          'listed', exists (select 1 from public.tournament_entry e where e.series_id = x.id and nullif(p.member_number, '') in (e.member_id, e.partner ->> 'member_id')),
          'reason', case when x.stage = 'registration' and not k.closed then public.tournament_enrol_reason(x.id, p_player) end)
          order by x.sort, x.start_time, x.name)
        from public.tournament_series x where x.tournament_id = t.id), '[]')) order by t.date_from nulls last)
    from public.tournament t join public.tournament_signup s on s.tournament_id = t.id
    join public.player p on p.id = p_player
    cross join lateral (select public.tournament_signup_closed(t, s) as closed) k
    where public.tournament_signup_visible(t.id, p_player)), '[]') end
$$;

-- Messages: also for who enrolled himself without a member number.
create or replace function public.tournament_entry_users(p_entry uuid) returns table (user_id uuid)
language sql stable security definer set search_path = public as $$
  with p as (
    select p.id, p.user_id from public.tournament_entry e
    join public.player p on p.member_number = nullif(e.member_id, '') or p.member_number = nullif(e.partner ->> 'member_id', '')
    where e.id = p_entry
    union
    select p.id, p.user_id from public.tournament_signup_entry m join public.player p on p.id = m.player_id
    where m.entry_id = p_entry)
  select p.user_id from p where p.user_id is not null
  union
  select pc.parent_id from p join public.parent_child pc on pc.player_id = p.id
$$;

create or replace function public.my_tournaments() returns table (
  id uuid, name text, date_from date, date_to date, venue text, token text, series text[],
  playing jsonb, umpiring jsonb)
language sql stable security definer set search_path = public as $$
  with me as (
    select p.id, nullif(p.member_number, '') as member_number from public.player p
    where (p.user_id = auth.uid() and public.self_ok(p.id))
       or (public.family_ok(p.id) and exists (select 1 from public.parent_child pc where pc.player_id = p.id and pc.parent_id = auth.uid()))
  ), mine as (
    select e.id, e.tournament_id, e.series_id from public.tournament_entry e
    join me on me.member_number = e.member_id or me.member_number = e.partner ->> 'member_id' where not e.absent
    union
    select e.id, e.tournament_id, e.series_id from me join public.tournament_signup_entry m on m.player_id = me.id
    join public.tournament_entry e on e.id = m.entry_id where not e.absent
  ), called as (
    select m.*, s.name as series_name, s.published,
           public.tournament_entry_name(m.player1_id) as p1, public.tournament_entry_name(m.player2_id) as p2
    from public.tournament_match m join public.tournament_series s on s.id = m.series_id
    where m.status = 'playing' and m.tournament_id in (select tournament_id from mine)
  )
  select t.id, t.name, t.date_from, t.date_to, t.venue, t.public_token,
    array(select distinct s.name from mine join public.tournament_series s on s.id = mine.series_id where mine.tournament_id = t.id order by 1),
    (select jsonb_build_object('table', c.table_no, 'players', c.p1 || ' – ' || c.p2, 'series', c.series_name) from called c
      where c.tournament_id = t.id and c.published and (c.player1_id in (select id from mine) or c.player2_id in (select id from mine)) limit 1),
    (select jsonb_build_object('match_id', c.id, 'table', c.table_no, 'players', c.p1 || ' – ' || c.p2, 'series', c.series_name) from called c
      where c.tournament_id = t.id and c.umpire_entry_id in (select id from mine) order by c.called_at desc limit 1)
  from public.tournament t
  where t.id in (select tournament_id from mine) and coalesce(t.date_to, t.date_from, current_date) >= current_date - 2
  order by t.date_from nulls last
$$;

notify pgrst, 'reload schema';
