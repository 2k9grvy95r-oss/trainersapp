-- The link with the club's Nextcloud: the promise of link_v1_*, keys, versions and what changed.
-- When this fails after a change of the database: adapt the link_v1_<part>_out / _in functions, not
-- this test. The Nextcloud of a club counts on these names.
\set ON_ERROR_STOP on
begin;
create function pg_temp.expect(label text, actual text, expected text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FAILED: % (got %, expected %)', label, actual, expected; end if;
  raise notice 'ok: %', label;
end $$;
create function pg_temp.act_as(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), true);
  if p is null then execute 'set local role anon'; else execute 'set local role authenticated'; end if;
end $$;

insert into auth.users (id, email) values ('0e000000-0000-0000-0000-000000000001', 'link-admin@test'), ('0e000000-0000-0000-0000-000000000002', 'link-nobody@test');
insert into public.club (id, name, province_id) select x.id::uuid, x.name, (select id from public.province order by name limit 1)
from (values ('0e100000-0000-0000-0000-000000000001', 'Linkclub'), ('0e100000-0000-0000-0000-000000000002', 'Andere club')) x (id, name);
insert into public.club_function (club_id, user_id, function) values ('0e100000-0000-0000-0000-000000000001', '0e000000-0000-0000-0000-000000000001', 'chair');
insert into public.material (id, org_type, org_id, name) values
  ('0e200000-0000-0000-0000-000000000001', 'club', '0e100000-0000-0000-0000-000000000001', 'Tafel'),
  ('0e200000-0000-0000-0000-000000000002', 'club', '0e100000-0000-0000-0000-000000000002', 'Geheim');

-- Keys
select pg_temp.act_as('0e000000-0000-0000-0000-000000000002');
do $$ begin
  perform public.club_link_create('0e100000-0000-0000-0000-000000000001', 'x');
  raise exception 'FAILED: a stranger made a key';
exception when insufficient_privilege then raise notice 'ok: a stranger makes no key'; end $$;
reset role;
select pg_temp.act_as('0e000000-0000-0000-0000-000000000001');
select set_config('test.key', public.club_link_create('0e100000-0000-0000-0000-000000000001', 'Cloud'), true);
select pg_temp.expect('the admin sees the link', (select label from public.club_link), 'Cloud');
do $$ begin
  perform key_hash from public.club_link;
  raise exception 'FAILED: the hash is readable';
exception when insufficient_privilege then raise notice 'ok: not its hash'; end $$;
reset role;

-- The promise: these fields exist with this type, and what goes out has exactly the described fields.
select pg_temp.expect('fields of material (v1)',
  (select string_agg((f ->> 'name') || ':' || (f ->> 'type'), ' ' order by (f ->> 'name') collate "C") from jsonb_array_elements(public.link_v1_fields('material')) f
   where f ->> 'name' in ('name', 'category', 'quantity', 'location', 'bought_on', 'value_cents', 'condition', 'note')),
  'bought_on:date category:text condition:choice location:text name:text note:text quantity:int value_cents:money');
select pg_temp.expect('material gives what it describes',
  (select string_agg(k, ' ' order by k collate "C") from jsonb_object_keys(public.link_v1_data('material', '0e200000-0000-0000-0000-000000000001', '0e100000-0000-0000-0000-000000000001')) k),
  (select string_agg(f ->> 'name', ' ' order by (f ->> 'name') collate "C") from jsonb_array_elements(public.link_v1_fields('material')) f));

