-- The link with the club's Nextcloud, part 2: the board (sponsors and their deals, meetings with
-- agenda and attendance, actions, the yearly calendar). See 20261229130000_club_link.sql.
--
-- New in the interface (only added, so v1 stays v1):
--   parts:   "parent" (a part that belongs to records of another part: same settings and rights there)
--            and "key" (fields that make a record unique; its id is then link_key_id of their values).
--   fields:  types "bool", "time" (HH:MM) and "ref" (id of a record of the part in "part");
--            "default", "long" (more lines) and "format" (email | url).
--   push:    rejected with "no_parent" (send the parent first) or "has_children" (delete those first).
-- A person of the club's board is a choice: the options are the names.

-- --- Board members, also without a login ------------------------------------------------------------
create function public.org_board_people(p_type text, p_org uuid) returns table (user_id uuid, name text, function text)
language sql stable security definer set search_path = public as $$
  select distinct on (f.user_id) f.user_id, coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)), f.function
  from public.club_function f join public.profile p on p.id = f.user_id
  where p_type = 'club' and f.club_id = p_org and f.function in ('chair', 'secretary', 'treasurer', 'board_member')
    and public.in_range(f.valid_from, f.valid_to)
  union all
  select distinct on (f.user_id) f.user_id, coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)), f.function
  from public.org_function f join public.profile p on p.id = f.user_id
  where f.org_type = p_type and f.org_id = p_org and public.in_range(f.valid_from, f.valid_to)
$$;
revoke execute on function public.org_board_people(text, uuid) from public, anon, authenticated;

create or replace function public.org_board_users(p_type text, p_org uuid) returns table (user_id uuid, name text, function text)
language sql stable security definer set search_path = public as $$
  select b.user_id, b.name, b.function from public.org_board_people(p_type, p_org) b where public.org_is_board(p_type, p_org)
$$;

-- As before, but it also works for a change that comes in through the link (who may write is
-- guarded by the policies and by the key).
create or replace function public.board_action_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.owner_user_id is not null and (tg_op = 'INSERT' or new.owner_user_id is distinct from old.owner_user_id) then
    select b.name into new.owner from public.org_board_people(new.org_type, new.org_id) b where b.user_id = new.owner_user_id limit 1;
    if not found then
      raise exception 'not on this board' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.due_date is distinct from old.due_date then
    new.reminded_on := null;
  end if;
  return new;
end;
$$;

-- --- Attendance gets an id ----------------------------------------------------------------------------
-- Made from the meeting and the person, so both sides give the same record the same id.
create function public.link_key_id(variadic p_values text[]) returns uuid
language sql immutable set search_path = public as $$ select md5(array_to_string(p_values, '|'))::uuid $$;
alter table public.board_attendance add column id uuid generated always as (md5(meeting_id::text || '|' || user_id::text)::uuid) stored;

-- --- What changed ----------------------------------------------------------------------------------------
-- Arguments: the part, columns whose change does not count (a,b), and for a record without its own
-- club: the part and the column of its parent.
create function public.link_row_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_new jsonb;
  v_club uuid;
begin
  if tg_op = 'DELETE' then
    -- The parent may be gone already; the note of the record still knows the club.
    select club_id into v_club from public.link_state where part = tg_argv[0] and record_id = old.id;
    if found then perform public.link_touch(tg_argv[0], old.id, v_club, true); end if;
    return null;
  end if;
  v_new := to_jsonb(new) - string_to_array(tg_argv[1], ',');
  if tg_op = 'UPDATE' and v_new is not distinct from to_jsonb(old) - string_to_array(tg_argv[1], ',') then return null; end if;
  if tg_nargs = 2 then
    if v_new ->> 'org_type' = 'club' then v_club := (v_new ->> 'org_id')::uuid; end if;
  else
    select club_id into v_club from public.link_state where part = tg_argv[2] and record_id = (v_new ->> tg_argv[3])::uuid;
  end if;
  if v_club is not null then perform public.link_touch(tg_argv[0], new.id, v_club, false); end if;
  return null;
end;
$$;
create trigger sponsor_link after insert or update or delete on public.sponsor
  for each row execute function public.link_row_changed('sponsor', '');
create trigger sponsor_deal_link after insert or update or delete on public.sponsor_deal
  for each row execute function public.link_row_changed('sponsor_deal', '', 'sponsor', 'sponsor_id');
