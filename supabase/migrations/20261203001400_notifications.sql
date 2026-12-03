-- In-app notifications: who gets told what. E-mail and push follow once SMTP and
-- push keys are set up; the "sent_via" column is ready for that.

-- Player plus the accounts that follow the player (own login, parents, guardians with a login).
create function public.player_followers(p_player uuid) returns table (user_id uuid)
language sql stable security definer set search_path = public as $$
  select p.user_id from public.player p where p.id = p_player and p.user_id is not null
  union
  select pc.parent_id from public.parent_child pc where pc.player_id = p_player
  union
  select g.user_id from public.guardian g where g.player_id = p_player and g.user_id is not null
$$;
revoke execute on function public.player_followers(uuid) from public, anon, authenticated;

-- Current trainers of the player's groups this season.
create function public.player_trainers(p_player uuid) returns table (user_id uuid)
language sql stable security definer set search_path = public as $$
  select distinct gt.user_id
  from public.group_member gm
  join public.training_group g on g.id = gm.group_id
  join public.season s on s.id = g.season_id and s.is_current
  join public.group_trainer gt on gt.group_id = g.id
  where gm.player_id = p_player
    and public.in_range(gm.valid_from, gm.valid_to)
    and public.in_range(gt.valid_from, gt.valid_to)
$$;
revoke execute on function public.player_trainers(uuid) from public, anon, authenticated;

create function public.player_name(p_player uuid) returns text
language sql stable security definer set search_path = public as $$
  select first_name || ' ' || last_name from public.player where id = p_player
$$;

-- Absence reported → trainers of the player (not the one who reported it).
create function public.notify_absence() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.notification (user_id, kind, payload)
  select t.user_id, 'absence',
         jsonb_build_object('player_id', new.player_id, 'player', public.player_name(new.player_id),
                            'from', new.from_date, 'to', new.to_date, 'reason', new.reason)
  from public.player_trainers(new.player_id) t
  where t.user_id is distinct from auth.uid();
  return new;
end;
$$;
create trigger notify_absence after insert on public.absence
  for each row execute function public.notify_absence();

-- Selected for an interclub or tournament → player and parents.
create function public.notify_selection() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  e public.event;
begin
  select * into e from public.event where id = new.event_id;
  if e.date < current_date then
    return new;
  end if;
  insert into public.notification (user_id, kind, payload)
  select f.user_id, 'selected',
         jsonb_build_object('player_id', new.player_id, 'player', public.player_name(new.player_id),
                            'event_id', e.id, 'event', e.name, 'date', e.date, 'kind', e.kind)
  from public.player_followers(new.player_id) f
  where f.user_id is distinct from auth.uid();
  return new;
end;
$$;
create trigger notify_selection after insert on public.event_player
  for each row execute function public.notify_selection();

-- Training cancelled → players of the group and their parents.
create function public.notify_training_cancelled() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' and new.date >= current_date then
    insert into public.notification (user_id, kind, payload)
    select distinct f.user_id, 'training_cancelled',
           jsonb_build_object('training_id', new.id, 'group', g.name, 'date', new.date, 'start_time', new.start_time)
    from public.group_member gm
    join public.training_group g on g.id = gm.group_id
    cross join lateral public.player_followers(gm.player_id) f
    where gm.group_id = new.group_id and public.in_range(gm.valid_from, gm.valid_to)
      and f.user_id is distinct from auth.uid();
  end if;
  return new;
end;
$$;
create trigger notify_training_cancelled after update of status on public.training
  for each row execute function public.notify_training_cancelled();

-- Erasure requested → club managers of the club.
create function public.notify_erasure_request() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.notification (user_id, kind, payload)
  select distinct r.user_id, 'erasure_requested',
         jsonb_build_object('player_id', new.player_id, 'player', new.player_label, 'club_id', new.club_id)
  from public.role_assignment r
  where r.club_id = new.club_id and r.role = 'club_manager' and public.in_range(r.valid_from, r.valid_to);
  return new;
end;
$$;
create trigger notify_erasure_request after insert on public.erasure_request
  for each row execute function public.notify_erasure_request();

-- Someone outside the club asks to see a minor's details → parents.
create function public.notify_consent_request() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'requested' then
    insert into public.notification (user_id, kind, payload)
    select f.user_id, 'consent_requested',
           jsonb_build_object('player_id', new.player_id, 'player', public.player_name(new.player_id),
                              'requester', (select coalesce(full_name, email) from public.profile where id = new.requester_id))
    from public.player_followers(new.player_id) f
    where f.user_id is distinct from new.requester_id;
  end if;
  return new;
end;
$$;
create trigger notify_consent_request after insert on public.consent
  for each row execute function public.notify_consent_request();

create function public.unread_notifications() returns bigint
language sql stable security definer set search_path = public as $$
  select count(*) from public.notification where user_id = auth.uid() and read_at is null
$$;

create function public.mark_notifications_read() returns void
language sql security definer set search_path = public as $$
  update public.notification set read_at = now() where user_id = auth.uid() and read_at is null
$$;

-- Keep the table small: read notifications go after 90 days, all after a year.
create function public.prune_notifications() returns integer
language sql security definer set search_path = public as $$
  with d as (
    delete from public.notification
    where (read_at is not null and created_at < now() - interval '90 days') or created_at < now() - interval '1 year'
    returning 1
  )
  select count(*)::integer from d
$$;
revoke execute on function public.prune_notifications() from public, anon, authenticated;
revoke execute on function public.player_name(uuid) from public, anon, authenticated;
revoke execute on function public.unread_notifications() from public, anon;
revoke execute on function public.mark_notifications_read() from public, anon;
grant execute on function public.unread_notifications() to authenticated;
grant execute on function public.mark_notifications_read() to authenticated;
