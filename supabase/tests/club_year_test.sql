-- The club year: fixed dates, duties, attest for the health insurance fund, planned mailings, till.
-- Runs after federation_rules_test.sql. Uses own people and an own club.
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

insert into auth.users (id, email) values
  ('cc000000-0000-0000-0000-000000000001', 'chair@year.test'), ('cc000000-0000-0000-0000-000000000002', 'treasurer@year.test'),
  ('cc000000-0000-0000-0000-000000000003', 'member@year.test'), ('cc000000-0000-0000-0000-000000000004', 'parent@year.test'),
  ('cc000000-0000-0000-0000-000000000005', 'other@year.test');
insert into public.club (id, name, city, province_id)
select 'cc100000-0000-0000-0000-000000000001', 'TTC Jaar', 'Genk', p.id
from public.province p join public.wing w on w.id = p.wing_id where w.code = 'VTTL' order by p.name limit 1;
insert into public.club (id, name, province_id)
select 'cc100000-0000-0000-0000-000000000002', 'TTC Autre', p.id
from public.province p join public.wing w on w.id = p.wing_id where w.code = 'AFTT' order by p.name limit 1;
insert into public.player (id, club_id, user_id, first_name, last_name, birth_date, member_status) values
  ('cc200000-0000-0000-0000-000000000001', 'cc100000-0000-0000-0000-000000000001', 'cc000000-0000-0000-0000-000000000003', 'Lid', 'Een', '1990-01-01', 'competition'),
  ('cc200000-0000-0000-0000-000000000002', 'cc100000-0000-0000-0000-000000000001', null, 'Kind', 'Twee', '2016-01-01', 'reserve');
insert into public.parent_child (parent_id, player_id) values ('cc000000-0000-0000-0000-000000000004', 'cc200000-0000-0000-0000-000000000002');
insert into public.club_function (club_id, user_id, function) values
  ('cc100000-0000-0000-0000-000000000001', 'cc000000-0000-0000-0000-000000000001', 'chair'),
  ('cc100000-0000-0000-0000-000000000001', 'cc000000-0000-0000-0000-000000000002', 'treasurer'),
  ('cc100000-0000-0000-0000-000000000002', 'cc000000-0000-0000-0000-000000000005', 'secretary');

-- 1. Fixed dates: the board hears of it beforehand, once -----------------------------------------
-- Every date a hundred days away, then the two of the test closer by.
update public.federation_date set month = extract(month from public.brussels_today() + 100), day = least(28, extract(day from public.brussels_today() + 100)), notified_for = null;
select public.queue_federation_dates();
select pg_temp.expect('nothing while the date is far away', (select count(*)::text from public.notification where kind = 'federation_date'), '0');
update public.federation_date set month = extract(month from public.brussels_today() + 5), day = extract(day from public.brussels_today() + 5)
  where key in ('resign_close', 'strength_list') and to_char(public.brussels_today() + 5, 'MM-DD') <> '02-29';
select public.queue_federation_dates();
select pg_temp.expect('the board of a VTTL club gets both dates', (select string_agg(payload ->> 'key', ',' order by payload ->> 'key') from public.notification
  where kind = 'federation_date' and user_id = 'cc000000-0000-0000-0000-000000000001'), 'resign_close,strength_list');
select pg_temp.expect('a club of the AFTT only the national one', (select string_agg(payload ->> 'key', ',') from public.notification
  where kind = 'federation_date' and user_id = 'cc000000-0000-0000-0000-000000000005'), 'strength_list');
select public.queue_federation_dates();
select pg_temp.expect('the next day not again', (select count(*)::text from public.notification
  where kind = 'federation_date' and user_id = 'cc000000-0000-0000-0000-000000000001'), '2');
select pg_temp.expect('sent by e-mail too', public.default_email('federation_date')::text, 'true');
select pg_temp.act_as('cc000000-0000-0000-0000-000000000001');
select pg_temp.expect('a club reads the dates', (select count(*)::text from public.federation_date), '8');
update public.federation_date set days_before = 1 where key = 'strength_list';
select pg_temp.expect('only the admin changes them', (select days_before::text from public.federation_date where key = 'strength_list'), '14');
reset role;