create trigger board_meeting_link after insert or update or delete on public.board_meeting
  for each row execute function public.link_row_changed('board_meeting', 'invited_at');
create trigger board_agenda_item_link after insert or update or delete on public.board_agenda_item
  for each row execute function public.link_row_changed('board_agenda_item', '', 'board_meeting', 'meeting_id');
create trigger board_attendance_link after insert or update or delete on public.board_attendance
  for each row execute function public.link_row_changed('board_attendance', '', 'board_meeting', 'meeting_id');
create trigger board_action_link after insert or update or delete on public.board_action
  for each row execute function public.link_row_changed('board_action', 'reminded_on');
create trigger board_calendar_item_link after insert or update or delete on public.board_calendar_item
  for each row execute function public.link_row_changed('board_calendar_item', '');

select public.link_touch('sponsor', id, org_id, false) from public.sponsor where org_type = 'club';
select public.link_touch('sponsor_deal', d.id, s.org_id, false) from public.sponsor_deal d join public.sponsor s on s.id = d.sponsor_id where s.org_type = 'club';
select public.link_touch('board_meeting', id, org_id, false) from public.board_meeting where org_type = 'club';
select public.link_touch('board_agenda_item', a.id, m.org_id, false) from public.board_agenda_item a join public.board_meeting m on m.id = a.meeting_id where m.org_type = 'club';
select public.link_touch('board_attendance', a.id, m.org_id, false) from public.board_attendance a join public.board_meeting m on m.id = a.meeting_id where m.org_type = 'club';
select public.link_touch('board_action', id, org_id, false) from public.board_action where org_type = 'club';
select public.link_touch('board_calendar_item', id, org_id, false) from public.board_calendar_item where org_type = 'club';

-- --- Helpers for the parts ----------------------------------------------------------------------------------
-- Only a parent of the same club. 23503 = the parent is not (yet) here.
create function public.link_check_parent(p_part text, p_id uuid, p_club uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.link_state where part = p_part and record_id = p_id and club_id = p_club and not deleted) then
    raise exception 'no parent' using errcode = '23503';
  end if;
end;
$$;

-- A parent goes last, so a record that was added here in the meantime never disappears with it.
create function public.link_check_children(p_part text, p_column text, p_id uuid) returns void
language plpgsql stable security definer set search_path = public as $$
declare v boolean;
begin
  execute format('select exists (select 1 from public.%I where %I = $1)', p_part, p_column) into v using p_id;
  if v then raise exception 'has children' using errcode = '23001'; end if;
end;
$$;

-- --- Part: sponsor ----------------------------------------------------------------------------------------
create function public.link_v1_sponsor_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', s.name, 'contact', s.contact, 'email', s.email, 'phone', s.phone, 'website', s.website, 'active', s.active, 'note', s.note)
  from public.sponsor s where s.id = p_id and s.org_type = 'club' and s.org_id = p_club
$$;
create function public.link_v1_sponsor_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.sponsor s set
    name = case when f ? 'name' then f ->> 'name' else s.name end,
    contact = case when f ? 'contact' then nullif(f ->> 'contact', '') else s.contact end,
    email = case when f ? 'email' then nullif(f ->> 'email', '') else s.email end,
    phone = case when f ? 'phone' then nullif(f ->> 'phone', '') else s.phone end,
    website = case when f ? 'website' then nullif(f ->> 'website', '') else s.website end,
    active = case when f ? 'active' then coalesce((f ->> 'active')::boolean, false) else s.active end,
    note = case when f ? 'note' then nullif(f ->> 'note', '') else s.note end
  where s.id = p_id and s.org_type = 'club' and s.org_id = p_club;
  if found then return; end if;
  insert into public.sponsor (id, org_type, org_id, name, contact, email, phone, website, active, note)
  values (p_id, 'club', p_club, f ->> 'name', nullif(f ->> 'contact', ''), nullif(f ->> 'email', ''), nullif(f ->> 'phone', ''), nullif(f ->> 'website', ''),
          coalesce((f ->> 'active')::boolean, true), nullif(f ->> 'note', ''));
