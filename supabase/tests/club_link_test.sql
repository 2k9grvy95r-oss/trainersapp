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

-- ===== Bookkeeping and meal orders =============================================================
select pg_temp.expect('fields of ' || part, (select string_agg((f ->> 'name') || ':' || (f ->> 'type'), ' ' order by (f ->> 'name') collate "C") from jsonb_array_elements(public.link_v1_fields(part)) f), fields)
from (values
  ('event_menu_item', 'active:bool event:ref name:text price_cents:money sort:int'),
  ('event_order_shift', 'event:ref label:text sort:int'),
  ('fin_category', 'kind:choice name:text sort:int'),
  ('fin_budget', 'amount_cents:money category:ref year:int'),
  ('fin_entry', 'account:choice amount_cents:money auto:bool category:ref description:text document_url:text entry_date:date event:ref kind:choice'),
  ('fin_setting', 'opening_bank_cents:money opening_cash_cents:money year_start_month:int'),
  ('expense_claim', 'amount_cents:money category:ref claim_date:date description:text document_url:text iban:text name:text status:choice'),
  ('till_count', 'category:ref count_date:date counted_cents:money counts:text event:ref left_cents:money note:text opening_cents:money'),
  ('bank_line', 'amount_cents:money booked_on:date category:ref counterparty:text description:text message:text status:choice'),
  ('event_order', 'event:ref event_title:text items:text name:text note:text ordered_on:date paid_cents:money shift:text status:choice total_cents:money')) x (part, fields);
select pg_temp.act_as(null);
do $$
declare
  r record; v jsonb; e text := '0e500000-0000-0000-0000-000000000001'; c text := '0e500000-0000-0000-0000-000000000002';
begin
  perform pg_temp.pushp('volunteer_event', e, null, '{"title":"Eetdag","starts_on":"2027-03-13"}');
  for r in select * from (values
    ('fin_category', c, '{"name":"Drank","kind":"expense","sort":3}'::jsonb),
    ('fin_budget', md5(c || '|2026')::uuid::text, jsonb_build_object('category', c, 'year', 2026, 'amount_cents', 50000)),
    ('fin_entry', '0e500000-0000-0000-0000-000000000003', jsonb_build_object('description', 'Bier', 'entry_date', '2027-01-05', 'kind', 'expense', 'amount_cents', 12050, 'account', 'cash',
      'category', c, 'event', e, 'document_url', 'https://voorbeeld.be/bon', 'auto', false)),
    ('event_menu_item', '0e500000-0000-0000-0000-000000000004', jsonb_build_object('event', e, 'name', 'Spaghetti', 'price_cents', 1500, 'sort', 1, 'active', true)),
    ('event_order_shift', '0e500000-0000-0000-0000-000000000005', jsonb_build_object('event', e, 'label', 'Middag', 'sort', 1))) x (part, id, f)
  loop
    v := pg_temp.pushp(r.part, r.id, null, r.f);
    perform pg_temp.expect(r.part || ': new', v ->> 'status', 'ok');
    perform pg_temp.expect(r.part || ': comes back the same', (v -> 'data')::text, r.f::text);
    v := pg_temp.pushp(r.part, r.id, (v ->> 'version')::bigint, '{}');
    perform pg_temp.expect(r.part || ': nothing given, nothing changed', (v -> 'data')::text, r.f::text);
  end loop;
end $$;
select pg_temp.expect('a category in use stays', pg_temp.pushp('fin_category', '0e500000-0000-0000-0000-000000000002', pg_temp.version('fin_category', '0e500000-0000-0000-0000-000000000002'), null, true) ->> 'reason', 'has_children');
select pg_temp.expect('no two categories with the same name', pg_temp.pushp('fin_category', '0e500000-0000-0000-0000-000000000006', null, '{"name":"Drank","kind":"expense"}') ->> 'detail', 'deze categorie bestaat al');
select pg_temp.expect('an unknown category waits', pg_temp.pushp('fin_entry', '0e500000-0000-0000-0000-000000000007', null,
  '{"description":"x","entry_date":"2027-01-05","kind":"expense","amount_cents":1,"category":"0e500000-0000-0000-0000-0000000000ff"}') ->> 'reason', 'no_parent');
select pg_temp.expect('a dish is deleted here only', pg_temp.pushp('event_menu_item', '0e500000-0000-0000-0000-000000000004', pg_temp.version('event_menu_item', '0e500000-0000-0000-0000-000000000004'), null, true) ->> 'reason', 'invalid');
select pg_temp.expect('not made in Nextcloud, or not without its fields: ' || part, pg_temp.pushp(part, '0e500000-0000-0000-0000-000000000008', null, '{}') ->> 'reason', 'invalid')
from unnest(array['fin_setting', 'expense_claim', 'till_count', 'bank_line', 'event_order']) part;
reset role;
insert into public.event_order (id, event_id, shift_id, name, email, phone, total_cents) values
  ('0e500000-0000-0000-0000-000000000010', '0e500000-0000-0000-0000-000000000001', '0e500000-0000-0000-0000-000000000005', 'Jan', 'geheim@voorbeeld.be', '0400', 3000);
