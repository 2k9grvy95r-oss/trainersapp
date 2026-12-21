-- Favourite players on the live page (Nico, 2026-12-21): a spectator stars players on /t/<token>,
-- without logging in. The phone may then get a push message when a favourite is called to a table
-- and when their match is finished. The phone's push address is kept per tournament with the
-- tournament players it follows; nothing else about the spectator is known.

create table public.tournament_watch (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournament (id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  locale text not null default 'nl',
  entry_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tournament_id, endpoint)
);
create index on public.tournament_watch using gin (entry_ids);
alter table public.tournament_watch enable row level security; -- only through the functions below

-- Messages waiting to be pushed (sent by /api/notify).
create table public.tournament_push (
  id uuid primary key default gen_random_uuid(),
  watch_id uuid not null references public.tournament_watch (id) on delete cascade,
  kind text not null check (kind in ('call', 'result')),
  payload jsonb not null,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index on public.tournament_push (created_at) where sent_at is null;
alter table public.tournament_push enable row level security;

-- The live page needs the public push key to subscribe a phone (it is public by design).
grant execute on function public.vapid_public_key() to anon;

-- Follow players on this phone: p_entries are the tournament_entry ids of the favourites
-- (only players of published series count). An empty list stops following.
create function public.tournament_watch_set(p_token text, p_endpoint text, p_p256dh text, p_auth text,
                                            p_entries uuid[], p_locale text default 'nl')
returns int language plpgsql security definer set search_path = public as $$
declare
  v_t uuid;
  v_ids uuid[];
begin
  select id into v_t from public.tournament where public_token = p_token;
  if v_t is null then raise exception 'onbekend tornooi' using errcode = 'P0002'; end if;
  if coalesce(p_endpoint, '') !~ '^https://' or length(p_endpoint) > 1000 or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    raise exception 'ongeldig gsm-adres' using errcode = '22023';
  end if;
  select coalesce(array_agg(e.id), '{}') into v_ids
  from public.tournament_entry e join public.tournament_series s on s.id = e.series_id and s.published
  where e.tournament_id = v_t and e.id = any(coalesce(p_entries, '{}'));
  if cardinality(v_ids) = 0 then
    delete from public.tournament_watch where tournament_id = v_t and endpoint = p_endpoint;
    return 0;
  end if;
  if cardinality(v_ids) > 60 then raise exception 'te veel favorieten' using errcode = '22023'; end if;
  insert into public.tournament_watch (tournament_id, endpoint, p256dh, auth, locale, entry_ids)
  values (v_t, p_endpoint, left(p_p256dh, 200), left(p_auth, 100),
          case when p_locale in ('nl', 'fr', 'en') then p_locale else 'nl' end, v_ids)
  on conflict (tournament_id, endpoint) do update
    set p256dh = excluded.p256dh, auth = excluded.auth, locale = excluded.locale, entry_ids = excluded.entry_ids, updated_at = now();
  return cardinality(v_ids);
end $$;
revoke execute on function public.tournament_watch_set(text, text, text, text, uuid[], text) from public;
grant execute on function public.tournament_watch_set(text, text, text, text, uuid[], text) to anon, authenticated;

-- Queue messages for the phones that follow a player of this match.
create function public.tournament_match_watch() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_kind text;
  v_ser public.tournament_series;
  v_payload jsonb;
  v_url text := (select value from public.app_setting where key = 'site_url');
  v_n int;
begin
  if new.player1_id is null and new.player2_id is null then return null; end if;
  if new.status = 'playing' and new.table_no is not null
     and (tg_op = 'INSERT' or old.status is distinct from 'playing' or old.table_no is distinct from new.table_no) then
    v_kind := 'call';
  elsif new.status = 'done' and new.walkover <> 2 and tg_op = 'UPDATE' and old.status is distinct from 'done' then
    v_kind := 'result';
  else
    return null;
  end if;
  select * into v_ser from public.tournament_series where id = new.series_id;
  if not coalesce(v_ser.published, false) then return null; end if;
  v_payload := jsonb_build_object(
    'token', (select public_token from public.tournament where id = new.tournament_id),
    'series', v_ser.name, 'number', new.number, 'table', new.table_no, 'walkover', new.walkover,
    'player1', (select concat_ws(' ', last_name, first_name) from public.tournament_entry where id = new.player1_id),
    'player2', (select concat_ws(' ', last_name, first_name) from public.tournament_entry where id = new.player2_id),
    'winner', (select concat_ws(' ', last_name, first_name) from public.tournament_entry where id = new.winner_id),
    'sets', to_jsonb(new.sets));
  insert into public.tournament_push (watch_id, kind, payload)
  select w.id, v_kind, v_payload from public.tournament_watch w
  where w.tournament_id = new.tournament_id and w.entry_ids && array_remove(array[new.player1_id, new.player2_id], null);
  get diagnostics v_n = row_count;
  if v_n > 0 and v_url is not null and to_regproc('net.http_post') is not null then
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 5000)'
      using v_url || '/api/notify', jsonb_build_object('tournament_push', true),
            jsonb_build_object('Content-Type', 'application/json', 'x-dispatch-secret', public.vault_secret('notify_dispatch_secret'));
  end if;
  return null;
exception when others then
  return null; -- a message must never block saving a result
end $$;
revoke execute on function public.tournament_match_watch() from public, anon, authenticated;

create trigger tournament_match_watch after insert or update on public.tournament_match
  for each row execute function public.tournament_match_watch();

-- For /api/notify: the messages to push now (with the push key), and marking them done.
create function public.tournament_push_pending(p_secret text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public.check_dispatch_secret(p_secret);
  return jsonb_build_object(
    'site_url', (select value from public.app_setting where key = 'site_url'),
    'vapid', jsonb_build_object('public', public.vapid_public_key(), 'private', public.vault_secret('vapid_private_key')),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'payload', p.payload, 'locale', w.locale,
                         'endpoint', w.endpoint, 'keys', jsonb_build_object('p256dh', w.p256dh, 'auth', w.auth)) order by p.created_at)
                       from (select * from public.tournament_push where sent_at is null and created_at > now() - interval '2 hours'
                             order by created_at limit 200) p
                       join public.tournament_watch w on w.id = p.watch_id), '[]'));
end $$;

create function public.tournament_push_done(p_secret text, p_ids uuid[], p_gone text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.check_dispatch_secret(p_secret);
  update public.tournament_push set sent_at = now() where id = any(p_ids) and sent_at is null;
  delete from public.tournament_watch where endpoint = any(coalesce(p_gone, '{}'));
  delete from public.tournament_push where created_at < now() - interval '2 days';
end $$;

revoke execute on function public.tournament_push_pending(text) from public;
revoke execute on function public.tournament_push_done(text, uuid[], text[]) from public;
grant execute on function public.tournament_push_pending(text) to anon, authenticated;
grant execute on function public.tournament_push_done(text, uuid[], text[]) to anon, authenticated;