end;
$$;
create function public.link_v1_sponsor_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.sponsor where id = p_id for update $$;
create function public.link_v1_sponsor_delete(p_id uuid, p_club uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.link_check_children('sponsor_deal', 'sponsor_id', p_id);
  delete from public.sponsor where id = p_id and org_type = 'club' and org_id = p_club;
end;
$$;

-- --- Part: sponsor_deal -------------------------------------------------------------------------------------
create function public.link_v1_sponsor_deal_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('sponsor', d.sponsor_id, 'season', d.season, 'amount_cents', d.amount_cents, 'in_kind', d.in_kind,
                            'return_service', d.return_service, 'status', d.status, 'contract_url', d.contract_url)
  from public.sponsor_deal d join public.sponsor s on s.id = d.sponsor_id where d.id = p_id and s.org_type = 'club' and s.org_id = p_club
$$;
create function public.link_v1_sponsor_deal_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if f ? 'sponsor' then perform public.link_check_parent('sponsor', (f ->> 'sponsor')::uuid, p_club); end if;
  update public.sponsor_deal d set
    sponsor_id = case when f ? 'sponsor' then (f ->> 'sponsor')::uuid else d.sponsor_id end,
    season = case when f ? 'season' then f ->> 'season' else d.season end,
    amount_cents = case when f ? 'amount_cents' then coalesce((f ->> 'amount_cents')::integer, 0) else d.amount_cents end,
    in_kind = case when f ? 'in_kind' then nullif(f ->> 'in_kind', '') else d.in_kind end,
    return_service = case when f ? 'return_service' then nullif(f ->> 'return_service', '') else d.return_service end,
    status = case when f ? 'status' then f ->> 'status' else d.status end,
    contract_url = case when f ? 'contract_url' then nullif(f ->> 'contract_url', '') else d.contract_url end
  where d.id = p_id and exists (select 1 from public.sponsor s where s.id = d.sponsor_id and s.org_type = 'club' and s.org_id = p_club);
  if found then return; end if;
  insert into public.sponsor_deal (id, sponsor_id, season, amount_cents, in_kind, return_service, status, contract_url)
  values (p_id, (f ->> 'sponsor')::uuid, f ->> 'season', coalesce((f ->> 'amount_cents')::integer, 0), nullif(f ->> 'in_kind', ''),
          nullif(f ->> 'return_service', ''), coalesce(f ->> 'status', 'proposed'), nullif(f ->> 'contract_url', ''));
end;
$$;
create function public.link_v1_sponsor_deal_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.sponsor_deal where id = p_id for update $$;
create function public.link_v1_sponsor_deal_delete(p_id uuid, p_club uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.sponsor_deal d using public.sponsor s where d.id = p_id and s.id = d.sponsor_id and s.org_type = 'club' and s.org_id = p_club
$$;

-- --- Part: board_meeting ------------------------------------------------------------------------------------
create function public.link_v1_board_meeting_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('title', m.title, 'meeting_date', m.meeting_date, 'start_time', to_char(m.start_time, 'HH24:MI'), 'location', m.location,
                            'kind', m.kind, 'notes', m.notes, 'minutes_approved', m.minutes_approved)
  from public.board_meeting m where m.id = p_id and m.org_type = 'club' and m.org_id = p_club
$$;
create function public.link_v1_board_meeting_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.board_meeting m set
    title = case when f ? 'title' then f ->> 'title' else m.title end,
    meeting_date = case when f ? 'meeting_date' then nullif(f ->> 'meeting_date', '')::date else m.meeting_date end,
    start_time = case when f ? 'start_time' then nullif(f ->> 'start_time', '')::time else m.start_time end,
    location = case when f ? 'location' then nullif(f ->> 'location', '') else m.location end,
    kind = case when f ? 'kind' then f ->> 'kind' else m.kind end,
    notes = case when f ? 'notes' then nullif(f ->> 'notes', '') else m.notes end,
    minutes_approved = case when f ? 'minutes_approved' then coalesce((f ->> 'minutes_approved')::boolean, false) else m.minutes_approved end
  where m.id = p_id and m.org_type = 'club' and m.org_id = p_club;
  if found then return; end if;
  insert into public.board_meeting (id, org_type, org_id, title, meeting_date, start_time, location, kind, notes, minutes_approved)
  values (p_id, 'club', p_club, f ->> 'title', nullif(f ->> 'meeting_date', '')::date, nullif(f ->> 'start_time', '')::time, nullif(f ->> 'location', ''),
          coalesce(f ->> 'kind', 'board'), nullif(f ->> 'notes', ''), coalesce((f ->> 'minutes_approved')::boolean, false));
end;
$$;
create function public.link_v1_board_meeting_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.board_meeting where id = p_id for update $$;
create function public.link_v1_board_meeting_delete(p_id uuid, p_club uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.link_check_children('board_agenda_item', 'meeting_id', p_id);
  perform public.link_check_children('board_attendance', 'meeting_id', p_id);
  delete from public.board_meeting where id = p_id and org_type = 'club' and org_id = p_club;
end;
$$;

-- --- Part: board_agenda_item ----------------------------------------------------------------------------------
create function public.link_v1_board_agenda_item_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('meeting', a.meeting_id, 'sort', a.sort, 'title', a.title, 'presenter', a.presenter, 'decision', a.decision)
  from public.board_agenda_item a join public.board_meeting m on m.id = a.meeting_id where a.id = p_id and m.org_type = 'club' and m.org_id = p_club
$$;
create function public.link_v1_board_agenda_item_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if f ? 'meeting' then perform public.link_check_parent('board_meeting', (f ->> 'meeting')::uuid, p_club); end if;
  update public.board_agenda_item a set
    meeting_id = case when f ? 'meeting' then (f ->> 'meeting')::uuid else a.meeting_id end,
    sort = case when f ? 'sort' then coalesce((f ->> 'sort')::integer, 0) else a.sort end,
    title = case when f ? 'title' then f ->> 'title' else a.title end,
    presenter = case when f ? 'presenter' then nullif(f ->> 'presenter', '') else a.presenter end,
    decision = case when f ? 'decision' then nullif(f ->> 'decision', '') else a.decision end
  where a.id = p_id and exists (select 1 from public.board_meeting m where m.id = a.meeting_id and m.org_type = 'club' and m.org_id = p_club);
  if found then return; end if;
  insert into public.board_agenda_item (id, meeting_id, sort, title, presenter, decision)
  values (p_id, (f ->> 'meeting')::uuid, coalesce((f ->> 'sort')::integer, 0), f ->> 'title', nullif(f ->> 'presenter', ''), nullif(f ->> 'decision', ''));
end;
$$;
create function public.link_v1_board_agenda_item_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.board_agenda_item where id = p_id for update $$;
create function public.link_v1_board_agenda_item_delete(p_id uuid, p_club uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.board_agenda_item a using public.board_meeting m where a.id = p_id and m.id = a.meeting_id and m.org_type = 'club' and m.org_id = p_club
$$;

-- --- Part: board_attendance -------------------------------------------------------------------------------------
create function public.link_v1_board_attendance_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('meeting', a.meeting_id, 'person', a.user_id, 'status', a.status)
  from public.board_attendance a join public.board_meeting m on m.id = a.meeting_id where a.id = p_id and m.org_type = 'club' and m.org_id = p_club
$$;
create function public.link_v1_board_attendance_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.board_attendance a set status = case when f ? 'status' then f ->> 'status' else a.status end
  where a.id = p_id and exists (select 1 from public.board_meeting m where m.id = a.meeting_id and m.org_type = 'club' and m.org_id = p_club);
  if found then return; end if;
  perform public.link_check_parent('board_meeting', (f ->> 'meeting')::uuid, p_club);
  if p_id <> public.link_key_id(f ->> 'meeting', f ->> 'person')
     or not exists (select 1 from public.org_board_people('club', p_club) b where b.user_id = (f ->> 'person')::uuid) then
    raise exception 'not on this board' using errcode = '22023';
  end if;
  insert into public.board_attendance (meeting_id, user_id, status) values ((f ->> 'meeting')::uuid, (f ->> 'person')::uuid, f ->> 'status');
end;
$$;
create function public.link_v1_board_attendance_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.board_attendance where id = p_id for update $$;
create function public.link_v1_board_attendance_delete(p_id uuid, p_club uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.board_attendance a using public.board_meeting m where a.id = p_id and m.id = a.meeting_id and m.org_type = 'club' and m.org_id = p_club
$$;
create unique index board_attendance_id_idx on public.board_attendance (id);

-- --- Part: board_action ----------------------------------------------------------------------------------------
create function public.link_v1_board_action_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('title', a.title, 'person', a.owner_user_id, 'owner', a.owner, 'due_date', a.due_date, 'status', a.status, 'meeting', a.meeting_id, 'note', a.note)
  from public.board_action a where a.id = p_id and a.org_type = 'club' and a.org_id = p_club
$$;
create function public.link_v1_board_action_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_meeting uuid := (f ->> 'meeting')::uuid;
begin
  if v_meeting is not null then
    -- A meeting that was deleted here: the action stays, without it.
    if exists (select 1 from public.link_state where part = 'board_meeting' and record_id = v_meeting and club_id = p_club and deleted) then
      v_meeting := null;
    else
      perform public.link_check_parent('board_meeting', v_meeting, p_club);
    end if;
  end if;
  -- "person" (a board member) gives "owner" its name; another name in "owner" replaces the person.
  update public.board_action a set
    title = case when f ? 'title' then f ->> 'title' else a.title end,
    owner_user_id = case when f ? 'person' then (f ->> 'person')::uuid when f ? 'owner' and f ->> 'owner' is distinct from a.owner then null else a.owner_user_id end,
    owner = case when f ? 'owner' then nullif(f ->> 'owner', '') when f ? 'person' and f ->> 'person' is null then null else a.owner end,
    due_date = case when f ? 'due_date' then nullif(f ->> 'due_date', '')::date else a.due_date end,
    status = case when f ? 'status' then f ->> 'status' else a.status end,
    meeting_id = case when f ? 'meeting' then v_meeting else a.meeting_id end,
    note = case when f ? 'note' then nullif(f ->> 'note', '') else a.note end
  where a.id = p_id and a.org_type = 'club' and a.org_id = p_club;
  if found then return; end if;
  insert into public.board_action (id, org_type, org_id, title, owner_user_id, owner, due_date, status, meeting_id, note)
  values (p_id, 'club', p_club, f ->> 'title', (f ->> 'person')::uuid, nullif(f ->> 'owner', ''), nullif(f ->> 'due_date', '')::date,
          coalesce(f ->> 'status', 'open'), v_meeting, nullif(f ->> 'note', ''));
end;
$$;
create function public.link_v1_board_action_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.board_action where id = p_id for update $$;
create function public.link_v1_board_action_delete(p_id uuid, p_club uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.board_action where id = p_id and org_type = 'club' and org_id = p_club
$$;

-- --- Part: board_calendar_item -----------------------------------------------------------------------------------
create function public.link_v1_board_calendar_item_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('title', c.title, 'month', c.month::text, 'owner', c.owner)
  from public.board_calendar_item c where c.id = p_id and c.org_type = 'club' and c.org_id = p_club
$$;
create function public.link_v1_board_calendar_item_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.board_calendar_item c set
    title = case when f ? 'title' then f ->> 'title' else c.title end,
    month = case when f ? 'month' then (f ->> 'month')::smallint else c.month end,
    owner = case when f ? 'owner' then nullif(f ->> 'owner', '') else c.owner end
  where c.id = p_id and c.org_type = 'club' and c.org_id = p_club;
  if found then return; end if;
  insert into public.board_calendar_item (id, org_type, org_id, title, month, owner, sort)
  values (p_id, 'club', p_club, f ->> 'title', (f ->> 'month')::smallint, nullif(f ->> 'owner', ''), 50);
end;
$$;
create function public.link_v1_board_calendar_item_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.board_calendar_item where id = p_id for update $$;
create function public.link_v1_board_calendar_item_delete(p_id uuid, p_club uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.board_calendar_item where id = p_id and org_type = 'club' and org_id = p_club
$$;

-- --- The interface --------------------------------------------------------------------------------------------------
-- In the order to read and send them: a parent before what belongs to it.
create function public.link_v1_parts() returns jsonb
language sql immutable set search_path = public as $$
  select '[
    {"part": "material", "label": "Materiaal"},
    {"part": "sponsor", "label": "Sponsors"},
    {"part": "sponsor_deal", "label": "Sponsorafspraken", "parent": "sponsor"},
    {"part": "board_meeting", "label": "Vergaderingen"},
    {"part": "board_agenda_item", "label": "Agendapunten", "parent": "board_meeting"},
    {"part": "board_attendance", "label": "Aanwezigheden", "parent": "board_meeting", "key": ["meeting", "person"]},
    {"part": "board_action", "label": "Acties"},
    {"part": "board_calendar_item", "label": "Jaarkalender"}
  ]'::jsonb
$$;

create or replace function public.link_v1_fields(p_part text) returns jsonb
language sql immutable set search_path = public as $$
  select case p_part
    when 'material' then '[
      {"name": "name", "type": "text", "label": "Naam", "required": true, "max": 150},
      {"name": "category", "type": "text", "label": "Soort", "max": 60},
      {"name": "quantity", "type": "int", "label": "Aantal", "required": true, "min": 0, "max": 100000, "default": 1},
      {"name": "location", "type": "text", "label": "Plaats", "max": 150},
      {"name": "bought_on", "type": "date", "label": "Gekocht op"},
      {"name": "value_cents", "type": "money", "label": "Waarde per stuk", "min": 0, "max": 100000000},
      {"name": "condition", "type": "choice", "label": "Staat", "required": true, "default": "good",
       "options": [["new", "Nieuw"], ["good", "Goed"], ["worn", "Versleten"], ["broken", "Stuk"]]},
      {"name": "note", "type": "text", "label": "Opmerking", "max": 500, "long": true}]'
    when 'sponsor' then '[
      {"name": "name", "type": "text", "label": "Naam", "required": true, "max": 150},
      {"name": "contact", "type": "text", "label": "Contactpersoon", "max": 150},
      {"name": "email", "type": "text", "label": "E-mail", "max": 200, "format": "email"},
      {"name": "phone", "type": "text", "label": "Telefoon", "max": 40},
      {"name": "website", "type": "text", "label": "Website", "max": 500, "format": "url"},
      {"name": "active", "type": "bool", "label": "Actief", "required": true, "default": true},
      {"name": "note", "type": "text", "label": "Opmerking", "max": 1000, "long": true}]'
    when 'sponsor_deal' then '[
      {"name": "sponsor", "type": "ref", "label": "Sponsor", "part": "sponsor", "required": true},
      {"name": "season", "type": "text", "label": "Seizoen", "required": true, "max": 20},
      {"name": "amount_cents", "type": "money", "label": "Bedrag", "min": 0, "max": 100000000},
      {"name": "in_kind", "type": "text", "label": "In natura", "max": 300},
      {"name": "return_service", "type": "text", "label": "Tegenprestatie", "max": 500, "long": true},
      {"name": "status", "type": "choice", "label": "Status", "required": true, "default": "proposed",
       "options": [["proposed", "Voorgesteld"], ["agreed", "Akkoord"], ["requested", "Betaling gevraagd"], ["paid", "Betaald"], ["cancelled", "Geannuleerd"]]},
      {"name": "contract_url", "type": "text", "label": "Link naar het contract", "max": 500, "format": "url"}]'
    when 'board_meeting' then '[
      {"name": "title", "type": "text", "label": "Titel", "required": true, "max": 160, "default": "Bestuursvergadering"},
      {"name": "meeting_date", "type": "date", "label": "Datum", "required": true},
      {"name": "start_time", "type": "time", "label": "Uur"},
      {"name": "location", "type": "text", "label": "Plaats", "max": 200},
      {"name": "kind", "type": "choice", "label": "Soort", "required": true, "default": "board",
       "options": [["board", "Bestuursvergadering"], ["general_assembly", "Algemene vergadering"], ["other", "Andere"]]},
      {"name": "notes", "type": "text", "label": "Algemeen verslag", "max": 20000, "long": true},
      {"name": "minutes_approved", "type": "bool", "label": "Verslag goedgekeurd", "required": true, "default": false}]'
    when 'board_agenda_item' then '[
      {"name": "meeting", "type": "ref", "label": "Vergadering", "part": "board_meeting", "required": true},
      {"name": "sort", "type": "int", "label": "Volgorde", "required": true, "min": 0, "max": 100000, "default": 1},
      {"name": "title", "type": "text", "label": "Agendapunt", "required": true, "max": 300},
      {"name": "presenter", "type": "text", "label": "Wie brengt het", "max": 120},
      {"name": "decision", "type": "text", "label": "Beslissing", "max": 5000, "long": true}]'
    when 'board_attendance' then '[
      {"name": "meeting", "type": "ref", "label": "Vergadering", "part": "board_meeting", "required": true},
      {"name": "person", "type": "choice", "label": "Naam", "required": true, "people": true, "options": []},
      {"name": "status", "type": "choice", "label": "Aanwezigheid", "required": true, "default": "present",
       "options": [["present", "Aanwezig"], ["excused", "Verontschuldigd"], ["absent", "Afwezig"]]}]'
    when 'board_action' then '[
      {"name": "title", "type": "text", "label": "Actie", "required": true, "max": 300},
      {"name": "person", "type": "choice", "label": "Bestuurslid", "people": true, "options": []},
      {"name": "owner", "type": "text", "label": "Wie", "max": 120},
      {"name": "due_date", "type": "date", "label": "Tegen"},
      {"name": "status", "type": "choice", "label": "Status", "required": true, "default": "open", "options": [["open", "Open"], ["busy", "Bezig"], ["done", "Klaar"]]},
      {"name": "meeting", "type": "ref", "label": "Vergadering", "part": "board_meeting"},
      {"name": "note", "type": "text", "label": "Opmerking", "max": 1000, "long": true}]'
    when 'board_calendar_item' then '[
      {"name": "title", "type": "text", "label": "Taak", "required": true, "max": 300},
      {"name": "month", "type": "choice", "label": "Maand", "required": true, "options": [["1", "Januari"], ["2", "Februari"], ["3", "Maart"], ["4", "April"],
       ["5", "Mei"], ["6", "Juni"], ["7", "Juli"], ["8", "Augustus"], ["9", "September"], ["10", "Oktober"], ["11", "November"], ["12", "December"]]},
      {"name": "owner", "type": "text", "label": "Wie", "max": 120}]'
  end::jsonb
