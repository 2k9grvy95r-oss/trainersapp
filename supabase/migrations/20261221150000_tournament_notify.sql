-- Tournament messages (Nico, 2026-12-21): when a match is called to a table, the two players and the
-- umpire get a message on their phone (the app's own notifications: push, no cost). A tournament
-- player is found through the VTTL member number in their profile (player.member_number); parents of
-- a young player get it too. Off by default per tournament, so that a test with real players sends
-- nothing; the tournament leader switches it on.

alter table public.tournament add column notify_players boolean not null default false;

-- The app users of a tournament player: the player's own login and their parents.
create function public.tournament_entry_users(p_entry uuid) returns table (user_id uuid)
language sql stable security definer set search_path = public as $$
  select p.user_id from public.tournament_entry e join public.player p on p.member_number = e.member_id
  where e.id = p_entry and e.member_id is not null and e.member_id <> '' and p.user_id is not null
  union
  select pc.parent_id from public.tournament_entry e join public.player p on p.member_number = e.member_id
  join public.parent_child pc on pc.player_id = p.id
  where e.id = p_entry and e.member_id is not null and e.member_id <> ''
$$;
revoke execute on function public.tournament_entry_users(uuid) from public, anon, authenticated;

create function public.tournament_match_called() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  t public.tournament;
  v_series text;
  v_name1 text;
  v_name2 text;
  v_called boolean;
  v_new_umpire boolean;
  v_base jsonb;
begin
  if new.status <> 'playing' or new.table_no is null then return null; end if;
  v_called := tg_op = 'INSERT' or old.status is distinct from 'playing' or old.table_no is distinct from new.table_no;
  v_new_umpire := not v_called and old.umpire_entry_id is distinct from new.umpire_entry_id;
  if not v_called and not v_new_umpire then return null; end if;
  select * into t from public.tournament where id = new.tournament_id;
  if not coalesce(t.notify_players, false) then return null; end if;
  select name into v_series from public.tournament_series where id = new.series_id;
  select concat_ws(' ', first_name, last_name) into v_name1 from public.tournament_entry where id = new.player1_id;
  select concat_ws(' ', first_name, last_name) into v_name2 from public.tournament_entry where id = new.player2_id;
  v_base := jsonb_build_object('tournament_id', t.id, 'token', t.public_token, 'event', t.name, 'series', v_series,
                               'number', new.number, 'table', new.table_no);
  if v_called then
    insert into public.notification (user_id, kind, payload)
    select distinct u.user_id, 'tournament_call', v_base || jsonb_build_object('player', v_name1, 'opponent', v_name2)
    from public.tournament_entry_users(new.player1_id) u
    union
    select distinct u.user_id, 'tournament_call', v_base || jsonb_build_object('player', v_name2, 'opponent', v_name1)
    from public.tournament_entry_users(new.player2_id) u;
  end if;
  if new.umpire_entry_id is not null then
    insert into public.notification (user_id, kind, payload)
    select distinct u.user_id, 'tournament_umpire', v_base || jsonb_build_object(
      'player', (select concat_ws(' ', first_name, last_name) from public.tournament_entry where id = new.umpire_entry_id),
      'opponent', coalesce(v_name1, '…') || ' – ' || coalesce(v_name2, '…'))
    from public.tournament_entry_users(new.umpire_entry_id) u;
  end if;
  return null;
end $$;

create trigger tournament_match_called after insert or update on public.tournament_match
  for each row execute function public.tournament_match_called();
