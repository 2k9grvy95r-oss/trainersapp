-- Club section phase 1 (functions, volunteer events, guests, meal orders).
-- Runs after access_test.sql (fixtures: club 1 with manager ...01, trainer ...02,
-- adult player ...07, parent ...06; club 2 with trainer ...03).
\set ON_ERROR_STOP on

create function pg_temp.act_as(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false);
  if p is null then execute 'set role anon'; else execute 'set role authenticated'; end if;
end $$;
create function pg_temp.expect(label text, actual text, expected text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAILED: % (got %, expected %)', label, actual, expected;
  end if;
  raise notice 'ok: %', label;
end $$;

-- Structured message: check digits are the 10 digits modulo 97 (0 -> 97).
select pg_temp.expect('structured message', public.structured_message(1000), '+++000/0001/00030+++');
select pg_temp.expect('structured message mod 0', public.structured_message(97), '+++000/0000/09797+++');

-- A trainer cannot make a volunteer event; the club manager can, and gives functions.
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  insert into public.volunteer_event (club_id, title, starts_on, ends_on)
  values ('10000000-0000-0000-0000-000000000001', 'x', current_date + 10, current_date + 10);
  raise exception 'FAILED: trainer made an event';
exception when insufficient_privilege then raise notice 'ok: trainer cannot make an event';
end $$;
do $$ begin
  perform public.assign_club_function('10000000-0000-0000-0000-000000000001', 'trainer@test', 'treasurer');
  raise exception 'FAILED: trainer gave a function';
exception when insufficient_privilege then raise notice 'ok: trainer cannot give functions';
end $$;
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select public.assign_club_function('10000000-0000-0000-0000-000000000001', 'trainer@test', 'volunteer_coordinator');
select pg_temp.expect('function listed', (select string_agg(function || ':' || name, ',') from public.club_functions('10000000-0000-0000-0000-000000000001')),
  'volunteer_coordinator:trainer');
reset role;

-- The trainer is now volunteer coordinator: makes the event, tasks, blocks and the roster.
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
insert into public.volunteer_event (id, club_id, title, starts_on, ends_on)
values ('50000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Eetdag', current_date + 10, current_date + 10);
insert into public.volunteer_task (id, event_id, name) values
  ('51000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', 'Keuken'),
  ('51000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000001', 'Toog');
insert into public.volunteer_slot (id, event_id, day, starts_at, ends_at) values
  ('52000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', current_date + 10, '11:00', '14:00');
insert into public.volunteer_need (event_id, slot_id, task_id, needed) values
  ('50000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001', 1);
insert into public.volunteer_todo (event_id, title, days_before) values ('50000000-0000-0000-0000-000000000001', 'Zaal reserveren', 84);
select pg_temp.expect('coordinator manages', public.can_manage_volunteering('10000000-0000-0000-0000-000000000001')::text, 'true');
reset role;

-- Closed for sign-up: a parent (member through the child) does not see it yet.
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('draft hidden', (select count(*)::text from public.volunteer_event), '0');
reset role;
update public.volunteer_event set registration_open = true where id = '50000000-0000-0000-0000-000000000001';

select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('open event seen', (select count(*)::text from public.volunteer_event), '1');
select pg_temp.expect('todo hidden for parent', (select count(*)::text from public.volunteer_todo), '0');
select public.volunteer_sign_up('52000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001');
select pg_temp.expect('my shift', (select task from public.my_volunteer_shifts()), 'Keuken');
do $$ begin
  perform public.volunteer_sign_up('52000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000002');
  raise exception 'FAILED: signed up for a task that is not needed';
exception when invalid_parameter_value then raise notice 'ok: not needed';
end $$;
select pg_temp.expect('board shows name, no contact',
  (select (b -> 'signups' -> 0 ->> 'name') || '/' || coalesce(b -> 'signups' -> 0 ->> 'contact', '-')
   from public.volunteer_board('50000000-0000-0000-0000-000000000001') b), 'parent/-');
reset role;

-- Full: the sparring partner (club member) cannot take the last place.
select pg_temp.act_as('00000000-0000-0000-0000-000000000008');
do $$ begin
  perform public.volunteer_sign_up('52000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: signed up for a full block';
exception when exclusion_violation then raise notice 'ok: full';
end $$;
reset role;

-- A technical director of the other wing is not a member.
select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
select pg_temp.expect('other club sees nothing', (select count(*)::text from public.volunteer_event), '0');
do $$ begin
  perform public.volunteer_sign_up('52000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: other club signed up';
exception when insufficient_privilege then raise notice 'ok: other club cannot sign up';
end $$;
reset role;

-- A guest with a personal link (no login).
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
insert into public.volunteer_need (event_id, slot_id, task_id, needed) values
  ('50000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000002', 2);
insert into public.volunteer_guest (id, club_id, name, email, token)
values ('53000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Buur Jan', 'jan@example.test',
        '54000000-0000-0000-0000-000000000001');
reset role;
select pg_temp.act_as(null);
select pg_temp.expect('guest view', (select (v ->> 'name') || '/' || jsonb_array_length(v -> 'events')
  from public.guest_volunteer_view('54000000-0000-0000-0000-000000000001') v), 'Buur Jan/1');
select public.guest_volunteer_sign_up('54000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000002');
select pg_temp.expect('guest signed up', (select jsonb_array_length(v -> 'events' -> 0 -> 'mine')::text
  from public.guest_volunteer_view('54000000-0000-0000-0000-000000000001') v), '1');
select pg_temp.expect('wrong token sees nothing', (select public.guest_volunteer_view('54000000-0000-0000-0000-000000000009') is null)::text, 'true');
do $$ begin
  perform 1 from public.volunteer_signup;
  raise exception 'FAILED: anon read signups';
exception when insufficient_privilege then raise notice 'ok: anon cannot read tables';
end $$;
reset role;

-- The coordinator sends a call: members get a notification, the guest an e-mail with the link.
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('call reaches members + guest',
  (public.volunteer_send_call('50000000-0000-0000-0000-000000000001', 'call', array['53000000-0000-0000-0000-000000000001']::uuid[], true, 'Kom helpen') > 1)::text, 'true');
select pg_temp.expect('guest mail has link', (select (body like '%/v/54000000-0000-0000-0000-000000000001%')::text from public.guest_mail limit 1), 'true');
select pg_temp.expect('board for coordinator shows contact',
  (select count(*)::text from jsonb_array_elements((public.volunteer_board('50000000-0000-0000-0000-000000000001')) -> 'signups') s
   where s ->> 'contact' is not null), '2');

-- Copy as next year's edition: everything moves with the date.
update public.volunteer_event set eval_strengths = 'Vlotte keuken', eval_improvements = 'Meer volk aan de afwas'
  where id = '50000000-0000-0000-0000-000000000001';
select public.copy_volunteer_event('50000000-0000-0000-0000-000000000001', current_date + 375, 'Eetdag 2', false) as copy_id \gset
select pg_temp.expect('copy keeps the roster',
  (select count(*) from public.volunteer_need where event_id = :'copy_id') || '/' || (select min(day) - current_date from public.volunteer_slot where event_id = :'copy_id'), '2/375');
select pg_temp.expect('copy brings the evaluation along as notes of the previous edition',
  (select concat_ws('/', prev_strengths, prev_improvements, coalesce(eval_strengths, eval_improvements, 'empty'))
   from public.volunteer_event where id = :'copy_id'), 'Vlotte keuken/Meer volk aan de afwas/empty');
-- Through a template (which has no evaluation of its own) the notes stay.
select public.copy_volunteer_event(:'copy_id', current_date + 375, 'Eetdag (sjabloon)', true) as template_id \gset
select public.copy_volunteer_event(:'template_id', current_date + 740, 'Eetdag 3', false) as copy2_id \gset
select pg_temp.expect('notes survive a template',
  (select prev_improvements from public.volunteer_event where id = :'copy2_id'), 'Meer volk aan de afwas');
reset role;

-- Meal orders: the treasurer sets the account; anyone with the link orders.
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into public.club_finance (club_id, iban) values ('10000000-0000-0000-0000-000000000001', 'BE00 0000 0000 0000');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
insert into public.event_menu_item (id, event_id, name, price_cents) values
  ('55000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', 'Spaghetti', 1400),
  ('55000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000001', 'Kind', 900);
insert into public.event_order_shift (id, event_id, label) values ('56000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', 'Middag');
update public.volunteer_event set orders_open = true where id = '50000000-0000-0000-0000-000000000001';
reset role;

-- (the token is in the order link; read it here as superuser)
select set_config('test.token', (select order_token::text from public.volunteer_event where id = '50000000-0000-0000-0000-000000000001'), false);
select pg_temp.act_as(null);
select pg_temp.expect('order form', (select (f ->> 'title') || '/' || jsonb_array_length(f -> 'items') || '/' || (f ->> 'iban')
  from public.order_form(current_setting('test.token')::uuid) f), 'Eetdag/2/BE00 0000 0000 0000');
select pg_temp.expect('order total', (select (r ->> 'total_cents') from public.place_order(current_setting('test.token')::uuid, 'Fam. Peeters', 'peeters@example.test', null,
  '56000000-0000-0000-0000-000000000001', '[{"item": "55000000-0000-0000-0000-000000000001", "quantity": 2}, {"item": "55000000-0000-0000-0000-000000000002", "quantity": 1}]', null) r), '3700');
do $$ begin
  perform public.place_order(current_setting('test.token')::uuid, 'X', null, null, null, '[{"item": "55000000-0000-0000-0000-000000000001", "quantity": 1}]', null);
  raise exception 'FAILED: order without shift';
exception when invalid_parameter_value then raise notice 'ok: shift needed';
end $$;
reset role;
select pg_temp.expect('confirmation mail', (select count(*)::text from public.guest_mail where to_email = 'peeters@example.test' and body like '%+++%'), '1');

select pg_temp.act_as('00000000-0000-0000-0000-000000000008');
select pg_temp.expect('player cannot read orders', (select (public.event_orders('50000000-0000-0000-0000-000000000001') is null)::text), 'true');
select pg_temp.expect('player sees no orders', (select count(*)::text from public.event_order), '0');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('coordinator totals', (select string_agg((t ->> 'item') || '=' || (t ->> 'quantity'), ',' order by t ->> 'item')
  from jsonb_array_elements(public.event_orders('50000000-0000-0000-0000-000000000001') -> 'totals') t), 'Kind=1,Spaghetti=2');
update public.event_order set paid_at = now();
select pg_temp.expect('marked paid', (select count(*)::text from public.event_order where paid_at is not null), '1');
reset role;

-- Reminders the evening before: none today (the event is in 10 days).
select pg_temp.expect('no reminders yet', public.queue_volunteer_reminders()::text, '0');