insert into public.event_order_line values ('0e500000-0000-0000-0000-000000000010', '0e500000-0000-0000-0000-000000000004', 2, 1500);
select pg_temp.expect('an order: no address or number', (public.link_v1_data('event_order', '0e500000-0000-0000-0000-000000000010', '0e100000-0000-0000-0000-000000000001') - 'ordered_on')::text,
  '{"name":"Jan","event":"0e500000-0000-0000-0000-000000000001","event_title":"Eetdag","shift":"Middag","items":"2 x Spaghetti","total_cents":3000,"paid_cents":0,"note":null,"status":"open"}'::jsonb::text);
select set_config('test.v', pg_temp.version('event_order', '0e500000-0000-0000-0000-000000000010')::text, true);
update public.event_menu_item set name = 'Spaghetti bolognaise' where id = '0e500000-0000-0000-0000-000000000004';
select pg_temp.expect('another name of a dish changes the order', (pg_temp.version('event_order', '0e500000-0000-0000-0000-000000000010') > current_setting('test.v')::bigint)::text, 'true');
-- A payment that this app booked itself.
insert into public.fin_entry (id, org_type, org_id, entry_date, description, kind, amount_cents, volunteer_event_id, event_order_id)
values ('0e500000-0000-0000-0000-000000000011', 'club', '0e100000-0000-0000-0000-000000000001', '2027-03-01', 'Bestelling Jan', 'income', 3000, '0e500000-0000-0000-0000-000000000001', '0e500000-0000-0000-0000-000000000010');
select pg_temp.expect('a payment without the name of who paid', d ->> 'description' || ' ' || (d ->> 'auto'), 'Bestelling Eetdag true') from public.link_v1_data('fin_entry', '0e500000-0000-0000-0000-000000000011', '0e100000-0000-0000-0000-000000000001') d;
select pg_temp.expect('the order is paid', public.link_v1_data('event_order', '0e500000-0000-0000-0000-000000000010', '0e100000-0000-0000-0000-000000000001') ->> 'status', 'paid');
select pg_temp.act_as(null);
select pg_temp.expect('its amount stays', pg_temp.pushp('fin_entry', '0e500000-0000-0000-0000-000000000011', pg_temp.version('fin_entry', '0e500000-0000-0000-0000-000000000011'), '{"amount_cents":1}') ->> 'reason', 'invalid');
select pg_temp.expect('it is not deleted', pg_temp.pushp('fin_entry', '0e500000-0000-0000-0000-000000000011', pg_temp.version('fin_entry', '0e500000-0000-0000-0000-000000000011'), null, true) ->> 'reason', 'invalid');
select pg_temp.expect('it may get a category', pg_temp.pushp('fin_entry', '0e500000-0000-0000-0000-000000000011', pg_temp.version('fin_entry', '0e500000-0000-0000-0000-000000000011'),
  '{"category":"0e500000-0000-0000-0000-000000000002","description":"Bestelling Eetdag"}') ->> 'status', 'ok');
select pg_temp.expect('taken away here, it does not come back loose', pg_temp.pushp('fin_entry', '0e500000-0000-0000-0000-000000000012', null,
  '{"description":"Lidgeld","entry_date":"2027-01-05","kind":"income","amount_cents":1,"auto":true}') ->> 'reason', 'invalid');
reset role;
select pg_temp.expect('the text here still has the name', (select description from public.fin_entry where id = '0e500000-0000-0000-0000-000000000011'), 'Bestelling Jan');
-- A bank statement, an expense note and a till count make a booking automatic, also afterwards.
insert into public.bank_line (id, org_type, org_id, booked_on, amount_cents, hash, status, fin_entry_id) values
  ('0e500000-0000-0000-0000-000000000013', 'club', '0e100000-0000-0000-0000-000000000001', '2027-01-05', -12050, 'x', 'booked', '0e500000-0000-0000-0000-000000000003');
select pg_temp.expect('booked from the bank', (public.link_v1_data('fin_entry', '0e500000-0000-0000-0000-000000000003', '0e100000-0000-0000-0000-000000000001') ->> 'auto'), 'true');
select set_config('test.v', pg_temp.version('fin_entry', '0e500000-0000-0000-0000-000000000003')::text, true);
delete from public.bank_line where id = '0e500000-0000-0000-0000-000000000013';
select pg_temp.expect('... and that is a change', (pg_temp.version('fin_entry', '0e500000-0000-0000-0000-000000000003') > current_setting('test.v')::bigint)::text, 'true');
insert into public.expense_claim (id, org_type, org_id, user_id, claim_date, description, amount_cents, iban) values
  ('0e500000-0000-0000-0000-000000000014', 'club', '0e100000-0000-0000-0000-000000000001', '0e000000-0000-0000-0000-000000000001', '2027-01-02', 'Ballen', 4000, 'BE00geheim');
