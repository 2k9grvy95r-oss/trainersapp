-- The link with the club's Nextcloud, part 3: activities and events (time blocks, tasks, how many
-- helpers, who helps, script). See 20261229130000_club_link.sql and 20261229150000_club_link_board.sql.
--
-- What a part offers now stands in the table link_part, so a next part only adds rows.
-- New in the interface (only added, so v1 stays v1):
--   parts:   "readonly" (Nextcloud only shows it, and forgets a deleted record at once) and
--            "nodelete" (deleting is done in this app).
--   fields:  "readonly" (a value for this field is ignored), "after" and "differs" (compared with another field).
-- Meal orders (names, payments), calls to helpers and signing up stay in this app.

create table public.link_part (
  part text primary key,
  sort integer not null unique,
  about jsonb not null,  -- label, parent, key, readonly, nodelete
  fields jsonb not null
);
alter table public.link_part enable row level security;
revoke all on public.link_part from anon, authenticated;
insert into public.link_part (part, sort, about, fields)
select p ->> 'part', n * 10, p - 'part', public.link_v1_fields(p ->> 'part') from jsonb_array_elements(public.link_v1_parts()) with ordinality x (p, n);

insert into public.link_part (part, sort, about, fields) values
  ('club_activity', 90, '{"label": "Activiteiten"}', '[
    {"name": "title", "type": "text", "label": "Titel", "required": true, "max": 150},
    {"name": "starts_on", "type": "date", "label": "Eerste datum", "required": true},
    {"name": "every_weeks", "type": "int", "label": "Om de hoeveel weken (leeg = eenmalig)", "min": 1, "max": 8},
    {"name": "ends_on", "type": "date", "label": "Laatste datum", "after": "starts_on"},
    {"name": "start_time", "type": "time", "label": "Van"},
    {"name": "end_time", "type": "time", "label": "Tot"},
    {"name": "location", "type": "text", "label": "Plaats", "max": 200},
    {"name": "public", "type": "bool", "label": "Tonen op de openbare clubpagina", "required": true, "default": false},
    {"name": "details", "type": "text", "label": "Uitleg", "max": 2000, "long": true}]'),
  ('volunteer_event', 100, '{"label": "Evenementen", "nodelete": true}', '[
    {"name": "title", "type": "text", "label": "Titel", "required": true, "max": 200},
    {"name": "starts_on", "type": "date", "label": "Van", "required": true},
    {"name": "ends_on", "type": "date", "label": "Tot en met", "after": "starts_on"},
    {"name": "details", "type": "text", "label": "Uitleg", "max": 5000, "long": true},
    {"name": "registration_open", "type": "bool", "label": "Helpers kunnen zich inschrijven", "required": true, "default": false},
    {"name": "allow_when_full", "type": "bool", "label": "Ook inschrijven als het volzet is", "required": true, "default": false},
    {"name": "template", "type": "bool", "label": "Sjabloon", "required": true, "default": false},
    {"name": "manager", "type": "text", "label": "Verantwoordelijke", "readonly": true},
    {"name": "eval_strengths", "type": "text", "label": "Evaluatie: wat ging goed", "max": 5000, "long": true},
    {"name": "eval_improvements", "type": "text", "label": "Evaluatie: wat kan beter", "max": 5000, "long": true},
    {"name": "prev_strengths", "type": "text", "label": "Vorige keer: wat ging goed", "long": true, "readonly": true},
    {"name": "prev_improvements", "type": "text", "label": "Vorige keer: wat kan beter", "long": true, "readonly": true}]'),
  ('volunteer_slot', 110, '{"label": "Tijdsblokken", "parent": "volunteer_event"}', '[
    {"name": "event", "type": "ref", "label": "Evenement", "part": "volunteer_event", "required": true},
    {"name": "day", "type": "date", "label": "Dag", "required": true},
    {"name": "starts_at", "type": "time", "label": "Van", "required": true},
    {"name": "ends_at", "type": "time", "label": "Tot", "required": true, "differs": "starts_at"}]'),
  ('volunteer_task', 120, '{"label": "Taken", "parent": "volunteer_event"}', '[
    {"name": "event", "type": "ref", "label": "Evenement", "part": "volunteer_event", "required": true},
    {"name": "name", "type": "text", "label": "Taak", "required": true, "max": 200},
    {"name": "sort", "type": "int", "label": "Volgorde", "required": true, "min": 0, "max": 100000, "default": 1}]'),
  ('volunteer_need', 130, '{"label": "Aantal helpers", "parent": "volunteer_event", "key": ["slot", "task"]}', '[
    {"name": "event", "type": "ref", "label": "Evenement", "part": "volunteer_event", "required": true},
    {"name": "slot", "type": "ref", "label": "Tijdsblok", "part": "volunteer_slot", "required": true},
    {"name": "task", "type": "ref", "label": "Taak", "part": "volunteer_task", "required": true},
    {"name": "needed", "type": "int", "label": "Aantal nodig", "required": true, "min": 1, "max": 99, "default": 1}]'),
  ('volunteer_signup', 140, '{"label": "Ingeschreven helpers", "parent": "volunteer_event", "readonly": true}', '[
    {"name": "event", "type": "ref", "label": "Evenement", "part": "volunteer_event", "required": true},
    {"name": "slot", "type": "ref", "label": "Tijdsblok", "part": "volunteer_slot", "required": true},
    {"name": "task", "type": "ref", "label": "Taak", "part": "volunteer_task", "required": true},
    {"name": "name", "type": "text", "label": "Naam"},
    {"name": "guest", "type": "bool", "label": "Gast"}]'),
  ('volunteer_todo', 150, '{"label": "Draaiboek", "parent": "volunteer_event"}', '[
    {"name": "event", "type": "ref", "label": "Evenement", "part": "volunteer_event", "required": true},
    {"name": "title", "type": "text", "label": "Wat", "required": true, "max": 300},
    {"name": "days_before", "type": "int", "label": "Dagen vooraf (min = erna)", "required": true, "min": -3650, "max": 3650, "default": 28},
    {"name": "owner", "type": "text", "label": "Wie", "max": 120},
    {"name": "status", "type": "choice", "label": "Status", "required": true, "default": "open", "options": [["open", "Open"], ["busy", "Bezig"], ["done", "Klaar"]]},
    {"name": "note", "type": "text", "label": "Opmerking", "max": 2000, "long": true}]');