select pg_temp.act_as(null);
select set_config('test.d', public.link_v1_describe(current_setting('test.key'))::text, true);
select pg_temp.expect('describes the club', current_setting('test.d')::jsonb #>> '{club,name}', 'Linkclub');
select pg_temp.expect('counts only this club', current_setting('test.d')::jsonb #>> '{parts,0,count}', '1');
do $$ begin
  perform public.link_v1_describe('ttk_wrong');
  raise exception 'FAILED: a wrong key works';
exception when invalid_authorization_specification then raise notice 'ok: a wrong key does not work'; end $$;
do $$ begin
  perform public.link_v1_data('material', '0e200000-0000-0000-0000-000000000002', '0e100000-0000-0000-0000-000000000002');
  raise exception 'FAILED: data without a key';
exception when insufficient_privilege then raise notice 'ok: no data without a key'; end $$;

-- Every field makes the round trip.
create function pg_temp.push(p_id text, p_base bigint, p_fields jsonb, p_deleted boolean default false) returns jsonb language sql as $$
  select public.link_v1_push(current_setting('test.key'), 'material', p_id::uuid, p_base, p_fields, p_deleted) $$;
select set_config('test.r', pg_temp.push('0e200000-0000-0000-0000-000000000009', null,
  '{"name":"Robot","category":"Robots","quantity":2,"location":"Zaal","bought_on":"2026-09-01","value_cents":45000,"condition":"new","note":"Nieuw"}')::text, true);
select pg_temp.expect('a new record', current_setting('test.r')::jsonb ->> 'status', 'ok');
select pg_temp.expect('comes back the same', (current_setting('test.r')::jsonb -> 'data')::text,
  '{"name":"Robot","category":"Robots","quantity":2,"location":"Zaal","bought_on":"2026-09-01","value_cents":45000,"condition":"new","note":"Nieuw"}'::jsonb::text);
select set_config('test.v', current_setting('test.r')::jsonb ->> 'version', true);
select set_config('test.r', pg_temp.push('0e200000-0000-0000-0000-000000000009', current_setting('test.v')::bigint, '{"note":null,"quantity":3}')::text, true);
select pg_temp.expect('only the given fields change', current_setting('test.r')::jsonb #>> '{data,name}', 'Robot');
select pg_temp.expect('... and can be emptied', current_setting('test.r')::jsonb #>> '{data,note}', null);
select pg_temp.expect('an old version is stale', pg_temp.push('0e200000-0000-0000-0000-000000000009', current_setting('test.v')::bigint, '{"quantity":9}') ->> 'status', 'stale');
select pg_temp.expect('... and changes nothing', pg_temp.push('0e200000-0000-0000-0000-000000000009', 1, '{"quantity":9}') #>> '{data,quantity}', '3');
select set_config('test.v', current_setting('test.r')::jsonb ->> 'version', true);
select pg_temp.expect('a wrong value is refused', pg_temp.push('0e200000-0000-0000-0000-000000000009', current_setting('test.v')::bigint, '{"quantity":-1}') ->> 'reason', 'invalid');
select pg_temp.expect('an unknown field is refused', pg_temp.push('0e200000-0000-0000-0000-000000000009', current_setting('test.v')::bigint, '{"color":"x"}') ->> 'reason', 'unknown_field');
select pg_temp.expect('nothing of another club', pg_temp.push('0e200000-0000-0000-0000-000000000002', null, '{"name":"x"}') ->> 'reason', 'not_yours');
select set_config('test.r', pg_temp.push('0e200000-0000-0000-0000-000000000009', current_setting('test.v')::bigint, null, true)::text, true);
select pg_temp.expect('deleted', current_setting('test.r')::jsonb ->> 'deleted', 'true');
select pg_temp.expect('... and put back', pg_temp.push('0e200000-0000-0000-0000-000000000009', (current_setting('test.r')::jsonb ->> 'version')::bigint, '{"name":"Robot"}') ->> 'status', 'ok');
reset role;

-- Saving without a change is no change.
select set_config('test.v', (select seq::text from public.link_state where record_id = '0e200000-0000-0000-0000-000000000001'), true);
update public.material set updated_at = now() + interval '1 hour', name = 'Tafel' where id = '0e200000-0000-0000-0000-000000000001';
select pg_temp.expect('no change, same version', (select seq::text from public.link_state where record_id = '0e200000-0000-0000-0000-000000000001'), current_setting('test.v'));

-- ===== The board: every part makes the round trip ================================================
create function pg_temp.pushp(p_part text, p_id text, p_base bigint, p_fields jsonb, p_deleted boolean default false) returns jsonb language sql as $$
  select public.link_v1_push(current_setting('test.key'), p_part, p_id::uuid, p_base, p_fields, p_deleted) $$;
create function pg_temp.version(p_part text, p_id text) returns bigint language sql security definer as $$
  select seq from public.link_state where part = p_part and record_id = p_id::uuid $$;
reset role;
-- The names and kinds of the fields are the promise.
select pg_temp.expect('fields of ' || part, (select string_agg((f ->> 'name') || ':' || (f ->> 'type'), ' ' order by (f ->> 'name') collate "C") from jsonb_array_elements(public.link_v1_fields(part)) f), fields)
from (values
  ('sponsor', 'active:bool contact:text email:text name:text note:text phone:text website:text'),
  ('sponsor_deal', 'amount_cents:money contract_url:text in_kind:text return_service:text season:text sponsor:ref status:choice'),
  ('board_meeting', 'kind:choice location:text meeting_date:date minutes_approved:bool notes:text start_time:time title:text'),
  ('board_agenda_item', 'decision:text meeting:ref presenter:text sort:int title:text'),
  ('board_attendance', 'meeting:ref person:choice status:choice'),
  ('board_action', 'due_date:date meeting:ref note:text owner:text person:choice status:choice title:text'),
  ('board_calendar_item', 'month:choice owner:text title:text')) x (part, fields);

select pg_temp.act_as(null);
select pg_temp.expect('a deal waits for its sponsor', pg_temp.pushp('sponsor_deal', '0e300000-0000-0000-0000-000000000002', null,
  '{"sponsor":"0e300000-0000-0000-0000-000000000001","season":"2026-2027"}') ->> 'reason', 'no_parent');
do $$
declare
  r record; v jsonb; att text := md5('0e300000-0000-0000-0000-000000000003|0e000000-0000-0000-0000-000000000001')::uuid::text;
begin
  for r in select * from (values
    ('sponsor', '0e300000-0000-0000-0000-000000000001', '{"name":"Bakker","contact":"An","email":"an@test","phone":"011","website":"https://b.test","active":false,"note":"Trouw"}'::jsonb),
    ('sponsor_deal', '0e300000-0000-0000-0000-000000000002', '{"sponsor":"0e300000-0000-0000-0000-000000000001","season":"2026-2027","amount_cents":25000,"in_kind":"Ballen","return_service":"Logo","status":"agreed","contract_url":"https://c.test"}'),
    ('board_meeting', '0e300000-0000-0000-0000-000000000003', '{"title":"Bestuur","meeting_date":"2027-01-05","start_time":"20:00","location":"Zaal","kind":"other","notes":"Lang","minutes_approved":true}'),
    ('board_agenda_item', '0e300000-0000-0000-0000-000000000004', '{"meeting":"0e300000-0000-0000-0000-000000000003","sort":2,"title":"Kas","presenter":"An","decision":"Ja"}'),
    ('board_attendance', att, '{"meeting":"0e300000-0000-0000-0000-000000000003","person":"0e000000-0000-0000-0000-000000000001","status":"excused"}'),
    ('board_action', '0e300000-0000-0000-0000-000000000005', '{"title":"Bellen","person":"0e000000-0000-0000-0000-000000000001","owner":"link-admin","due_date":"2027-02-01","status":"busy","meeting":"0e300000-0000-0000-0000-000000000003","note":"Snel"}'),
    ('board_calendar_item', '0e300000-0000-0000-0000-000000000006', '{"title":"Verzekering","month":"9","owner":"An"}')) x (part, id, f)
  loop
    v := pg_temp.pushp(r.part, r.id, null, r.f);
    perform pg_temp.expect(r.part || ': new', v ->> 'status', 'ok');
    perform pg_temp.expect(r.part || ': comes back the same', (v -> 'data')::text, r.f::text);
    v := pg_temp.pushp(r.part, r.id, (v ->> 'version')::bigint, '{}');
    perform pg_temp.expect(r.part || ': nothing given, nothing changed', (v -> 'data')::text, r.f::text);
  end loop;
end $$;
select pg_temp.expect('the name goes with the person', pg_temp.pushp('board_action', '0e300000-0000-0000-0000-000000000005', pg_temp.version('board_action', '0e300000-0000-0000-0000-000000000005'), '{"owner":"Iemand"}') #>> '{data,person}', null);
select pg_temp.expect('... and the person gives the name', pg_temp.pushp('board_action', '0e300000-0000-0000-0000-000000000005', pg_temp.version('board_action', '0e300000-0000-0000-0000-000000000005'), '{"person":"0e000000-0000-0000-0000-000000000001"}') #>> '{data,owner}', 'link-admin');
select pg_temp.expect('only someone of the board', pg_temp.pushp('board_action', '0e300000-0000-0000-0000-000000000005', pg_temp.version('board_action', '0e300000-0000-0000-0000-000000000005'), '{"person":"0e000000-0000-0000-0000-000000000002"}') ->> 'reason', 'invalid');
select pg_temp.expect('names of the board only', (select jsonb_path_query_first(public.link_v1_describe(current_setting('test.key')), '$.parts[*] ? (@.part == "board_action").fields[*] ? (@.name == "person").options')::text),
  '[["0e000000-0000-0000-0000-000000000001", "link-admin"]]');
select pg_temp.expect('a meeting with points stays', pg_temp.pushp('board_meeting', '0e300000-0000-0000-0000-000000000003', pg_temp.version('board_meeting', '0e300000-0000-0000-0000-000000000003'), null, true) ->> 'reason', 'has_children');
reset role;

-- What this app changes itself: reminders and invitations are no change, a deleted meeting takes its points along.
select set_config('test.v', pg_temp.version('board_action', '0e300000-0000-0000-0000-000000000005')::text, true);
update public.board_action set reminded_on = current_date where id = '0e300000-0000-0000-0000-000000000005';
select pg_temp.expect('a reminder is no change', pg_temp.version('board_action', '0e300000-0000-0000-0000-000000000005')::text, current_setting('test.v'));
delete from public.board_meeting where id = '0e300000-0000-0000-0000-000000000003';
select pg_temp.expect('points and attendance are noted as deleted', (select string_agg(part, ' ' order by part collate "C") from public.link_state where club_id = '0e100000-0000-0000-0000-000000000001' and deleted and part like 'board%'),
  'board_agenda_item board_attendance board_meeting');
select pg_temp.expect('the action loses its meeting', public.link_v1_data('board_action', '0e300000-0000-0000-0000-000000000005', '0e100000-0000-0000-0000-000000000001') ->> 'meeting', null);
select pg_temp.expect('... also when Nextcloud still sends it', public.link_v1_push(current_setting('test.key'), 'board_action', '0e300000-0000-0000-0000-000000000005', pg_temp.version('board_action', '0e300000-0000-0000-0000-000000000005'),
  '{"meeting":"0e300000-0000-0000-0000-000000000003"}') ->> 'status', 'ok');
insert into public.sponsor (id, org_type, org_id, name) values ('0e300000-0000-0000-0000-000000000011', 'club', '0e100000-0000-0000-0000-000000000002', 'Geheim');
select pg_temp.expect('no deal at a sponsor of another club', public.link_v1_push(current_setting('test.key'), 'sponsor_deal', '0e300000-0000-0000-0000-000000000012', null,
  '{"sponsor":"0e300000-0000-0000-0000-000000000011","season":"x"}') ->> 'reason', 'no_parent');

-- ===== Activities and events ===================================================================
select pg_temp.expect('fields of ' || part, (select string_agg((f ->> 'name') || ':' || (f ->> 'type'), ' ' order by (f ->> 'name') collate "C") from jsonb_array_elements(public.link_v1_fields(part)) f), fields)
from (values
  ('club_activity', 'details:text end_time:time ends_on:date every_weeks:int location:text public:bool start_time:time starts_on:date title:text'),
  ('volunteer_event', 'allow_when_full:bool details:text ends_on:date eval_improvements:text eval_strengths:text manager:text prev_improvements:text prev_strengths:text registration_open:bool starts_on:date template:bool title:text'),
  ('volunteer_slot', 'day:date ends_at:time event:ref starts_at:time'),
  ('volunteer_task', 'event:ref name:text sort:int'),
  ('volunteer_need', 'event:ref needed:int slot:ref task:ref'),
  ('volunteer_signup', 'event:ref guest:bool name:text slot:ref task:ref'),
  ('volunteer_todo', 'days_before:int event:ref note:text owner:text status:choice title:text')) x (part, fields);
select pg_temp.act_as(null);
do $$
declare
  r record; v jsonb; e text := '0e400000-0000-0000-0000-000000000001'; s text := '0e400000-0000-0000-0000-000000000002'; t text := '0e400000-0000-0000-0000-000000000003';
begin
  for r in select * from (values
    ('club_activity', '0e400000-0000-0000-0000-000000000009', '{"title":"Kaarten","starts_on":"2027-01-08","every_weeks":2,"ends_on":"2027-05-01","start_time":"19:00","end_time":"22:00","location":"Zaal","public":true,"details":"Kom"}'::jsonb),
    ('volunteer_event', e, '{"title":"Eetdag","starts_on":"2027-03-13","ends_on":"2027-03-14","details":"Spaghetti","registration_open":true,"allow_when_full":true,"template":false,"manager":null,"eval_strengths":"a","eval_improvements":"b","prev_strengths":null,"prev_improvements":null}'),
    ('volunteer_slot', s, jsonb_build_object('event', e, 'day', '2027-03-13', 'starts_at', '20:00', 'ends_at', '01:00')),
    ('volunteer_task', t, jsonb_build_object('event', e, 'name', 'Toog', 'sort', 2)),
    ('volunteer_need', md5(s || '|' || t)::uuid::text, jsonb_build_object('event', e, 'slot', s, 'task', t, 'needed', 3)),
    ('volunteer_todo', '0e400000-0000-0000-0000-000000000004', jsonb_build_object('event', e, 'title', 'Zaal', 'days_before', 28, 'owner', 'An', 'status', 'busy', 'note', 'x'))) x (part, id, f)
  loop
    v := pg_temp.pushp(r.part, r.id, null, r.f);
    perform pg_temp.expect(r.part || ': new', v ->> 'status', 'ok');
    perform pg_temp.expect(r.part || ': comes back the same', (v -> 'data')::text, r.f::text);
    v := pg_temp.pushp(r.part, r.id, (v ->> 'version')::bigint, '{}');
    perform pg_temp.expect(r.part || ': nothing given, nothing changed', (v -> 'data')::text, r.f::text);
  end loop;
end $$;
select pg_temp.expect('an event is deleted here only', pg_temp.pushp('volunteer_event', '0e400000-0000-0000-0000-000000000001', pg_temp.version('volunteer_event', '0e400000-0000-0000-0000-000000000001'), null, true) ->> 'reason', 'invalid');
select pg_temp.expect('nobody signs up from Nextcloud', pg_temp.pushp('volunteer_signup', '0e400000-0000-0000-0000-000000000005', null, '{"name":"x"}') ->> 'reason', 'invalid');
reset role;
insert into public.volunteer_signup (id, event_id, slot_id, task_id, user_id) values ('0e400000-0000-0000-0000-000000000005', '0e400000-0000-0000-0000-000000000001', '0e400000-0000-0000-0000-000000000002', '0e400000-0000-0000-0000-000000000003', '0e000000-0000-0000-0000-000000000002');
select pg_temp.expect('a helper: a name and nothing more', public.link_v1_data('volunteer_signup', '0e400000-0000-0000-0000-000000000005', '0e100000-0000-0000-0000-000000000001')::text,
  '{"event":"0e400000-0000-0000-0000-000000000001","slot":"0e400000-0000-0000-0000-000000000002","task":"0e400000-0000-0000-0000-000000000003","name":"link-nobody","guest":false}'::jsonb::text);
delete from public.volunteer_need where slot_id = '0e400000-0000-0000-0000-000000000002';
select pg_temp.expect('a time block with helpers stays', pg_temp.pushp('volunteer_slot', '0e400000-0000-0000-0000-000000000002', pg_temp.version('volunteer_slot', '0e400000-0000-0000-0000-000000000002'), null, true) ->> 'reason', 'has_children');
select set_config('test.v', pg_temp.version('volunteer_signup', '0e400000-0000-0000-0000-000000000005')::text, true);
update public.profile set full_name = 'Nieuwe Naam' where id = '0e000000-0000-0000-0000-000000000002';
select pg_temp.expect('a new name is a change', (pg_temp.version('volunteer_signup', '0e400000-0000-0000-0000-000000000005') > current_setting('test.v')::bigint)::text, 'true');
delete from auth.users where id = '0e000000-0000-0000-0000-000000000002';
select pg_temp.expect('someone who leaves, leaves the roster', (select deleted::text from public.link_state where record_id = '0e400000-0000-0000-0000-000000000005'), 'true');
delete from public.volunteer_event where id = '0e400000-0000-0000-0000-000000000001';
select pg_temp.expect('all of a deleted event is noted', (select count(*)::text from public.link_state where part like 'volunteer%' and club_id = '0e100000-0000-0000-0000-000000000001' and not deleted), '0');

-- Withdrawn key
select pg_temp.act_as('0e000000-0000-0000-0000-000000000001');
select public.club_link_revoke(id) from public.club_link;
reset role;
select pg_temp.act_as(null);
do $$ begin
  perform public.link_v1_describe(current_setting('test.key'));
  raise exception 'FAILED: a withdrawn key works';
exception when invalid_authorization_specification then raise notice 'ok: a withdrawn key does not work'; end $$;
reset role;
rollback;
\echo 'Club link tests passed.'