select pg_temp.expect('an expense note, with where to pay it to', public.link_v1_data('expense_claim', '0e500000-0000-0000-0000-000000000014', '0e100000-0000-0000-0000-000000000001')::text,
  '{"name":"link-admin","description":"Ballen","claim_date":"2027-01-02","amount_cents":4000,"status":"submitted","document_url":null,"iban":"BE00geheim","category":null}'::jsonb::text);
update public.fin_setting set opening_bank_cents = 10000, opening_cash_cents = 500 where org_id = '0e100000-0000-0000-0000-000000000001'; -- made together with the key
insert into public.till_count (org_type, org_id, count_date, counts, opening_cents, counted_cents, left_cents) values ('club', '0e100000-0000-0000-0000-000000000001', '2027-01-08', '{"1000": 5}', 1000, 5000, 1000);
insert into public.fin_category (org_type, org_id, name, kind) values ('club', '0e100000-0000-0000-0000-000000000002', 'Van een ander', 'income'), ('federation', '0e100000-0000-0000-0000-000000000001', 'Van de federatie', 'income');
select pg_temp.expect('settings and till counts are noted, another club is not', (select string_agg(part || ':' || n, ' ' order by part collate "C") from
  (select part, count(*) n from public.link_state where club_id = '0e100000-0000-0000-0000-000000000001' and part in ('fin_setting', 'till_count', 'fin_category') and not deleted group by part) x), 'fin_category:1 fin_setting:1 till_count:1');
delete from public.fin_category where id = '0e500000-0000-0000-0000-000000000002';
select pg_temp.expect('a category deleted here: its budget goes, its booking stays', (select string_agg(part || ':' || deleted, ' ' order by part collate "C") from public.link_state
  where record_id in (md5('0e500000-0000-0000-0000-000000000002|2026')::uuid, '0e500000-0000-0000-0000-000000000003')), 'fin_budget:true fin_entry:false');
