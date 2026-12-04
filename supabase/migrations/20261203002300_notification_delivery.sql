-- Notifications outside the app (G2): push on the phone and e-mail, per kind on or off.
--
-- How a notification travels:
--   1. a row is added to public.notification (by the existing triggers);
--   2. a trigger asks the app, through pg_net, to deliver it (POST <site_url>/api/notify);
--   3. the app reads what it needs with a secret that only the database and that call know
--      (dispatch_context), sends push and/or e-mail, and marks the row (mark_dispatched).
--   Rows that were missed are picked up by the next call (dispatch_pending).
-- Secrets (dispatch secret, push keys, SMTP password) stay in Supabase Vault.

-- ---------------------------------------------------------------------------
-- Preferences per kind
-- ---------------------------------------------------------------------------
create table public.notification_pref (
  user_id uuid not null references public.profile (id) on delete cascade,
  kind text not null,
  push boolean not null default true,
  email boolean not null default false,
  primary key (user_id, kind)
);
alter table public.notification_pref enable row level security;
create policy notification_pref_own on public.notification_pref for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Phones that accepted push live in public.push_subscription (made earlier; keys = {p256dh, auth}).

-- E-mail is on by default for what someone has to act on; push for everything.
create function public.default_email(p_kind text) returns boolean
language sql immutable as $$
  select p_kind in ('consent_requested', 'consent_expiring', 'join_request', 'join_approved',
                    'erasure_requested', 'selected', 'training_cancelled', 'training_planned', 'app_error')
$$;

-- ---------------------------------------------------------------------------
-- Settings: site address, SMTP (admin), secrets
-- ---------------------------------------------------------------------------
insert into public.app_setting (key, value) values ('site_url', 'https://trainersapp-eight.vercel.app')
on conflict (key) do nothing;

create function public.vault_secret(p_name text) returns text
language sql stable security definer set search_path = public as $$
  select decrypted_secret from vault.decrypted_secrets where name = p_name limit 1
$$;
revoke execute on function public.vault_secret(text) from public, anon, authenticated;

