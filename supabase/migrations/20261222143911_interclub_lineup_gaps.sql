-- The drag-and-drop board can fill place 3 before place 1: a lineup may have empty places, passed
-- as null. (The check for a player twice in one lineup counted the nulls as well.)
create or replace function public.set_interclub_lineup(p_event uuid, p_players uuid[], p_note text) returns void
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
  if (select count(x) from unnest(p_players) x) <> (select count(distinct x) from unnest(p_players) x) then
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