select pg_temp.expect('... also when Nextcloud still sends it', public.link_v1_push(current_setting('test.key'), 'fin_entry', '0e500000-0000-0000-0000-000000000003', pg_temp.version('fin_entry', '0e500000-0000-0000-0000-000000000003'),
  '{"category":"0e500000-0000-0000-0000-000000000002","amount_cents":12100}') #>> '{data,amount_cents}', '12100');
delete from public.fin_entry where id = '0e500000-0000-0000-0000-000000000011'; -- an event with orders can't be deleted
delete from public.event_order where id = '0e500000-0000-0000-0000-000000000010';
delete from public.volunteer_event where id = '0e500000-0000-0000-0000-000000000001';
select pg_temp.expect('orders go with their event', (select count(*)::text from public.link_state where part like 'event_%' and club_id = '0e100000-0000-0000-0000-000000000001' and not deleted), '0');

-- ===== Books that are led by Nextcloud =========================================================
create function pg_temp.next(p_part text, p_id text, p_fields jsonb, p_deleted boolean default false) returns jsonb language sql as $$
  select pg_temp.pushp(p_part, p_id, pg_temp.version(p_part, p_id), p_fields, p_deleted) $$;
create function pg_temp.refused(label text, q text) returns void language plpgsql as $$
begin
  execute q;
  raise exception 'FAILED: %', label;
exception when insufficient_privilege then raise notice 'ok: %', label;
end $$;
delete from public.till_count; delete from public.expense_claim; delete from public.bank_line; delete from public.fin_entry where org_id = '0e100000-0000-0000-0000-000000000001';
insert into public.player (id, club_id, first_name, last_name) values ('0e600000-0000-0000-0000-000000000001', '0e100000-0000-0000-0000-000000000001', 'Mia', 'Geheim');
insert into public.fee_plan (id, club_id, season, name, amount_cents) values ('0e600000-0000-0000-0000-000000000002', '0e100000-0000-0000-0000-000000000001', '2026-2027', 'Jeugd', 12000);
insert into public.member_fee (id, club_id, plan_id, player_id, amount_cents, reference) values ('0e600000-0000-0000-0000-000000000003', '0e100000-0000-0000-0000-000000000001', '0e600000-0000-0000-0000-000000000002', '0e600000-0000-0000-0000-000000000001', 12000, '+++000/0000/00101+++');
insert into public.expense_claim (id, org_type, org_id, user_id, claim_date, description, amount_cents, iban) values
  ('0e600000-0000-0000-0000-000000000004', 'club', '0e100000-0000-0000-0000-000000000001', '0e000000-0000-0000-0000-000000000001', '2027-01-02', 'Netten', 4000, 'BE00'),
  ('0e600000-0000-0000-0000-000000000005', 'club', '0e100000-0000-0000-0000-000000000001', '0e000000-0000-0000-0000-000000000001', '2027-01-03', 'Taart', 900, 'BE00');
select pg_temp.act_as(null);
select pg_temp.pushp('fin_category', '0e600000-0000-0000-0000-000000000010', null, '{"name":"Bar","kind":"income"}'), pg_temp.pushp('fin_category', '0e600000-0000-0000-0000-000000000011', null, '{"name":"Kosten","kind":"expense"}');

select pg_temp.expect('a statement: three lines, the fee finds its way', public.link_v1_bank(current_setting('test.key'), '[
  {"date":"2027-01-10","amount_cents":12000,"counterparty":"Papa Geheim","message":"+++000/0000/00101+++"},
  {"date":"2027-01-11","amount_cents":-2500,"counterparty":"Bakker","message":"factuur 7"},
  {"date":"2027-01-12","amount_cents":5000,"counterparty":"Eigen rekening","message":"overschrijving"}]')::text, '{"new": 3, "matched": 1}'::jsonb::text);
select pg_temp.expect('the same statement again adds nothing', public.link_v1_bank(current_setting('test.key'), '[{"date":"2027-01-11","amount_cents":-2500,"counterparty":"Bakker","message":"factuur 7"}]') ->> 'new', '0');
reset role;
select set_config('test.fee', (select id::text from public.bank_line where amount_cents = 12000), true), set_config('test.cake', (select id::text from public.bank_line where amount_cents = -2500), true),
       set_config('test.own', (select id::text from public.bank_line where amount_cents = 5000), true);
select pg_temp.expect('who paid a fee stays here', (public.link_v1_data('bank_line', current_setting('test.fee')::uuid, '0e100000-0000-0000-0000-000000000001'))::text,
  '{"booked_on":"2027-01-10","amount_cents":12000,"status":"matched","counterparty":"Lidgeld","message":null,"category":null,"description":null}'::jsonb::text);
select pg_temp.act_as(null);
select pg_temp.expect('booked from Nextcloud', (pg_temp.next('bank_line', current_setting('test.cake'), '{"status":"booked","category":"0e600000-0000-0000-0000-000000000011","description":"Taarten"}') -> 'data')::text,
  '{"booked_on":"2027-01-11","amount_cents":-2500,"status":"booked","counterparty":"Bakker","message":"factuur 7","category":"0e600000-0000-0000-0000-000000000011","description":"Taarten"}'::jsonb::text);
select pg_temp.expect('left out', pg_temp.next('bank_line', current_setting('test.own'), '{"status":"ignored"}') -> 'data' ->> 'status', 'ignored');
select pg_temp.expect('the amount of a statement stays', pg_temp.next('bank_line', current_setting('test.own'), '{"amount_cents":1}') ->> 'reason', 'invalid');
select pg_temp.expect('matched is not a choice', pg_temp.next('bank_line', current_setting('test.own'), '{"status":"matched"}') ->> 'reason', 'invalid');
reset role;
select pg_temp.expect('one booking for the bakery', (select string_agg(description || ' ' || kind || ' ' || amount_cents || ' ' || entry_date, ',') from public.fin_entry where category_id = '0e600000-0000-0000-0000-000000000011'), 'Taarten expense 2500 2027-01-11');
select set_config('test.v', pg_temp.version('bank_line', current_setting('test.cake'))::text, true);
update public.fin_entry set description = 'Taart' where description = 'Taarten';
select pg_temp.expect('another text in the journal changes the line', (public.link_v1_data('bank_line', current_setting('test.cake')::uuid, '0e100000-0000-0000-0000-000000000001') ->> 'description') || (pg_temp.version('bank_line', current_setting('test.cake')) > current_setting('test.v')::bigint), 'Taarttrue');
select pg_temp.act_as(null);
select pg_temp.expect('back to be booked', pg_temp.next('bank_line', current_setting('test.cake'), '{"status":"open"}') -> 'data' ->> 'status', 'open'), pg_temp.expect('also a fee', pg_temp.next('bank_line', current_setting('test.fee'), '{"status":"open"}') -> 'data' ->> 'counterparty', 'Papa Geheim');
reset role;
select pg_temp.expect('their bookings are gone, the fee is open again', (select count(*)::text from public.fin_entry where org_id = '0e100000-0000-0000-0000-000000000001') || (select paid_at is null and paid_cents = 0 from public.member_fee where id = '0e600000-0000-0000-0000-000000000003'), '0true');

select pg_temp.act_as(null);
select pg_temp.expect('a note approved', pg_temp.next('expense_claim', '0e600000-0000-0000-0000-000000000004', '{"status":"approved"}') -> 'data' ->> 'iban', 'BE00');
select pg_temp.expect('paid: booked, and the account number is gone', ((pg_temp.next('expense_claim', '0e600000-0000-0000-0000-000000000004', '{"status":"paid","category":"0e600000-0000-0000-0000-000000000011"}') -> 'data') - array['name', 'claim_date', 'document_url', 'description', 'amount_cents'])::text,
  '{"status":"paid","iban":null,"category":"0e600000-0000-0000-0000-000000000011"}'::jsonb::text);
select pg_temp.expect('paid stays paid', pg_temp.next('expense_claim', '0e600000-0000-0000-0000-000000000004', '{"status":"rejected"}') ->> 'reason', 'invalid');
select pg_temp.expect('the amount of a note stays', pg_temp.next('expense_claim', '0e600000-0000-0000-0000-000000000005', '{"amount_cents":1}') ->> 'reason', 'invalid');

select pg_temp.expect('the till, counted', (pg_temp.pushp('till_count', '0e600000-0000-0000-0000-000000000006', null,
  '{"count_date":"2027-01-15","counts":"2000x4 50x5","opening_cents":5000,"left_cents":null,"note":"Clubavond","category":"0e600000-0000-0000-0000-000000000010","event":null}') -> 'data')::text,
  '{"count_date":"2027-01-15","counts":"2000x4 50x5","counted_cents":8250,"opening_cents":5000,"left_cents":5000,"note":"Clubavond","category":"0e600000-0000-0000-0000-000000000010","event":null}'::jsonb::text);
select pg_temp.expect('a count does not change', pg_temp.next('till_count', '0e600000-0000-0000-0000-000000000006', '{"note":"x"}') ->> 'reason', 'invalid');
select pg_temp.expect('no unknown coins', pg_temp.pushp('till_count', '0e600000-0000-0000-0000-000000000007', null, '{"count_date":"2027-01-15","counts":"3x4"}') ->> 'reason', 'invalid');
reset role;
select pg_temp.expect('the takings are in the journal', (select description || ' ' || kind || ' ' || amount_cents || ' ' || account from public.fin_entry where category_id = '0e600000-0000-0000-0000-000000000010'), 'Kassatelling: Clubavond income 3250 cash');
select pg_temp.act_as(null);
select pg_temp.expect('a count deleted', pg_temp.next('till_count', '0e600000-0000-0000-0000-000000000006', null, true) ->> 'deleted', 'true');
reset role;
select pg_temp.expect('... with its booking', (select count(*)::text from public.fin_entry where category_id = '0e600000-0000-0000-0000-000000000010'), '0');
select pg_temp.act_as(null);
select pg_temp.expect('the book year', (pg_temp.next('fin_setting', md5('club|0e100000-0000-0000-0000-000000000001')::uuid::text, '{"year_start_month":1,"opening_bank_cents":-500}') -> 'data')::text, '{"year_start_month":1,"opening_bank_cents":-500,"opening_cash_cents":500}'::jsonb::text);

-- Who leads
select pg_temp.expect('nobody leads yet', (select p ->> 'led' from jsonb_array_elements(public.link_v1_describe(current_setting('test.key')) -> 'parts') p where p ->> 'part' = 'fin_category'), null);
do $$ begin
  perform public.link_v1_lead(current_setting('test.key'), 'material', 'https://cloud.voorbeeld.be');
  raise exception 'FAILED: a part without lead';
exception when invalid_parameter_value then raise notice 'ok: only a part that offers it'; end $$;
select public.link_v1_lead(current_setting('test.key'), 'fin_category', 'https://cloud.voorbeeld.be/club');
select pg_temp.expect('now Nextcloud leads', (select p ->> 'led' from jsonb_array_elements(public.link_v1_describe(current_setting('test.key')) -> 'parts') p where p ->> 'part' = 'fin_category'), 'https://cloud.voorbeeld.be/club');
select pg_temp.act_as('0e000000-0000-0000-0000-000000000001');
select pg_temp.expect('the app knows where', public.link_lead_url('fin_category', 'club', '0e100000-0000-0000-0000-000000000001'), 'https://cloud.voorbeeld.be/club');
select pg_temp.refused('no booking in the app', $q$insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents) values ('club', '0e100000-0000-0000-0000-000000000001', '2027-01-20', 'x', 'income', 1)$q$);
select pg_temp.refused('no category in the app', $q$insert into public.fin_category (org_type, org_id, name, kind) values ('club', '0e100000-0000-0000-0000-000000000001', 'x', 'income')$q$);
select pg_temp.refused('no budget in the app', $q$insert into public.fin_budget values ('0e600000-0000-0000-0000-000000000010', 2027, 1)$q$);
select pg_temp.refused('no statement in the app', $q$select public.import_bank_lines('club', '0e100000-0000-0000-0000-000000000001', '[]')$q$);
select pg_temp.refused('no line booked in the app', format($q$select public.book_bank_line(%L, null, null, false)$q$, current_setting('test.cake')));
select pg_temp.refused('no note decided in the app', $q$select public.decide_expense_claim('0e600000-0000-0000-0000-000000000005', 'approved', null)$q$);
select pg_temp.refused('no till counted in the app', $q$select public.add_till_count('club', '0e100000-0000-0000-0000-000000000001', '2027-01-20', '{"1000": 1}', 0, 0, 'x')$q$);
select pg_temp.refused('no default categories in the app', $q$select public.fin_default_categories('club', '0e100000-0000-0000-0000-000000000001')$q$);
with x as (delete from public.fin_category returning 1), y as (update public.fin_setting set opening_bank_cents = 9 returning 1), z as (delete from public.fin_entry returning 1)
select pg_temp.expect('nothing deleted or changed in the app', ((select count(*) from x) + (select count(*) from y) + (select count(*) from z))::text, '0');
select public.set_fee_paid('0e600000-0000-0000-0000-000000000003', true);
insert into public.expense_claim (id, org_type, org_id, user_id, claim_date, description, amount_cents) values ('0e600000-0000-0000-0000-000000000008', 'club', '0e100000-0000-0000-0000-000000000001', auth.uid(), '2027-01-20', 'Bus', 100);
delete from public.expense_claim where id = '0e600000-0000-0000-0000-000000000008';
reset role;
select pg_temp.expect('a fee is still booked, and an own note comes and goes', (select count(*)::text from public.fin_entry where member_fee_id = '0e600000-0000-0000-0000-000000000003') || (select count(*) from public.expense_claim where id = '0e600000-0000-0000-0000-000000000008'), '10');
select pg_temp.act_as('0e000000-0000-0000-0000-000000000002');
select pg_temp.expect('a stranger does not learn the address', public.link_lead_url('fin_category', 'club', '0e100000-0000-0000-0000-000000000001'), null);
select pg_temp.act_as(null);
select public.link_v1_lead(current_setting('test.key'), 'fin_category', null);
select pg_temp.act_as('0e000000-0000-0000-0000-000000000001');
insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents) values ('club', '0e100000-0000-0000-0000-000000000001', '2027-01-20', 'Weer hier', 'income', 1);
select pg_temp.act_as(null);
select public.link_v1_lead(current_setting('test.key'), 'fin_category', 'https://cloud.voorbeeld.be/club');
reset role;