create function public.put_vault_secret(p_name text, p_value text, p_description text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  select id into v_id from vault.secrets where name = p_name;
  if v_id is null then
    perform vault.create_secret(p_value, p_name, p_description);
  else
    perform vault.update_secret(v_id, p_value);
  end if;
end;
$$;
revoke execute on function public.put_vault_secret(text, text, text) from public, anon, authenticated;

do $$
begin
  if public.vault_secret('notify_dispatch_secret') is null then
    perform public.put_vault_secret('notify_dispatch_secret',
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'Shared between the database and /api/notify');
  end if;
end $$;

-- Admin: mail server for e-mail notifications (e.g. the mailbox at the hosting provider).
create function public.set_smtp_settings(p_host text, p_port integer, p_user text, p_from text,
                                         p_password text default null, p_site_url text default null)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.app_setting (key, value, updated_by, updated_at) values
    ('smtp_host', nullif(trim(p_host), ''), auth.uid(), now()),
    ('smtp_port', p_port::text, auth.uid(), now()),
    ('smtp_user', nullif(trim(p_user), ''), auth.uid(), now()),
    ('smtp_from', nullif(trim(p_from), ''), auth.uid(), now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  if nullif(trim(coalesce(p_site_url, '')), '') is not null then
    update public.app_setting set value = rtrim(trim(p_site_url), '/'), updated_by = auth.uid(), updated_at = now()
    where key = 'site_url';
  end if;
  if nullif(p_password, '') is not null then
    perform public.put_vault_secret('smtp_password', p_password, 'SMTP password (set by an admin in the app)');
    insert into public.app_setting (key, value, updated_by, updated_at)
    values ('smtp_password_set_at', now()::text, auth.uid(), now())
    on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  end if;
end;
$$;
revoke execute on function public.set_smtp_settings(text, integer, text, text, text, text) from public, anon;
grant execute on function public.set_smtp_settings(text, integer, text, text, text, text) to authenticated;

-- The public push key (the app needs it to subscribe a phone).
create function public.vapid_public_key() returns text
language sql stable security definer set search_path = public as $$
  select value from public.app_setting where key = 'vapid_public_key'
$$;
revoke execute on function public.vapid_public_key() from public, anon;
grant execute on function public.vapid_public_key() to authenticated;

-- ---------------------------------------------------------------------------
-- Functions for /api/notify (anon key + the dispatch secret)
-- ---------------------------------------------------------------------------
create function public.check_dispatch_secret(p_secret text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if p_secret is null or p_secret <> coalesce(public.vault_secret('notify_dispatch_secret'), '') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
end;
$$;
revoke execute on function public.check_dispatch_secret(text) from public, anon, authenticated;

-- Push keys are made once by the "Database bijwerken" workflow (the database cannot make them).
create function public.init_vapid_keys(p_public text, p_private text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if public.vapid_public_key() is not null then
    return false;
  end if;
  perform public.put_vault_secret('vapid_private_key', p_private, 'Web push private key');
  insert into public.app_setting (key, value) values ('vapid_public_key', p_public)
  on conflict (key) do update set value = excluded.value;
  return true;
end;
$$;
revoke execute on function public.init_vapid_keys(text, text) from public, anon, authenticated;

-- Anyone: send yourself a test notification (checks phone and mail settings).
create function public.send_test_notification() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'not logged in' using errcode = '42501';
  end if;
  if (select count(*) from public.notification where user_id = auth.uid() and kind = 'test'
      and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'too many' using errcode = '54000';
  end if;
  insert into public.notification (user_id, kind, payload) values (auth.uid(), 'test', '{}');
end;
$$;
revoke execute on function public.send_test_notification() from public, anon;
grant execute on function public.send_test_notification() to authenticated;

create function public.dispatch_context(p_secret text, p_notification uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  n public.notification;
  v jsonb;
begin
  perform public.check_dispatch_secret(p_secret);
  select * into n from public.notification where id = p_notification;
  if not found or n.sent_via <> '{}' then
    return null;
  end if;
  select jsonb_build_object(
    'id', n.id, 'kind', n.kind, 'payload', n.payload, 'created_at', n.created_at,
    'email', p.email, 'name', p.full_name, 'locale', coalesce(p.locale, 'nl'),
    'want_email', n.kind = 'test' or coalesce(np.email, public.default_email(n.kind)),
    'want_push', n.kind = 'test' or coalesce(np.push, true),
    'subscriptions', coalesce((select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'keys', s.keys))
                               from public.push_subscription s where s.user_id = n.user_id), '[]'::jsonb),
    'site_url', (select value from public.app_setting where key = 'site_url'),
    'smtp', case when (select value from public.app_setting where key = 'smtp_host') is not null then jsonb_build_object(
      'host', (select value from public.app_setting where key = 'smtp_host'),
      'port', (select value from public.app_setting where key = 'smtp_port')::integer,
      'user', (select value from public.app_setting where key = 'smtp_user'),
      'from', (select value from public.app_setting where key = 'smtp_from'),
      'password', public.vault_secret('smtp_password')) end,
    'vapid', case when public.vapid_public_key() is not null then jsonb_build_object(
      'public', public.vapid_public_key(), 'private', public.vault_secret('vapid_private_key')) end)
  into v
  from public.profile p
  left join public.notification_pref np on np.user_id = p.id and np.kind = n.kind
  where p.id = n.user_id;
  return v;
end;
$$;

-- Notifications of the last day that were never delivered (e.g. the app was down).
create function public.dispatch_pending(p_secret text) returns setof uuid
language plpgsql security definer set search_path = public as $$
begin
  perform public.check_dispatch_secret(p_secret);
  return query
    select id from public.notification
    where sent_via = '{}' and created_at > now() - interval '1 day' and created_at < now() - interval '2 minutes'
    order by created_at limit 50;
end;
$$;

create function public.mark_dispatched(p_secret text, p_notification uuid, p_channels text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.check_dispatch_secret(p_secret);
  update public.notification
    set sent_via = case when cardinality(p_channels) = 0 then array['none'] else p_channels end
    where id = p_notification and sent_via = '{}';
end;
$$;

create function public.drop_push_subscription(p_secret text, p_endpoint text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.check_dispatch_secret(p_secret);
  delete from public.push_subscription where endpoint = p_endpoint;
end;
$$;

revoke execute on function public.dispatch_context(text, uuid) from public;
revoke execute on function public.dispatch_pending(text) from public;
revoke execute on function public.mark_dispatched(text, uuid, text[]) from public;
revoke execute on function public.drop_push_subscription(text, text) from public;
grant execute on function public.dispatch_context(text, uuid) to anon, authenticated;
grant execute on function public.dispatch_pending(text) to anon, authenticated;
grant execute on function public.mark_dispatched(text, uuid, text[]) to anon, authenticated;
grant execute on function public.drop_push_subscription(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Trigger: ask the app to deliver (pg_net; skipped where pg_net is not installed)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
end $$;

create function public.request_delivery() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_url text := (select value from public.app_setting where key = 'site_url');
begin
  if v_url is not null and to_regproc('net.http_post') is not null then
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 5000)'
      using v_url || '/api/notify',
            jsonb_build_object('id', new.id),
            jsonb_build_object('Content-Type', 'application/json',
                               'x-dispatch-secret', public.vault_secret('notify_dispatch_secret'));
  end if;
  return new;
exception when others then
  return new; -- delivery must never block the action that made the notification
end;
$$;
revoke execute on function public.request_delivery() from public, anon, authenticated;

create trigger notification_deliver after insert on public.notification
  for each row execute function public.request_delivery();

-- ---------------------------------------------------------------------------
-- New kinds: chat message and training planned
-- ---------------------------------------------------------------------------
-- Who may read a channel: trainers/managers of the group or the staff member, and the
-- player (and, for minors, parents and guardians with a login). Same rule as can_use_channel.
create function public.channel_recipients(p_channel uuid) returns table (user_id uuid)
language sql stable security definer set search_path = public as $$
  with c as (select * from public.chat_channel where id = p_channel),
  players as (
    select gm.player_id from c join public.group_member gm on gm.group_id = c.group_id
    where c.kind = 'group' and public.in_range(gm.valid_from, gm.valid_to)
    union select c.player_id from c where c.kind = 'direct'
  )
  select gt.user_id from c join public.group_trainer gt on gt.group_id = c.group_id
  where c.kind = 'group' and public.in_range(gt.valid_from, gt.valid_to)
  union select c.staff_id from c where c.kind = 'direct'
  union select p.user_id from players x join public.player p on p.id = x.player_id where p.user_id is not null
  union select pc.parent_id from players x join public.parent_child pc on pc.player_id = x.player_id
        where public.is_minor(x.player_id)
  union select g.user_id from players x join public.guardian g on g.player_id = x.player_id
        where g.user_id is not null and public.is_minor(x.player_id)
$$;
revoke execute on function public.channel_recipients(uuid) from public, anon, authenticated;

-- One notification per channel until the chat is opened again (no flood during a busy chat).
create function public.notify_chat_message() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_title text;
  v_author text;
begin
  select case when c.kind = 'group' then g.name else public.player_name(c.player_id) end
    into v_title from public.chat_channel c left join public.training_group g on g.id = c.group_id
    where c.id = new.channel_id;
  select coalesce(nullif(trim(full_name), ''), split_part(email, '@', 1)) into v_author
    from public.profile where id = new.author_id;
  insert into public.notification (user_id, kind, payload)
  select r.user_id, 'chat_message',
         jsonb_build_object('channel_id', new.channel_id, 'channel', v_title, 'author', v_author,
                            'preview', left(new.body, 120))
  from public.channel_recipients(new.channel_id) r
  where r.user_id is not null and r.user_id is distinct from new.author_id
    and not exists (select 1 from public.notification n
                    where n.user_id = r.user_id and n.kind = 'chat_message' and n.read_at is null
                      and n.payload->>'channel_id' = new.channel_id::text
                      and n.created_at > coalesce((select cr.last_read_at from public.chat_read cr
                                                   where cr.channel_id = new.channel_id and cr.user_id = r.user_id),
                                                  '-infinity'::timestamptz));
  return new;
end;
$$;
revoke execute on function public.notify_chat_message() from public, anon, authenticated;
create trigger chat_message_notify after insert on public.chat_message
  for each row execute function public.notify_chat_message();

-- A training becomes "planned": the group's players (and parents of minors) are told.
create function public.notify_training_planned() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'planned' and old.status is distinct from 'planned' and new.date >= current_date then
    insert into public.notification (user_id, kind, payload)
    select distinct f.user_id, 'training_planned',
           jsonb_build_object('training_id', new.id, 'date', new.date,
                              'time', to_char(new.start_time, 'HH24:MI'),
                              'group', (select name from public.training_group where id = new.group_id))
    from public.group_member gm
    cross join lateral public.player_followers(gm.player_id) f
    where gm.group_id = new.group_id and public.in_range(gm.valid_from, gm.valid_to) and f.user_id is not null;
  end if;
  return new;
end;
$$;
revoke execute on function public.notify_training_planned() from public, anon, authenticated;
create trigger training_planned_notify after update of status on public.training
  for each row execute function public.notify_training_planned();

-- This phone: register for push (a shared phone moves to whoever registers last).
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'not logged in' using errcode = '42501';
  end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    raise exception 'bad subscription' using errcode = '22023';
  end if;
  insert into public.push_subscription (user_id, endpoint, keys, user_agent)
  values (auth.uid(), p_endpoint, jsonb_build_object('p256dh', p_p256dh, 'auth', p_auth), left(p_user_agent, 200))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, keys = excluded.keys, user_agent = excluded.user_agent, created_at = now();
end;
$$;
revoke execute on function public.save_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;
