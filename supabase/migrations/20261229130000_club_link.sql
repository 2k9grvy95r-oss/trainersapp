-- The link between a club and its own Nextcloud ("koppeling").
--
-- The Nextcloud app of a club never reads the tables: it only knows the functions link_v1_* below
-- (through /api/link/v1/* of this app). They are a promise. Tables and columns may change freely, as
-- long as link_v1_<part>_out and link_v1_<part>_in keep giving and taking the same field names and
-- types. supabase/tests/club_link_test.sql fails when they do not. A new field may always be added
-- (also in link_v1_describe). Anything else that changes needs a link_v2_*, next to the old one.
--
-- A part that is linked needs: its fields in link_v1_describe, _out, _in, _lock and _delete functions, and a
-- trigger that calls link_touch.

-- --- Keys ----------------------------------------------------------------------------------------
-- One key per linked Nextcloud, for one club. Only its hash is kept.
create table public.club_link (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  label text not null default 'Nextcloud' check (char_length(label) between 1 and 80),
  key_hash bytea not null unique,
  created_by uuid references public.profile (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);
create index club_link_club_idx on public.club_link (club_id);
create index club_link_created_by_idx on public.club_link (created_by);
alter table public.club_link enable row level security;
revoke all on public.club_link from anon, authenticated;
-- Everything but the hash.
grant select (id, club_id, label, created_by, created_at, last_seen_at, revoked_at) on public.club_link to authenticated;
create policy club_link_read on public.club_link for select to authenticated using (public.club_admin(club_id));

create function public.club_link_create(p_club uuid, p_label text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_key text := 'ttk_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not coalesce(public.club_admin(p_club), false) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.club_link (club_id, label, key_hash)
  values (p_club, coalesce(nullif(trim(p_label), ''), 'Nextcloud'), sha256(convert_to(v_key, 'UTF8')));
  return v_key; -- shown once
end;
$$;

create function public.club_link_revoke(p_link uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce((select public.club_admin(club_id) from public.club_link where id = p_link), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.club_link set revoked_at = now() where id = p_link and revoked_at is null;
end;
$$;

-- The club of a key. 28000 = unknown or withdrawn key.
create function public.link_club(p_key text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  l public.club_link;
begin
  select * into l from public.club_link where key_hash = sha256(convert_to(coalesce(p_key, ''), 'UTF8')) and revoked_at is null;
  if not found then raise exception 'unknown key' using errcode = '28000'; end if;
  if l.last_seen_at is null or l.last_seen_at < now() - interval '1 minute' then
    update public.club_link set last_seen_at = now() where id = l.id;
  end if;
  return l.club_id;
end;
$$;

-- --- What changed ---------------------------------------------------------------------------------
-- One row per linked record, also after it was deleted. "seq" is its version. "xid" makes reading
-- in order safe: a transaction that is still busy is never skipped (see link_v1_pull).
create sequence public.link_seq;
create table public.link_state (
  part text not null,
  record_id uuid not null,
  club_id uuid not null,
  seq bigint not null,
  xid xid8 not null,
  changed_at timestamptz not null,
  deleted boolean not null default false,
  primary key (part, record_id)
);
create index link_state_read_idx on public.link_state (club_id, part, xid, seq);
alter table public.link_state enable row level security;
revoke all on public.link_state from anon, authenticated;
revoke all on sequence public.link_seq from anon, authenticated;

create function public.link_touch(p_part text, p_id uuid, p_club uuid, p_deleted boolean) returns void
language sql security definer set search_path = public as $$
  insert into public.link_state (part, record_id, club_id, seq, xid, changed_at, deleted)
  values (p_part, p_id, p_club, nextval('public.link_seq'), pg_current_xact_id(), clock_timestamp(), p_deleted)
  on conflict (part, record_id) do update
    set club_id = excluded.club_id, seq = excluded.seq, xid = excluded.xid, changed_at = excluded.changed_at, deleted = excluded.deleted
$$;

-- --- Part: material --------------------------------------------------------------------------------
create function public.link_v1_material_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', m.name, 'category', m.category, 'quantity', m.quantity, 'location', m.location,
                            'bought_on', m.bought_on, 'value_cents', m.value_cents, 'condition', m.condition, 'note', m.note)
  from public.material m where m.id = p_id and m.org_type = 'club' and m.org_id = p_club
$$;

-- Makes or changes one record; only the given fields change.
create function public.link_v1_material_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.material m set
    name = case when f ? 'name' then f ->> 'name' else m.name end,
    category = case when f ? 'category' then nullif(f ->> 'category', '') else m.category end,
    quantity = case when f ? 'quantity' then (f ->> 'quantity')::integer else m.quantity end,
    location = case when f ? 'location' then nullif(f ->> 'location', '') else m.location end,
    bought_on = case when f ? 'bought_on' then nullif(f ->> 'bought_on', '')::date else m.bought_on end,
    value_cents = case when f ? 'value_cents' then (f ->> 'value_cents')::integer else m.value_cents end,
    condition = case when f ? 'condition' then f ->> 'condition' else m.condition end,
    note = case when f ? 'note' then nullif(f ->> 'note', '') else m.note end,
    updated_at = now()
  where m.id = p_id and m.org_type = 'club' and m.org_id = p_club;
  if found then return; end if;
  insert into public.material (id, org_type, org_id, name, category, quantity, location, bought_on, value_cents, condition, note)
  values (p_id, 'club', p_club, f ->> 'name', nullif(f ->> 'category', ''), coalesce((f ->> 'quantity')::integer, 1), nullif(f ->> 'location', ''),
          nullif(f ->> 'bought_on', '')::date, (f ->> 'value_cents')::integer, coalesce(f ->> 'condition', 'good'), nullif(f ->> 'note', ''));
end;
$$;

-- Keeps the record still while its version is checked, so a change in this app is never overwritten unseen.
create function public.link_v1_material_lock(p_id uuid) returns void
language sql security definer set search_path = public as $$
  select from public.material where id = p_id for update
$$;

create function public.link_v1_material_delete(p_id uuid, p_club uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.material where id = p_id and org_type = 'club' and org_id = p_club
$$;

create function public.link_material_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.org_type = 'club' then perform public.link_touch('material', old.id, old.org_id, true); end if;
  elsif new.org_type = 'club' then
    -- Saving without a change is no change.
    if tg_op = 'INSERT' or to_jsonb(old) - 'updated_at' is distinct from to_jsonb(new) - 'updated_at' then
      perform public.link_touch('material', new.id, new.org_id, false);
    end if;
  end if;
  return null;
end;
$$;
create trigger material_link after insert or update or delete on public.material
  for each row execute function public.link_material_changed();

select public.link_touch('material', id, org_id, false) from public.material where org_type = 'club';

-- --- The interface ----------------------------------------------------------------------------------
create function public.link_v1_fields(p_part text) returns jsonb
language sql immutable set search_path = public as $$
  select case p_part when 'material' then jsonb_build_array(
    jsonb_build_object('name', 'name', 'type', 'text', 'label', 'Naam', 'required', true, 'max', 150),
    jsonb_build_object('name', 'category', 'type', 'text', 'label', 'Soort', 'max', 60),
    jsonb_build_object('name', 'quantity', 'type', 'int', 'label', 'Aantal', 'required', true, 'min', 0, 'max', 100000),
    jsonb_build_object('name', 'location', 'type', 'text', 'label', 'Plaats', 'max', 150),
    jsonb_build_object('name', 'bought_on', 'type', 'date', 'label', 'Gekocht op'),
    jsonb_build_object('name', 'value_cents', 'type', 'money', 'label', 'Waarde per stuk', 'min', 0, 'max', 100000000),
    jsonb_build_object('name', 'condition', 'type', 'choice', 'label', 'Staat', 'required', true, 'options', jsonb_build_array(
      jsonb_build_array('new', 'Nieuw'), jsonb_build_array('good', 'Goed'), jsonb_build_array('worn', 'Versleten'), jsonb_build_array('broken', 'Stuk'))),
    jsonb_build_object('name', 'note', 'type', 'text', 'label', 'Opmerking', 'max', 500)
  ) end
$$;

create function public.link_v1_describe(p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_club uuid := public.link_club(p_key);
begin
  return jsonb_build_object(
    'interface', 1,
    'club', (select jsonb_build_object('id', id, 'name', name) from public.club where id = v_club),
    'parts', (select jsonb_agg(jsonb_build_object('part', p.part, 'label', p.label, 'fields', public.link_v1_fields(p.part),
                                 'count', (select count(*) from public.link_state s where s.part = p.part and s.club_id = v_club and not s.deleted)))
              from (values ('material', 'Materiaal')) p (part, label)));
end;
$$;

create function public.link_check_part(p_part text) returns void
language plpgsql immutable set search_path = public as $$
begin
  if public.link_v1_fields(p_part) is null then raise exception 'unknown part' using errcode = 'P0002'; end if;
end;
$$;

-- What changed after the cursor (the "cursor" of the last answer; null = everything). Records of
-- transactions that may still be busy wait for the next call, so nothing is ever skipped.
-- "reset" = the cursor is from another database (a restored back-up): start again from null.
create function public.link_v1_pull(p_key text, p_part text, p_cursor text default null, p_limit integer default 200) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_club uuid := public.link_club(p_key);
  v_limit integer := least(greatest(coalesce(p_limit, 200), 1), 500);
  v_xid xid8 := '0';
  v_seq bigint := 0;
  v_records jsonb;
  v_n integer;
  r record;
begin
  perform public.link_check_part(p_part);
  if p_cursor is not null then
    if p_cursor !~ '^\d{1,19}-\d{1,18}$' then raise exception 'bad cursor' using errcode = '22023'; end if;
    v_xid := split_part(p_cursor, '-', 1)::xid8;
    v_seq := split_part(p_cursor, '-', 2)::bigint;
    if v_xid >= pg_snapshot_xmax(pg_current_snapshot()) then return jsonb_build_object('reset', true); end if;
  end if;
  v_records := '[]';
  v_n := 0;
  for r in
    select s.record_id, s.seq, s.xid, s.changed_at, s.deleted from public.link_state s
    where s.club_id = v_club and s.part = p_part and (s.xid, s.seq) > (v_xid, v_seq)
      and s.xid < pg_snapshot_xmin(pg_current_snapshot())
    order by s.xid, s.seq limit v_limit
  loop
    v_records := v_records || jsonb_build_object('id', r.record_id, 'version', r.seq, 'changed_at', r.changed_at,
                                                 'deleted', r.deleted, 'data', public.link_v1_data(p_part, r.record_id, v_club));
    v_xid := r.xid; v_seq := r.seq; v_n := v_n + 1;
  end loop;
  return jsonb_build_object('records', v_records, 'cursor', v_xid::text || '-' || v_seq, 'more', v_n = v_limit);
end;
$$;

create function public.link_v1_data(p_part text, p_id uuid, p_club uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  perform public.link_check_part(p_part);
  execute format('select public.%I($1, $2)', 'link_v1_' || p_part || '_out') into v using p_id, p_club;
  return v;
end;
$$;

-- One change from Nextcloud. p_base = the version it was made on (null = a new record).
-- status: ok, stale (changed here in the meantime: nothing done, "data" is what stands here),
-- or rejected (with the reason).
create function public.link_v1_push(p_key text, p_part text, p_id uuid, p_base bigint, p_fields jsonb, p_deleted boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_club uuid := public.link_club(p_key);
  s public.link_state;
  v_unknown text;
  v_status text := 'ok';
  v_reason text;
begin
  perform public.link_check_part(p_part);
  if p_id is null or jsonb_typeof(coalesce(p_fields, '{}')) <> 'object' then raise exception 'bad request' using errcode = '22023'; end if;
  -- Two pushes of the same record wait for each other.
  perform pg_advisory_xact_lock(hashtextextended('link:' || p_part || ':' || p_id, 0));
  execute format('select public.%I($1)', 'link_v1_' || p_part || '_lock') using p_id;
  select * into s from public.link_state where part = p_part and record_id = p_id;
  if found and s.club_id <> v_club then
    return jsonb_build_object('status', 'rejected', 'reason', 'not_yours');
  end if;
  select string_agg(k, ', ') into v_unknown from jsonb_object_keys(coalesce(p_fields, '{}')) k
  where not exists (select 1 from jsonb_array_elements(public.link_v1_fields(p_part)) f where f ->> 'name' = k);
  if v_unknown is not null then return jsonb_build_object('status', 'rejected', 'reason', 'unknown_field', 'detail', v_unknown); end if;

  if s.seq is distinct from p_base then
    v_status := 'stale';
  elsif p_deleted then
    execute format('select public.%I($1, $2)', 'link_v1_' || p_part || '_delete') using p_id, v_club;
  else
    begin
      execute format('select public.%I($1, $2, $3)', 'link_v1_' || p_part || '_in') using p_id, v_club, coalesce(p_fields, '{}');
    exception
      when unique_violation then return jsonb_build_object('status', 'rejected', 'reason', 'not_yours');
      when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then
        get stacked diagnostics v_reason = message_text;
        return jsonb_build_object('status', 'rejected', 'reason', 'invalid', 'detail', left(v_reason, 200));
    end;
  end if;
  select * into s from public.link_state where part = p_part and record_id = p_id;
  return jsonb_build_object('status', v_status, 'version', s.seq, 'changed_at', s.changed_at, 'deleted', coalesce(s.deleted, false),
                            'data', public.link_v1_data(p_part, p_id, v_club));
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['link_club(text)', 'link_touch(text, uuid, uuid, boolean)', 'link_v1_material_out(uuid, uuid)', 'link_v1_material_in(uuid, uuid, jsonb)',
    'link_v1_material_delete(uuid, uuid)', 'link_v1_material_lock(uuid)', 'link_material_changed()', 'link_v1_fields(text)', 'link_check_part(text)', 'link_v1_data(text, uuid, uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['club_link_create(uuid, text)', 'club_link_revoke(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  -- The key is the login.
  foreach f in array array['link_v1_describe(text)', 'link_v1_pull(text, text, text, integer)', 'link_v1_push(text, text, uuid, bigint, jsonb, boolean)'] loop
    execute format('revoke execute on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