-- --- Read from the table ------------------------------------------------------------------------------
create or replace function public.link_v1_parts() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_agg(about || jsonb_build_object('part', part) order by sort) from public.link_part
$$;
create or replace function public.link_v1_fields(p_part text) returns jsonb
language sql stable security definer set search_path = public as $$
  select fields from public.link_part where part = p_part
$$;
create or replace function public.link_check_part(p_part text) returns void
language plpgsql stable set search_path = public as $$
begin
  if public.link_v1_fields(p_part) is null then raise exception 'unknown part' using errcode = 'P0002'; end if;
end;
$$;

-- --- Ids and changes ------------------------------------------------------------------------------------
alter table public.volunteer_need add column id uuid generated always as (md5(slot_id::text || '|' || task_id::text)::uuid) stored;
create unique index volunteer_need_id_idx on public.volunteer_need (id);

-- As before; the club may now also stand in club_id.
create or replace function public.link_row_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_new jsonb;
  v_club uuid;
begin
  if tg_op = 'DELETE' then
    select club_id into v_club from public.link_state where part = tg_argv[0] and record_id = old.id;
    if found then perform public.link_touch(tg_argv[0], old.id, v_club, true); end if;
    return null;
  end if;
  v_new := to_jsonb(new) - string_to_array(tg_argv[1], ',');
  if tg_op = 'UPDATE' and v_new is not distinct from to_jsonb(old) - string_to_array(tg_argv[1], ',') then return null; end if;
  if tg_nargs > 2 then
    select club_id into v_club from public.link_state where part = tg_argv[2] and record_id = (v_new ->> tg_argv[3])::uuid;
  elsif v_new ? 'club_id' then
    v_club := (v_new ->> 'club_id')::uuid;
  elsif v_new ->> 'org_type' = 'club' then
    v_club := (v_new ->> 'org_id')::uuid;
  end if;
  if v_club is not null then perform public.link_touch(tg_argv[0], new.id, v_club, false); end if;
  return null;
