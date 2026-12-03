-- GDPR phase 3: right to erasure.
--   parent, guardian or the player (16+) asks -> club manager confirms -> the player is hidden
--   at once (soft delete) -> after 30 days everything is deleted; the audit log keeps the
--   entries with the name replaced by "ANONYMIZED". Until then the request can be cancelled.
-- GDPR phase 4: consents run for 365 days; reminders 30, 14, 7 and 1 day before they expire.
-- Both run nightly from the "GDPR opkuis" workflow.

alter table public.player add column deleted_at timestamptz;

create table public.erasure_request (
  id uuid primary key default gen_random_uuid(),
  player_id uuid references public.player (id) on delete set null,
  player_label text,
  club_id uuid references public.club (id) on delete set null,
  reason text,
  requested_by uuid references public.profile (id) on delete set null,
  requested_at timestamptz not null default now(),
  confirmed_by uuid references public.profile (id) on delete set null,
  confirmed_at timestamptz,
  purge_after timestamptz,
  cancelled_at timestamptz,
  done_at timestamptz
);
create unique index erasure_request_open on public.erasure_request (player_id)
  where cancelled_at is null and done_at is null;

create or replace function public.player_access(p_player uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_player public.player;
  v_regional boolean;
  v_province_sel boolean;
  v_wing_sel boolean;
  v_event boolean;
begin
  if v_uid is null then
    return null;
  end if;
  select * into v_player from public.player where id = p_player;
  if not found then
    return null;
  end if;
  if public.is_admin() then
    return 'staff';
  end if;
  if v_player.user_id = v_uid then
    return 'self';
  end if;
  if exists (select 1 from public.parent_child where parent_id = v_uid and player_id = p_player)
     or exists (select 1 from public.guardian where user_id = v_uid and player_id = p_player) then
    return 'family';
  end if;
  -- Erasure confirmed: hidden from everybody except the player and the family until the final deletion.
  if v_player.deleted_at is not null then
    return null;
  end if;

  if public.has_club_role(v_player.club_id, array['club_manager', 'head_trainer', 'coach']::public.app_role[])
     or exists (
       select 1
       from public.group_member gm
       join public.training_group g on g.id = gm.group_id
       join public.group_trainer gt on gt.group_id = g.id
       where gm.player_id = p_player and g.club_id = v_player.club_id
         and gt.user_id = v_uid
         and public.in_range(gm.valid_from, gm.valid_to)
         and public.in_range(gt.valid_from, gt.valid_to)
     ) then
    return 'staff';
  end if;

  v_regional := public.has_regional_access_to_club(v_player.club_id);
  -- Trainers of a provincial or wing selection the player is in.
  v_province_sel := exists (
      select 1
      from public.group_member gm
      join public.training_group g on g.id = gm.group_id
      join public.group_trainer gt on gt.group_id = g.id
      where gm.player_id = p_player and g.province_id is not null
        and gt.user_id = v_uid
        and public.in_range(gm.valid_from, gm.valid_to)
        and public.in_range(gt.valid_from, gt.valid_to)
    );
  v_wing_sel := exists (
      select 1
      from public.group_member gm
      join public.training_group g on g.id = gm.group_id
      join public.group_trainer gt on gt.group_id = g.id
      where gm.player_id = p_player and g.wing_id is not null
        and gt.user_id = v_uid
        and public.in_range(gm.valid_from, gm.valid_to)
        and public.in_range(gt.valid_from, gt.valid_to)
    );
  v_event := exists (
      select 1
      from public.event_player ep
      join public.event_coach ec on ec.event_id = ep.event_id
      where ep.player_id = p_player and ec.user_id = v_uid
    );

  if v_regional or v_province_sel or v_wing_sel or v_event then
    if not public.is_minor(p_player)
       or exists (
         select 1 from public.consent
         where player_id = p_player and requester_id = v_uid and status = 'approved'
       )
       or public.has_consent(p_player, 'cross_club_visibility')
       or ((v_province_sel or v_regional) and public.has_consent(p_player, 'provincial_selection_sharing'))
       or (v_wing_sel and public.has_consent(p_player, 'national_selection_sharing')) then
      return 'staff';
    end if;
    return 'basic';
  end if;

  if public.has_club_role(v_player.club_id, array['trainer']::public.app_role[]) then
    return 'basic';
  end if;

  return null;
end;
$$;

create function public.request_erasure(p_player uuid, p_reason text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if not public.can_decide_consent(p_player) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.erasure_request (player_id, player_label, club_id, reason, requested_by)
  select p.id, p.first_name || ' ' || p.last_name, p.club_id, nullif(trim(p_reason), ''), auth.uid()
  from public.player p where p.id = p_player
  on conflict do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.erasure_request
    where player_id = p_player and cancelled_at is null and done_at is null;
  else
    perform public.write_audit('ERASURE_REQUESTED', p_player, jsonb_build_object('request_id', v_id));
  end if;
  return v_id;
end;
$$;

create function public.confirm_erasure(p_request uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  r public.erasure_request;
begin
  select * into r from public.erasure_request where id = p_request and cancelled_at is null and done_at is null;
  if not found or not public.is_club_manager_of_player(r.player_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if r.confirmed_at is not null then
    return;
  end if;
  update public.erasure_request
    set confirmed_by = auth.uid(), confirmed_at = now(), purge_after = now() + interval '30 days'
    where id = p_request;
  update public.player set deleted_at = now(), active = false where id = r.player_id;
  perform public.write_audit('ERASURE_CONFIRMED', r.player_id, jsonb_build_object('request_id', p_request));
end;
$$;

create function public.cancel_erasure(p_request uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  r public.erasure_request;
begin
  select * into r from public.erasure_request where id = p_request and cancelled_at is null and done_at is null;
  if not found or not (r.requested_by = auth.uid() or public.can_decide_consent(r.player_id)
                       or public.is_club_manager_of_player(r.player_id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.erasure_request set cancelled_at = now() where id = p_request;
  update public.player set deleted_at = null, active = true where id = r.player_id and deleted_at is not null;
  perform public.write_audit('ERASURE_CANCELLED', r.player_id, jsonb_build_object('request_id', p_request));
end;
$$;

-- Final deletion after 30 days (nightly job, not callable from the app).
create function public.purge_erased_players() returns integer
language plpgsql security definer set search_path = public as $$
declare
  r public.erasure_request;
  n integer := 0;
begin
  for r in
    select * from public.erasure_request
    where confirmed_at is not null and cancelled_at is null and done_at is null and purge_after <= now()
  loop
    update public.audit_log set player_label = 'ANONYMIZED' where player_id = r.player_id;
    insert into public.audit_log (action, player_label, details)
    values ('ANONYMIZED', 'ANONYMIZED', jsonb_build_object('request_id', r.id));
    delete from public.chat_channel where player_id = r.player_id;
    delete from public.notification where payload ->> 'player_id' = r.player_id::text;
    delete from public.guardian where player_id = r.player_id;
    delete from public.player where id = r.player_id;
    update public.erasure_request set done_at = now(), player_label = 'ANONYMIZED', reason = null where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- The delete itself must not write the name back into the audit log.
create or replace function public.audit_player_delete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (actor_id, actor_label, action, player_id, player_label)
  values (auth.uid(), (select coalesce(full_name, email) from public.profile where id = auth.uid()),
          'DELETE_PLAYER', null,
          case when old.deleted_at is not null then 'ANONYMIZED' else old.first_name || ' ' || old.last_name end);
  return old;
end;
$$;

alter table public.erasure_request enable row level security;
create policy erasure_request_select on public.erasure_request for select to authenticated using (
  public.is_admin() or requested_by = auth.uid()
  or (player_id is not null and (public.can_decide_consent(player_id) or public.is_club_manager_of_player(player_id)))
);
grant select on public.erasure_request to authenticated;

-- Club managers still see a hidden player on the club page (to confirm or cancel).
create function public.pending_erasures(p_club uuid)
returns table (request_id uuid, player_id uuid, player_label text, reason text, requested_at timestamptz,
               confirmed_at timestamptz, purge_after timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.player_id, r.player_label, r.reason, r.requested_at, r.confirmed_at, r.purge_after
  from public.erasure_request r
  where r.club_id = p_club and r.cancelled_at is null and r.done_at is null
    and (public.is_admin() or public.has_club_role(p_club, array['club_manager']::public.app_role[]))
  order by r.requested_at
$$;

-- ---------------------------------------------------------------------------
-- Phase 4: yearly reconfirmation reminders (in-app notification; e-mail once SMTP is set up)
-- ---------------------------------------------------------------------------
create function public.consent_reminders() returns integer
language plpgsql security definer set search_path = public as $$
declare
  n integer;
begin
  with due as (
    select c.player_id, min(c.expires_at) as expires_at,
           (min(c.expires_at)::date - current_date) as days_left
    from public.current_consent c
    where c.granted and c.expires_at is not null
      and (c.expires_at::date - current_date) in (30, 14, 7, 1)
    group by c.player_id
  ), receivers as (
    select d.*, g.user_id from due d join public.guardian g on g.player_id = d.player_id where g.user_id is not null
    union
    select d.*, pc.parent_id from due d join public.parent_child pc on pc.player_id = d.player_id
    union
    select d.*, p.user_id from due d join public.player p on p.id = d.player_id
    where p.user_id is not null and p.birth_date <= current_date - interval '16 years'
  ), ins as (
    insert into public.notification (user_id, kind, payload)
    select r.user_id, 'consent_expiring',
           jsonb_build_object('player_id', r.player_id, 'expires_at', r.expires_at, 'days_left', r.days_left,
                              'player', (select first_name || ' ' || last_name from public.player where id = r.player_id))
    from receivers r
    where not exists (
      select 1 from public.notification n
      where n.user_id = r.user_id and n.kind = 'consent_expiring'
        and n.payload ->> 'player_id' = r.player_id::text and (n.payload ->> 'days_left')::int = r.days_left
        and n.created_at > now() - interval '2 days')
    returning 1
  )
  select count(*) into n from ins;
  return n;
end;
$$;

revoke execute on function public.purge_erased_players() from public, anon, authenticated;
revoke execute on function public.consent_reminders() from public, anon, authenticated;
revoke execute on function public.request_erasure(uuid, text) from public, anon;
revoke execute on function public.confirm_erasure(uuid) from public, anon;
revoke execute on function public.cancel_erasure(uuid) from public, anon;
revoke execute on function public.pending_erasures(uuid) from public, anon;
grant execute on function public.request_erasure(uuid, text) to authenticated;
grant execute on function public.confirm_erasure(uuid) to authenticated;
grant execute on function public.cancel_erasure(uuid) to authenticated;
grant execute on function public.pending_erasures(uuid) to authenticated;
