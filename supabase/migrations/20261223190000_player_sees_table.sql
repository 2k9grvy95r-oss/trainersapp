-- Nico, 2026-12-23: Home of the player no longer said at which table to play. The block disappeared two days
-- after the date of the tournament, also while a match was at a table (a test with an older tournament), and
-- playing showed only for a published series while umpiring always did. Whoever is called to a table now always
-- sees it: for a tournament of other days as long as the call is of the last 12 hours, so that a match left at
-- a table does not stay forever.
create or replace function public.my_tournaments() returns table (
  id uuid, name text, date_from date, date_to date, venue text, token text, series text[],
  playing jsonb, umpiring jsonb)
language sql stable security definer set search_path = public as $$
  with me as (
    select p.id, nullif(p.member_number, '') as member_number from public.player p
    where (p.user_id = auth.uid() and public.self_ok(p.id))
       or (public.family_ok(p.id) and exists (select 1 from public.parent_child pc where pc.player_id = p.id and pc.parent_id = auth.uid()))
  ), entered as (
    select e.id, e.tournament_id, e.series_id from public.tournament_entry e
    join me on me.member_number = e.member_id or me.member_number = e.partner ->> 'member_id' where not e.absent
    union
    select e.id, e.tournament_id, e.series_id from me join public.tournament_signup_entry m on m.player_id = me.id
    join public.tournament_entry e on e.id = m.entry_id where not e.absent
  ), due as (
    select t.*, coalesce(t.date_to, t.date_from, current_date) >= current_date - 2 as now_or_later
    from public.tournament t where t.id in (select tournament_id from entered)
  ), called as (
    select m.*, s.name as series_name,
           public.tournament_entry_name(m.player1_id) as p1, public.tournament_entry_name(m.player2_id) as p2
    from public.tournament_match m join public.tournament_series s on s.id = m.series_id
    join due d on d.id = m.tournament_id
    where m.status = 'playing' and (d.now_or_later or m.called_at > now() - interval '12 hours')
      and (m.player1_id in (select id from entered) or m.player2_id in (select id from entered) or m.umpire_entry_id in (select id from entered))
  )
  select t.id, t.name, t.date_from, t.date_to, t.venue, t.public_token,
    array(select distinct s.name from entered join public.tournament_series s on s.id = entered.series_id where entered.tournament_id = t.id order by 1),
    (select jsonb_build_object('table', c.table_no, 'players', c.p1 || ' – ' || c.p2, 'series', c.series_name) from called c
      where c.tournament_id = t.id and (c.player1_id in (select id from entered) or c.player2_id in (select id from entered))
      order by c.called_at desc nulls last limit 1),
    (select jsonb_build_object('match_id', c.id, 'table', c.table_no, 'players', c.p1 || ' – ' || c.p2, 'series', c.series_name) from called c
      where c.tournament_id = t.id and c.umpire_entry_id in (select id from entered) order by c.called_at desc nulls last limit 1)
  from due t
  where t.now_or_later or exists (select 1 from called c where c.tournament_id = t.id)
  order by t.date_from nulls last
$$;

notify pgrst, 'reload schema';