end;
$$;
create trigger club_activity_link after insert or update or delete on public.club_activity
  for each row execute function public.link_row_changed('club_activity', 'tag_ids,skip_dates');
create trigger volunteer_event_link after insert or update or delete on public.volunteer_event
  for each row execute function public.link_row_changed('volunteer_event', 'orders_open,order_info,order_token');
create trigger volunteer_slot_link after insert or update or delete on public.volunteer_slot
  for each row execute function public.link_row_changed('volunteer_slot', '', 'volunteer_event', 'event_id');
create trigger volunteer_task_link after insert or update or delete on public.volunteer_task
  for each row execute function public.link_row_changed('volunteer_task', '', 'volunteer_event', 'event_id');
create trigger volunteer_need_link after insert or update or delete on public.volunteer_need
  for each row execute function public.link_row_changed('volunteer_need', '', 'volunteer_event', 'event_id');
create trigger volunteer_signup_link after insert or update or delete on public.volunteer_signup
  for each row execute function public.link_row_changed('volunteer_signup', 'assigned_by', 'volunteer_event', 'event_id');
create trigger volunteer_todo_link after insert or update or delete on public.volunteer_todo
  for each row execute function public.link_row_changed('volunteer_todo', 'sort', 'volunteer_event', 'event_id');

-- A name that changes (also when someone is made anonymous) changes on the roster too.
create function public.link_name_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'volunteer_guest' then
    perform public.link_touch('volunteer_signup', s.id, l.club_id, false)
    from public.volunteer_signup s join public.link_state l on l.part = 'volunteer_signup' and l.record_id = s.id where s.guest_id = new.id;
  else
    perform public.link_touch('volunteer_signup', s.id, l.club_id, false)
    from public.volunteer_signup s join public.link_state l on l.part = 'volunteer_signup' and l.record_id = s.id where s.user_id = new.id;
    perform public.link_touch('volunteer_event', e.id, e.club_id, false) from public.volunteer_event e where e.manager_id = new.id;
  end if;
  return null;
end;
$$;
create trigger volunteer_guest_link_name after update of name on public.volunteer_guest
  for each row when (old.name is distinct from new.name) execute function public.link_name_changed();
create trigger profile_link_name after update of full_name, email on public.profile
  for each row when (old.full_name is distinct from new.full_name or old.email is distinct from new.email) execute function public.link_name_changed();
create index volunteer_event_manager_idx on public.volunteer_event (manager_id);

select public.link_touch('club_activity', id, club_id, false) from public.club_activity;
select public.link_touch('volunteer_event', id, club_id, false) from public.volunteer_event;
select public.link_touch('volunteer_slot', x.id, e.club_id, false) from public.volunteer_slot x join public.volunteer_event e on e.id = x.event_id;
select public.link_touch('volunteer_task', x.id, e.club_id, false) from public.volunteer_task x join public.volunteer_event e on e.id = x.event_id;
select public.link_touch('volunteer_need', x.id, e.club_id, false) from public.volunteer_need x join public.volunteer_event e on e.id = x.event_id;
select public.link_touch('volunteer_signup', x.id, e.club_id, false) from public.volunteer_signup x join public.volunteer_event e on e.id = x.event_id;
select public.link_touch('volunteer_todo', x.id, e.club_id, false) from public.volunteer_todo x join public.volunteer_event e on e.id = x.event_id;

-- --- Part: club_activity -------------------------------------------------------------------------------------
create function public.link_v1_club_activity_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('title', a.title, 'starts_on', a.starts_on, 'every_weeks', a.every_weeks, 'ends_on', a.ends_on, 'start_time', to_char(a.start_time, 'HH24:MI'),
                            'end_time', to_char(a.end_time, 'HH24:MI'), 'location', a.location, 'public', a.public, 'details', a.details)
  from public.club_activity a where a.id = p_id and a.club_id = p_club
