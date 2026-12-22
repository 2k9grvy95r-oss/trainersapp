-- Camps: whoever is waiting goes first (Nico, 2026-12-22). While there is a waiting list, a new
-- registration joins it, also when a place is free: the organiser picks who gets that place.
create or replace function public.answer_camp(p_camp uuid, p_player uuid, p_yes boolean, p_note text) returns text
language plpgsql security definer set search_path = public as $$
declare
  c public.camp;
  v_status text;
  v_old text;
begin
  select * into c from public.camp where id = p_camp;
  if not found or not public.speaks_for_player(p_player) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.camp_participant where camp_id = p_camp and player_id = p_player)
     and not (c.org_kind = 'club' and c.open_to_club and exists (select 1 from public.player where id = p_player and club_id = c.org_id)) then
    raise exception 'not invited' using errcode = '42501';
  end if;
  if p_yes and c.deadline is not null and c.deadline < (now() at time zone 'Europe/Brussels')::date then
    raise exception 'closed' using errcode = '22023';
  end if;
  -- One registration at a time per camp, so two people cannot take the last place together.
  select * into c from public.camp where id = p_camp for update;
  select status into v_old from public.camp_participant where camp_id = p_camp and player_id = p_player;
  v_status := case when not p_yes then 'declined'
                   when v_old = 'registered' then 'registered'
                   when c.max_participants is not null
                        and (exists (select 1 from public.camp_participant
                                     where camp_id = p_camp and status = 'waitlist' and player_id <> p_player)
                             or (select count(*) from public.camp_participant
                                 where camp_id = p_camp and status = 'registered' and player_id <> p_player) >= c.max_participants)
                     then 'waitlist'
                   else 'registered' end;
  insert into public.camp_participant (camp_id, player_id, status, note)
  values (p_camp, p_player, v_status, nullif(trim(coalesce(p_note, '')), ''))
  on conflict (camp_id, player_id) do update
  set status = excluded.status, note = coalesce(excluded.note, camp_participant.note), updated_at = now();
  return v_status;
end;
$$;

-- The organiser sees the waiting list in the order people joined it.
create or replace function public.camp_participants(p_camp uuid)
returns table (player_id uuid, name text, club text, ranking text, status text, note text, reference text, paid_at date, updated_at timestamptz)
language sql stable security definer set search_path = public as $$
  select cp.player_id, p.first_name || ' ' || p.last_name, cl.name, p.ranking, cp.status, cp.note, cp.reference, cp.paid_at, cp.updated_at
  from public.camp_participant cp join public.player p on p.id = cp.player_id left join public.club cl on cl.id = p.club_id
  where cp.camp_id = p_camp and public.camp_manager(p_camp)
  order by array_position(array['registered', 'waitlist', 'invited', 'declined', 'cancelled'], cp.status),
           case when cp.status = 'waitlist' then cp.updated_at end, p.last_name, p.first_name
$$;

notify pgrst, 'reload schema';