-- Members, their parents and the fees
insert into auth.users (id, email) values ('0e000000-0000-0000-0000-000000000009', 'link-ouder@test');
insert into public.player (id, club_id, first_name, last_name, member_number, tabt_status) values
  ('0e700000-0000-0000-0000-000000000001', '0e100000-0000-0000-0000-000000000001', 'An', 'Peeters', 'LT1', 'A'),
  ('0e700000-0000-0000-0000-000000000002', '0e100000-0000-0000-0000-000000000002', 'Els', 'Elders', 'LT2', null);
select pg_temp.expect('players of a club without a key are not noted', (select count(*)::text from public.link_state where record_id = '0e700000-0000-0000-0000-000000000002'), '0');
select pg_temp.act_as(null);
select pg_temp.expect('a member', (pg_temp.next('player', '0e700000-0000-0000-0000-000000000001', '{}') -> 'data')::text,
  '{"last_name":"Peeters","first_name":"An","birth_date":null,"member_number":"LT1","ranking":null,"member_status":null,"membership":"competition","login_email":null,"active":true}'::jsonb::text);
select pg_temp.expect('a member changed', (pg_temp.next('player', '0e700000-0000-0000-0000-000000000001', '{"birth_date":"2015-03-02","ranking":"d6","member_status":"reserve"}') -> 'data') #>> '{membership}', 'reserve');
select pg_temp.expect('a new member', pg_temp.pushp('player', '0e700000-0000-0000-0000-000000000003', null, '{"last_name":"Nieuw","first_name":"Bo","active":true}') ->> 'status', 'ok');
select pg_temp.expect('no number of someone else', pg_temp.next('player', '0e700000-0000-0000-0000-000000000003', '{"member_number":"LT1"}') ->> 'detail', 'een ander lid heeft dit federatienummer al');
select pg_temp.expect('... nor of another club', pg_temp.next('player', '0e700000-0000-0000-0000-000000000003', '{"member_number":"LT2"}') ->> 'detail', 'dit federatienummer staat in de app nog bij een andere club');
select pg_temp.expect('no player of another club', pg_temp.pushp('player', '0e700000-0000-0000-0000-000000000002', null, '{"first_name":"x"}') ->> 'reason', 'invalid');
select pg_temp.expect('a parent', pg_temp.pushp('guardian', '0e710000-0000-0000-0000-000000000001', null,
  '{"player":"0e700000-0000-0000-0000-000000000001","last_name":"Peeters","first_name":"Jan","relationship":"father","email":"Link-Ouder@test","is_primary":true}') #>> '{data,email}', 'link-ouder@test');
select pg_temp.expect('no parent for someone of another club', pg_temp.pushp('guardian', '0e710000-0000-0000-0000-000000000002', null,
  '{"player":"0e700000-0000-0000-0000-000000000002","last_name":"x","first_name":"x","email":"x@test"}') ->> 'reason', 'no_parent');
reset role;
select pg_temp.expect('that parent sees the child', (select count(*)::text from public.parent_child where player_id = '0e700000-0000-0000-0000-000000000001' and parent_id = '0e000000-0000-0000-0000-000000000009'), '1');
select pg_temp.act_as(null);
select pg_temp.next('guardian', '0e710000-0000-0000-0000-000000000001', '{"email":"iemand-anders@test"}');
reset role;
select pg_temp.expect('... and no longer with another address', (select count(*)::text from public.parent_child where player_id = '0e700000-0000-0000-0000-000000000001'), '0');
select pg_temp.act_as(null);
select pg_temp.expect('a kind of fee', pg_temp.pushp('fee_plan', '0e720000-0000-0000-0000-000000000001', null, '{"season":"2026-2027","name":"Jeugd","amount_cents":12000}') ->> 'status', 'ok');
select pg_temp.expect('a fee', pg_temp.pushp('member_fee', '0e730000-0000-0000-0000-000000000001', null,
  '{"player":"0e700000-0000-0000-0000-000000000001","plan":"0e720000-0000-0000-0000-000000000001","amount_cents":10000,"state":"open"}') #>> '{data,state}', 'open');
select pg_temp.expect('not twice', pg_temp.pushp('member_fee', '0e730000-0000-0000-0000-000000000002', null,
  '{"player":"0e700000-0000-0000-0000-000000000001","plan":"0e720000-0000-0000-0000-000000000001","amount_cents":10000}') ->> 'detail', 'dit lid heeft dit lidgeld al');
select pg_temp.expect('a kind of fee in use stays', pg_temp.next('fee_plan', '0e720000-0000-0000-0000-000000000001', null, true) ->> 'reason', 'has_children');
select pg_temp.expect('paid', (select concat_ws(' ', d ->> 'state', d ->> 'paid_on', d ->> 'paid_cents') from (select pg_temp.next('member_fee', '0e730000-0000-0000-0000-000000000001', '{"state":"paid","paid_on":"2026-09-01"}') -> 'data' d) x), 'paid 2026-09-01 10000');
reset role;
select pg_temp.expect('... and booked on that day', (select entry_date || ' ' || amount_cents || ' ' || kind from public.fin_entry where member_fee_id = '0e730000-0000-0000-0000-000000000001'), '2026-09-01 10000 income');
select pg_temp.act_as(null);
select pg_temp.expect('a paid fee is not deleted', pg_temp.next('member_fee', '0e730000-0000-0000-0000-000000000001', null, true) ->> 'reason', 'invalid');
select pg_temp.expect('not paid after all', (pg_temp.next('member_fee', '0e730000-0000-0000-0000-000000000001', '{"state":"open"}') -> 'data' ->> 'paid_cents'), '0');
reset role;
select pg_temp.expect('... and not booked', (select count(*)::text from public.fin_entry where member_fee_id = '0e730000-0000-0000-0000-000000000001'), '0');
select pg_temp.act_as(null);
select pg_temp.expect('paid in an earlier journal', (select concat_ws(' ', d ->> 'state', d ->> 'paid_on', d ->> 'paid_cents') from (select pg_temp.next('member_fee', '0e730000-0000-0000-0000-000000000001', '{"state":"booked","paid_on":"2026-08-20"}') -> 'data' d) x), 'booked 2026-08-20 10000');
reset role;
select pg_temp.expect('... without a second booking', (select count(*)::text from public.fin_entry where member_fee_id = '0e730000-0000-0000-0000-000000000001'), '0');

-- Members led by Nextcloud
select pg_temp.act_as(null);
select public.link_v1_lead(current_setting('test.key'), 'player', 'https://cloud.voorbeeld.be/leden');
select pg_temp.act_as('0e000000-0000-0000-0000-000000000001');
select pg_temp.expect('the app knows where the members are', public.link_lead_url('player', 'club', '0e100000-0000-0000-0000-000000000001'), 'https://cloud.voorbeeld.be/leden');
select pg_temp.refused('no new member in the app', $q$insert into public.player (club_id, first_name, last_name) values ('0e100000-0000-0000-0000-000000000001', 'x', 'x')$q$);
select pg_temp.refused('no new parent in the app', $q$insert into public.guardian (player_id, first_name, last_name, email) values ('0e700000-0000-0000-0000-000000000001', 'x', 'x', 'x@test')$q$);
select pg_temp.refused('no kind of fee in the app', $q$insert into public.fee_plan (club_id, season, name, amount_cents) values ('0e100000-0000-0000-0000-000000000001', 'x', 'x', 1)$q$);
select pg_temp.refused('no fee in the app', $q$select public.add_member_fees('0e720000-0000-0000-0000-000000000001', array['0e700000-0000-0000-0000-000000000003'::uuid])$q$);
select pg_temp.refused('no fee paid in the app', $q$select public.set_fee_paid('0e730000-0000-0000-0000-000000000001', true)$q$);
select pg_temp.refused('no status in the app', $q$select public.set_member_statuses('0e100000-0000-0000-0000-000000000001', '{"0e700000-0000-0000-0000-000000000003":"leisure"}')$q$);
with a as (update public.player set active = false returning 1), b as (delete from public.guardian returning 1), c as (delete from public.member_fee returning 1), d as (delete from public.fee_plan returning 1), e as (update public.member_fee set note = 'x' returning 1)
select pg_temp.expect('no member changed in the app', ((select count(*) from a) + (select count(*) from b) + (select count(*) from c) + (select count(*) from d) + (select count(*) from e))::text, '0');
reset role;

-- To another club and back
update public.player set club_id = '0e100000-0000-0000-0000-000000000002' where id = '0e700000-0000-0000-0000-000000000001';
select pg_temp.expect('nothing of a player who left', coalesce(public.link_v1_player_out('0e700000-0000-0000-0000-000000000001', '0e100000-0000-0000-0000-000000000001'),
  public.link_v1_guardian_out('0e710000-0000-0000-0000-000000000001', '0e100000-0000-0000-0000-000000000001'), public.link_v1_member_fee_out('0e730000-0000-0000-0000-000000000001', '0e100000-0000-0000-0000-000000000001'))::text, null);
select pg_temp.expect('... and the old club hears it', (select string_agg(part, ' ' order by part) from public.link_left where club_id = '0e100000-0000-0000-0000-000000000001') || ' '
  || (select deleted from public.link_state where record_id = '0e730000-0000-0000-0000-000000000001'), 'guardian player true');
update public.player set club_id = '0e100000-0000-0000-0000-000000000001' where id = '0e700000-0000-0000-0000-000000000001';
select pg_temp.expect('back again', (select count(*) from public.link_left where club_id = '0e100000-0000-0000-0000-000000000001')::text || ' '
  || (select count(*) from public.link_state where not deleted and record_id in ('0e700000-0000-0000-0000-000000000001', '0e710000-0000-0000-0000-000000000001', '0e730000-0000-0000-0000-000000000001')), '0 3');
-- Deleted in Nextcloud
select pg_temp.act_as(null);
select pg_temp.expect('a member deleted', (select (a ->> 'status') || ' ' || (a ->> 'deleted') from (select pg_temp.next('player', '0e700000-0000-0000-0000-000000000001', null, true) a) x), 'ok true');
reset role;
select pg_temp.expect('... goes after 30 days, and until then can come back', (select (confirmed_at is not null) || ' ' || (purge_after > now() + interval '29 days') from public.erasure_request where player_id = '0e700000-0000-0000-0000-000000000001'), 'true true');
select pg_temp.expect('... with the parents and fees', (select count(*)::text from public.link_state where deleted and record_id in ('0e710000-0000-0000-0000-000000000001', '0e730000-0000-0000-0000-000000000001')), '2');
insert into public.role_assignment (user_id, role, club_id) values ('0e000000-0000-0000-0000-000000000001', 'club_manager', '0e100000-0000-0000-0000-000000000001');
select pg_temp.act_as('0e000000-0000-0000-0000-000000000001');
select public.cancel_erasure((select id from public.erasure_request where player_id = '0e700000-0000-0000-0000-000000000001'));
reset role;
select pg_temp.expect('... and is back when the club cancels it', (select count(*)::text from public.link_state where not deleted and record_id in ('0e700000-0000-0000-0000-000000000001', '0e710000-0000-0000-0000-000000000001', '0e730000-0000-0000-0000-000000000001')), '3');
-- A new key follows the members from scratch.
select public.link_members_start('0e100000-0000-0000-0000-000000000001');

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
select pg_temp.expect('without a key the app leads again', public.link_led('fin_category', 'club', '0e100000-0000-0000-0000-000000000001')::text, 'false');
rollback;
\echo 'Club link tests passed.'