$$;
create function public.link_v1_club_activity_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.club_activity a set
    title = case when f ? 'title' then f ->> 'title' else a.title end,
    starts_on = case when f ? 'starts_on' then (f ->> 'starts_on')::date else a.starts_on end,
    every_weeks = case when f ? 'every_weeks' then (f ->> 'every_weeks')::smallint else a.every_weeks end,
    ends_on = case when f ? 'ends_on' then (f ->> 'ends_on')::date else a.ends_on end,
    start_time = case when f ? 'start_time' then (f ->> 'start_time')::time else a.start_time end,
    end_time = case when f ? 'end_time' then (f ->> 'end_time')::time else a.end_time end,
    location = case when f ? 'location' then nullif(f ->> 'location', '') else a.location end,
    public = case when f ? 'public' then coalesce((f ->> 'public')::boolean, false) else a.public end,
    details = case when f ? 'details' then nullif(f ->> 'details', '') else a.details end
  where a.id = p_id and a.club_id = p_club;
  if found then return; end if;
  insert into public.club_activity (id, club_id, title, starts_on, every_weeks, ends_on, start_time, end_time, location, public, details)
  values (p_id, p_club, f ->> 'title', (f ->> 'starts_on')::date, (f ->> 'every_weeks')::smallint, (f ->> 'ends_on')::date, (f ->> 'start_time')::time, (f ->> 'end_time')::time,
          nullif(f ->> 'location', ''), coalesce((f ->> 'public')::boolean, false), nullif(f ->> 'details', ''));
end;
$$;
create function public.link_v1_club_activity_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.club_activity where id = p_id for update $$;
create function public.link_v1_club_activity_delete(p_id uuid, p_club uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.club_activity where id = p_id and club_id = p_club
$$;

-- --- Part: volunteer_event -----------------------------------------------------------------------------------
create function public.link_v1_volunteer_event_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('title', e.title, 'starts_on', e.starts_on, 'ends_on', e.ends_on, 'details', e.details, 'registration_open', e.registration_open,
                            'allow_when_full', e.allow_when_full, 'template', e.is_template, 'manager', coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)),
                            'eval_strengths', e.eval_strengths, 'eval_improvements', e.eval_improvements, 'prev_strengths', e.prev_strengths, 'prev_improvements', e.prev_improvements)
  from public.volunteer_event e left join public.profile p on p.id = e.manager_id where e.id = p_id and e.club_id = p_club
$$;
create function public.link_v1_volunteer_event_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.volunteer_event e set
    title = case when f ? 'title' then f ->> 'title' else e.title end,
    starts_on = case when f ? 'starts_on' then (f ->> 'starts_on')::date else e.starts_on end,
    ends_on = case when f ? 'ends_on' then coalesce((f ->> 'ends_on')::date, (f ->> 'starts_on')::date, e.starts_on) else e.ends_on end,
    details = case when f ? 'details' then nullif(f ->> 'details', '') else e.details end,
    registration_open = case when f ? 'registration_open' then coalesce((f ->> 'registration_open')::boolean, false) else e.registration_open end,
    allow_when_full = case when f ? 'allow_when_full' then coalesce((f ->> 'allow_when_full')::boolean, false) else e.allow_when_full end,
    is_template = case when f ? 'template' then coalesce((f ->> 'template')::boolean, false) else e.is_template end,
    eval_strengths = case when f ? 'eval_strengths' then nullif(f ->> 'eval_strengths', '') else e.eval_strengths end,
    eval_improvements = case when f ? 'eval_improvements' then nullif(f ->> 'eval_improvements', '') else e.eval_improvements end
  where e.id = p_id and e.club_id = p_club;
  if found then return; end if;
  insert into public.volunteer_event (id, club_id, title, starts_on, ends_on, details, registration_open, allow_when_full, is_template, eval_strengths, eval_improvements)
  values (p_id, p_club, f ->> 'title', (f ->> 'starts_on')::date, coalesce((f ->> 'ends_on')::date, (f ->> 'starts_on')::date), nullif(f ->> 'details', ''),
          coalesce((f ->> 'registration_open')::boolean, false), coalesce((f ->> 'allow_when_full')::boolean, false), coalesce((f ->> 'template')::boolean, false),
          nullif(f ->> 'eval_strengths', ''), nullif(f ->> 'eval_improvements', ''));