$$;

-- The same, with the names of the board members of this club filled in. Someone who left the board
-- stays readable where he or she is still mentioned.
create function public.link_v1_fields_of(p_part text, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with people as (
    select b.user_id, b.name, 0 as gone from public.org_board_people('club', p_club) b
    union all
    select p.id, coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)) || ' (niet meer in het bestuur)', 1
    from public.profile p
    where p.id in (select a.owner_user_id from public.board_action a where a.org_type = 'club' and a.org_id = p_club
                   union select t.user_id from public.board_attendance t join public.board_meeting m on m.id = t.meeting_id where m.org_type = 'club' and m.org_id = p_club)
      and p.id not in (select b.user_id from public.org_board_people('club', p_club) b)
  )
  select jsonb_agg(case when f ? 'people'
    then f || jsonb_build_object('options', coalesce((select jsonb_agg(jsonb_build_array(user_id, name) order by gone, name) from people), '[]')) else f end order by n)
  from jsonb_array_elements(public.link_v1_fields(p_part)) with ordinality x (f, n)
$$;

create or replace function public.link_v1_describe(p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_club uuid := public.link_club(p_key);
begin
  return jsonb_build_object(
    'interface', 1,
    'club', (select jsonb_build_object('id', id, 'name', name) from public.club where id = v_club),
    'parts', (select jsonb_agg(p || jsonb_build_object('fields', public.link_v1_fields_of(p ->> 'part', v_club),
                                 'count', (select count(*) from public.link_state s where s.part = p ->> 'part' and s.club_id = v_club and not s.deleted)) order by n)
              from jsonb_array_elements(public.link_v1_parts()) with ordinality x (p, n)));
end;
$$;

create or replace function public.link_v1_push(p_key text, p_part text, p_id uuid, p_base bigint, p_fields jsonb, p_deleted boolean default false) returns jsonb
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
  else
    begin
      if p_deleted then
        execute format('select public.%I($1, $2)', 'link_v1_' || p_part || '_delete') using p_id, v_club;
      else
        execute format('select public.%I($1, $2, $3)', 'link_v1_' || p_part || '_in') using p_id, v_club, coalesce(p_fields, '{}');
      end if;
    exception
      when unique_violation then return jsonb_build_object('status', 'rejected', 'reason', 'not_yours');
      when foreign_key_violation then return jsonb_build_object('status', 'rejected', 'reason', 'no_parent');
      when restrict_violation then return jsonb_build_object('status', 'rejected', 'reason', 'has_children');
      when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow
           or invalid_parameter_value then
        get stacked diagnostics v_reason = message_text;
        return jsonb_build_object('status', 'rejected', 'reason', 'invalid', 'detail', left(v_reason, 200));
    end;
  end if;
  select * into s from public.link_state where part = p_part and record_id = p_id;
  return jsonb_build_object('status', v_status, 'version', s.seq, 'changed_at', s.changed_at, 'deleted', coalesce(s.deleted, false),
                            'data', public.link_v1_data(p_part, p_id, v_club));
end;
$$;

-- Only the functions with a key are for outside (granted in the first migration).
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
             and (p.proname ~ '^link_v1_.+_(out|in|lock|delete)$' or p.proname in ('link_v1_parts', 'link_v1_fields', 'link_v1_fields_of', 'link_key_id', 'link_row_changed', 'link_check_parent', 'link_check_children')) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