-- 2. Duties -----------------------------------------------------------------------------------------
select pg_temp.expect('a new chair is noted as a change', (select count(*)::text from public.club_board_change where club_id = 'cc100000-0000-0000-0000-000000000001'), '1');
select pg_temp.act_as('cc000000-0000-0000-0000-000000000001');
insert into public.club_check (club_id, season, item, note) values ('cc100000-0000-0000-0000-000000000001', 2026, 'first_aid', 'pleisters');
select pg_temp.expect('the chair ticks a duty', (select done_by::text from public.club_check), 'cc000000-0000-0000-0000-000000000001');
select pg_temp.act_as('cc000000-0000-0000-0000-000000000002');
select pg_temp.expect('the treasurer reads the list', (select count(*)::text from public.club_check), '1');
do $$ begin
  insert into public.club_check (club_id, season, item) values ('cc100000-0000-0000-0000-000000000001', 2026, 'phone');
  raise exception 'FAILED: treasurer ticked a duty';
exception when insufficient_privilege then raise notice 'ok: the treasurer does not tick'; end $$;
select pg_temp.act_as('cc000000-0000-0000-0000-000000000003');
select pg_temp.expect('a member does not see the list', (select count(*)::text from public.club_check), '0');
reset role;
insert into public.club (id, name, province_id) select 'cc100000-0000-0000-0000-000000000003', 'Weg', province_id from public.club where id = 'cc100000-0000-0000-0000-000000000001';
insert into public.club_function (club_id, user_id, function) values ('cc100000-0000-0000-0000-000000000003', 'cc000000-0000-0000-0000-000000000001', 'chair');
delete from public.club where id = 'cc100000-0000-0000-0000-000000000003';
select pg_temp.expect('a club can still be removed', (select count(*)::text from public.club_board_change where club_id = 'cc100000-0000-0000-0000-000000000003'), '0');

-- 3. Attest: only after paying, only for the own family ---------------------------------------------
insert into public.fee_plan (id, club_id, season, name, amount_cents) values ('cc300000-0000-0000-0000-000000000001', 'cc100000-0000-0000-0000-000000000001', '2026-2027', 'Jeugd', 9000);
insert into public.member_fee (id, club_id, plan_id, player_id, amount_cents) values
  ('cc400000-0000-0000-0000-000000000001', 'cc100000-0000-0000-0000-000000000001', 'cc300000-0000-0000-0000-000000000001', 'cc200000-0000-0000-0000-000000000002', 9000);
select pg_temp.act_as('cc000000-0000-0000-0000-000000000002');
insert into public.club_attest (club_id, signer_name, signature) values ('cc100000-0000-0000-0000-000000000001', 'Penning Meester', 'data:image/png;base64,AAAA');
do $$ begin
  update public.club_attest set stamp = 'https://elders.example/x.png';
  raise exception 'FAILED: a stamp that is no picture';
exception when check_violation then raise notice 'ok: a stamp is a picture'; end $$;
select pg_temp.act_as('cc000000-0000-0000-0000-000000000004');
select pg_temp.expect('no attest before the fee is paid', public.fee_attest('cc400000-0000-0000-0000-000000000001') ->> 'player', null);
select pg_temp.expect('nor a link to it', (select attest::text from public.my_fees()), 'false');
select pg_temp.expect('the signature itself is not readable', (select count(*)::text from public.club_attest), '0');
select pg_temp.act_as('cc000000-0000-0000-0000-000000000002');
update public.member_fee set paid_at = current_date where id = 'cc400000-0000-0000-0000-000000000001';
select pg_temp.act_as('cc000000-0000-0000-0000-000000000004');
select pg_temp.expect('the parent opens it once it is paid', public.fee_attest('cc400000-0000-0000-0000-000000000001') ->> 'player', 'Kind Twee');
select pg_temp.expect('with the signature', public.fee_attest('cc400000-0000-0000-0000-000000000001') ->> 'signature', 'data:image/png;base64,AAAA');
select pg_temp.expect('and a link in the list', (select attest::text from public.my_fees()), 'true');
select pg_temp.act_as('cc000000-0000-0000-0000-000000000003');
select pg_temp.expect('another member does not', public.fee_attest('cc400000-0000-0000-0000-000000000001') ->> 'player', null);
reset role;

-- 4. Mailings: planned, to a status, with a saved group ----------------------------------------------
select pg_temp.act_as('cc000000-0000-0000-0000-000000000001');
insert into public.club_mailing_group (club_id, name, statuses) values ('cc100000-0000-0000-0000-000000000001', 'Reserve', '{reserve}');
select pg_temp.expect('a saved group counts its people', (select people::text from public.club_mailing_groups('cc100000-0000-0000-0000-000000000001')), '1');
insert into public.club_mailing (id, club_id, subject, body, statuses) values ('cc500000-0000-0000-0000-000000000001', 'cc100000-0000-0000-0000-000000000001', 'Later', 'Tekst', '{reserve}');
select public.plan_club_mailing('cc500000-0000-0000-0000-000000000001', (now() at time zone 'Europe/Brussels')::timestamp + interval '2 hours');
select pg_temp.expect('planned on Belgian time', (select (send_at between now() + interval '119 minutes' and now() + interval '121 minutes')::text from public.club_mailing where id = 'cc500000-0000-0000-0000-000000000001'), 'true');
do $$ begin
  perform public.plan_club_mailing('cc500000-0000-0000-0000-000000000001', '2020-01-01 09:00');
  raise exception 'FAILED: planned in the past';