end;
$$;
create function public.link_v1_volunteer_event_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.volunteer_event where id = p_id for update $$;
-- An event takes orders, helpers and bookings along: only here.
create function public.link_v1_volunteer_event_delete(p_id uuid, p_club uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  raise exception 'delete an event in the app' using errcode = '22023';
end;
$$;

-- --- Part: volunteer_slot --------------------------------------------------------------------------------------
create function public.link_v1_volunteer_slot_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('event', s.event_id, 'day', s.day, 'starts_at', to_char(s.starts_at, 'HH24:MI'), 'ends_at', to_char(s.ends_at, 'HH24:MI'))
  from public.volunteer_slot s join public.volunteer_event e on e.id = s.event_id where s.id = p_id and e.club_id = p_club
$$;
-- The event of a slot, a task or a point of the script never changes.
create function public.link_v1_volunteer_slot_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.volunteer_slot s set
    day = case when f ? 'day' then (f ->> 'day')::date else s.day end,
    starts_at = case when f ? 'starts_at' then (f ->> 'starts_at')::time else s.starts_at end,
    ends_at = case when f ? 'ends_at' then (f ->> 'ends_at')::time else s.ends_at end
  where s.id = p_id and exists (select 1 from public.volunteer_event e where e.id = s.event_id and e.club_id = p_club);
  if found then return; end if;
  perform public.link_check_parent('volunteer_event', (f ->> 'event')::uuid, p_club);
  insert into public.volunteer_slot (id, event_id, day, starts_at, ends_at)
  values (p_id, (f ->> 'event')::uuid, (f ->> 'day')::date, (f ->> 'starts_at')::time, (f ->> 'ends_at')::time);
end;
$$;
create function public.link_v1_volunteer_slot_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.volunteer_slot where id = p_id for update $$;
create function public.link_v1_volunteer_slot_delete(p_id uuid, p_club uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.link_check_children('volunteer_need', 'slot_id', p_id);
  perform public.link_check_children('volunteer_signup', 'slot_id', p_id);
  delete from public.volunteer_slot s using public.volunteer_event e where s.id = p_id and e.id = s.event_id and e.club_id = p_club;
end;
$$;

-- --- Part: volunteer_task --------------------------------------------------------------------------------------
create function public.link_v1_volunteer_task_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('event', t.event_id, 'name', t.name, 'sort', t.sort)
  from public.volunteer_task t join public.volunteer_event e on e.id = t.event_id where t.id = p_id and e.club_id = p_club
$$;
create function public.link_v1_volunteer_task_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.volunteer_task t set
    name = case when f ? 'name' then f ->> 'name' else t.name end,
    sort = case when f ? 'sort' then coalesce((f ->> 'sort')::integer, 0) else t.sort end
  where t.id = p_id and exists (select 1 from public.volunteer_event e where e.id = t.event_id and e.club_id = p_club);
  if found then return; end if;
  perform public.link_check_parent('volunteer_event', (f ->> 'event')::uuid, p_club);
  insert into public.volunteer_task (id, event_id, name, sort) values (p_id, (f ->> 'event')::uuid, f ->> 'name', coalesce((f ->> 'sort')::integer, 0));
end;
$$;
create function public.link_v1_volunteer_task_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.volunteer_task where id = p_id for update $$;
create function public.link_v1_volunteer_task_delete(p_id uuid, p_club uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.link_check_children('volunteer_need', 'task_id', p_id);
  perform public.link_check_children('volunteer_signup', 'task_id', p_id);
  delete from public.volunteer_task t using public.volunteer_event e where t.id = p_id and e.id = t.event_id and e.club_id = p_club;
end;
$$;

-- --- Part: volunteer_need --------------------------------------------------------------------------------------
create function public.link_v1_volunteer_need_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('event', n.event_id, 'slot', n.slot_id, 'task', n.task_id, 'needed', n.needed)
  from public.volunteer_need n join public.volunteer_event e on e.id = n.event_id where n.id = p_id and e.club_id = p_club
$$;
create function public.link_v1_volunteer_need_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.volunteer_need n set needed = case when f ? 'needed' then (f ->> 'needed')::integer else n.needed end
  where n.id = p_id and exists (select 1 from public.volunteer_event e where e.id = n.event_id and e.club_id = p_club);
  if found then return; end if;
  perform public.link_check_parent('volunteer_event', (f ->> 'event')::uuid, p_club);
  perform public.link_check_parent('volunteer_slot', (f ->> 'slot')::uuid, p_club);
  perform public.link_check_parent('volunteer_task', (f ->> 'task')::uuid, p_club);
  if p_id <> public.link_key_id(f ->> 'slot', f ->> 'task')
     or not exists (select 1 from public.volunteer_slot s join public.volunteer_task t on t.event_id = s.event_id
                    where s.id = (f ->> 'slot')::uuid and t.id = (f ->> 'task')::uuid and s.event_id = (f ->> 'event')::uuid) then
    raise exception 'not the same event' using errcode = '22023';
  end if;
  insert into public.volunteer_need (event_id, slot_id, task_id, needed) values ((f ->> 'event')::uuid, (f ->> 'slot')::uuid, (f ->> 'task')::uuid, (f ->> 'needed')::integer);
end;
$$;
create function public.link_v1_volunteer_need_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.volunteer_need where id = p_id for update $$;
create function public.link_v1_volunteer_need_delete(p_id uuid, p_club uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.volunteer_need n using public.volunteer_event e where n.id = p_id and e.id = n.event_id and e.club_id = p_club
$$;

-- --- Part: volunteer_signup (only to look at: a name, no address or phone number) ------------------------------
create function public.link_v1_volunteer_signup_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('event', s.event_id, 'slot', s.slot_id, 'task', s.task_id, 'guest', s.guest_id is not null,
                            'name', coalesce(g.name, nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)))
  from public.volunteer_signup s join public.volunteer_event e on e.id = s.event_id
  left join public.volunteer_guest g on g.id = s.guest_id left join public.profile p on p.id = s.user_id
  where s.id = p_id and e.club_id = p_club
$$;
create function public.link_v1_volunteer_signup_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin raise exception 'read only' using errcode = '22023'; end;
$$;
create function public.link_v1_volunteer_signup_lock(p_id uuid) returns void language sql security definer set search_path = public as $$ select $$;
create function public.link_v1_volunteer_signup_delete(p_id uuid, p_club uuid) returns void
language plpgsql security definer set search_path = public as $$
begin raise exception 'read only' using errcode = '22023'; end;
$$;

-- --- Part: volunteer_todo --------------------------------------------------------------------------------------
create function public.link_v1_volunteer_todo_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('event', t.event_id, 'title', t.title, 'days_before', t.days_before, 'owner', t.owner, 'status', t.status, 'note', t.note)
  from public.volunteer_todo t join public.volunteer_event e on e.id = t.event_id where t.id = p_id and e.club_id = p_club
$$;
create function public.link_v1_volunteer_todo_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.volunteer_todo t set
    title = case when f ? 'title' then f ->> 'title' else t.title end,
    days_before = case when f ? 'days_before' then coalesce((f ->> 'days_before')::integer, 0) else t.days_before end,
    owner = case when f ? 'owner' then nullif(f ->> 'owner', '') else t.owner end,
    status = case when f ? 'status' then f ->> 'status' else t.status end,
    note = case when f ? 'note' then nullif(f ->> 'note', '') else t.note end
  where t.id = p_id and exists (select 1 from public.volunteer_event e where e.id = t.event_id and e.club_id = p_club);
  if found then return; end if;
  perform public.link_check_parent('volunteer_event', (f ->> 'event')::uuid, p_club);
  insert into public.volunteer_todo (id, event_id, title, days_before, owner, status, note, sort)
  values (p_id, (f ->> 'event')::uuid, f ->> 'title', coalesce((f ->> 'days_before')::integer, 0), nullif(f ->> 'owner', ''), coalesce(f ->> 'status', 'open'), nullif(f ->> 'note', ''), 100);
end;
$$;
create function public.link_v1_volunteer_todo_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.volunteer_todo where id = p_id for update $$;
create function public.link_v1_volunteer_todo_delete(p_id uuid, p_club uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.volunteer_todo t using public.volunteer_event e where t.id = p_id and e.id = t.event_id and e.club_id = p_club
$$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
             and (p.proname ~ '^link_v1_.+_(out|in|lock|delete)$' or p.proname = 'link_name_changed') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