exception when invalid_parameter_value then raise notice 'ok: not in the past'; end $$;
reset role;
select public.send_planned_mailings();
select pg_temp.expect('not sent before its time', (select sent_at::text from public.club_mailing where id = 'cc500000-0000-0000-0000-000000000001'), null);
update public.club_mailing set send_at = now() - interval '1 minute' where id = 'cc500000-0000-0000-0000-000000000001';
select public.send_planned_mailings();
select public.send_planned_mailings();
select pg_temp.expect('sent once, to the parent of the reserve player', (select string_agg(user_id::text, ',') from public.notification where kind = 'club_mailing' and payload ->> 'event' = 'Later'), 'cc000000-0000-0000-0000-000000000004');
select pg_temp.act_as('cc000000-0000-0000-0000-000000000002');
do $$ begin
  perform public.plan_club_mailing('cc500000-0000-0000-0000-000000000001', now()::timestamp + interval '1 day');
  raise exception 'FAILED: treasurer planned a mailing';
exception when insufficient_privilege then raise notice 'ok: only the club plans'; end $$;
select pg_temp.expect('others get no groups', (select count(*)::text from public.club_mailing_groups('cc100000-0000-0000-0000-000000000001')), '0');

-- 5. The till ----------------------------------------------------------------------------------------
insert into public.fin_category (id, org_type, org_id, name, kind) values ('cc600000-0000-0000-0000-000000000001', 'club', 'cc100000-0000-0000-0000-000000000001', 'Bar', 'income');
select public.add_till_count('club', 'cc100000-0000-0000-0000-000000000001', current_date, '{"2000": 3, "50": 5}', 5000, 4000, 'Kassatelling', '', 'cc600000-0000-0000-0000-000000000001');
select pg_temp.expect('the takings go to the cash journal', (select kind || ' ' || amount_cents || ' ' || account from public.fin_entry where org_id = 'cc100000-0000-0000-0000-000000000001'), 'income 1250 cash');
select pg_temp.expect('and what stays in the till', (select counted_cents || ' ' || left_cents from public.till_count), '6250 4000');
select public.add_till_count('club', 'cc100000-0000-0000-0000-000000000001', current_date, '{"2000": 1}', 4000, null, 'Kassatelling', null, 'cc600000-0000-0000-0000-000000000001');
select pg_temp.expect('a shortage is an expense without the bar category', (select kind || ' ' || amount_cents || ' ' || coalesce(category_id::text, '-') from public.fin_entry
  where org_id = 'cc100000-0000-0000-0000-000000000001' and kind = 'expense'), 'expense 2000 -');
do $$ begin
  perform public.add_till_count('club', 'cc100000-0000-0000-0000-000000000001', current_date, '{"3": 1}', 0, 0, 'x');
  raise exception 'FAILED: a coin of 3 cent';
exception when invalid_parameter_value then raise notice 'ok: only real coins'; end $$;
delete from public.fin_entry where org_id = 'cc100000-0000-0000-0000-000000000001' and kind = 'expense';
select pg_temp.expect('removing the entry removes the count', (select count(*)::text from public.till_count), '1');
select pg_temp.act_as('cc000000-0000-0000-0000-000000000003');
select pg_temp.expect('a member does not see the till', (select count(*)::text from public.till_count), '0');
do $$ begin
  perform public.add_till_count('club', 'cc100000-0000-0000-0000-000000000001', current_date, '{"2000": 1}', 0, 0, 'x');
  raise exception 'FAILED: a member booked a till';
exception when insufficient_privilege then raise notice 'ok: a member does not count the till'; end $$;
reset role;

-- The tests after this one start without these people.
delete from public.till_count where org_id = 'cc100000-0000-0000-0000-000000000001';
delete from public.fin_entry where org_id = 'cc100000-0000-0000-0000-000000000001';
delete from public.fin_category where org_id = 'cc100000-0000-0000-0000-000000000001';
delete from public.player where club_id = 'cc100000-0000-0000-0000-000000000001';
delete from public.club where id::text like 'cc1%';
delete from auth.users where id::text like 'cc0%';
