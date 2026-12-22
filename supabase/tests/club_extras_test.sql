-- Package 4 of the review: action reminders, "Lid geworden" and part payments.
begin;
create function pg_temp.expect(p_what text, p_got text, p_want text) returns void language plpgsql as $$
begin
  if p_got is distinct from p_want then raise exception '%: got %, expected %', p_what, p_got, p_want; end if;
end $$;
create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  set local role authenticated;
end $$;
insert into auth.users (id, email) values ('0d000000-0000-0000-0000-000000000001', 'manager4@test.be'), ('0d000000-0000-0000-0000-000000000002', 'stranger4@test.be');
insert into public.club (id, name, province_id) select '0d100000-0000-0000-0000-000000000001', 'Extra club', id from public.province order by id limit 1;
insert into public.role_assignment (user_id, role, club_id) values ('0d000000-0000-0000-0000-000000000001', 'club_manager', '0d100000-0000-0000-0000-000000000001');
insert into public.club_function (club_id, user_id, function) values
  ('0d100000-0000-0000-0000-000000000001', '0d000000-0000-0000-0000-000000000001', 'treasurer'),
  ('0d100000-0000-0000-0000-000000000001', '0d000000-0000-0000-0000-000000000001', 'secretary');

-- Action reminders
select pg_temp.act_as('0d000000-0000-0000-0000-000000000001');
insert into public.board_action (org_type, org_id, title, due_date, owner_user_id)
values ('club', '0d100000-0000-0000-0000-000000000001', 'Zaal boeken', public.brussels_today() + 2, '0d000000-0000-0000-0000-000000000001');
do $$
begin
  insert into public.board_action (org_type, org_id, title, owner_user_id) values ('club', '0d100000-0000-0000-0000-000000000001', 'X', '0d000000-0000-0000-0000-000000000002');
  raise exception 'owner outside the board accepted';
exception when sqlstate '22023' then null;
end $$;
reset role;
select pg_temp.expect('owner has a name', (select (owner is not null)::text from public.board_action where title = 'Zaal boeken'), 'true');
select pg_temp.expect('first reminder', public.queue_action_reminders()::text, '1');
select pg_temp.expect('not twice', public.queue_action_reminders()::text, '0');
update public.board_action set due_date = public.brussels_today() - 1 where title = 'Zaal boeken';
select pg_temp.expect('reminder once late', public.queue_action_reminders()::text, '1');
select pg_temp.expect('late only once', public.queue_action_reminders()::text, '0');

-- "Lid geworden"
insert into public.member_application (id, club_id, first_name, last_name, birth_year, email) values
  ('0d200000-0000-0000-0000-000000000001', '0d100000-0000-0000-0000-000000000001', 'Nina', 'Nieuw', 2015, 'ouder4@test.be'),
  ('0d200000-0000-0000-0000-000000000002', '0d100000-0000-0000-0000-000000000001', 'Nina', 'Nieuw', 2015, 'ouder4@test.be');
select pg_temp.act_as('0d000000-0000-0000-0000-000000000002');
do $$
begin
  perform public.accept_application('0d200000-0000-0000-0000-000000000001', null, null, null, true);
  raise exception 'stranger accepted an application';
exception when insufficient_privilege then null;
end $$;
reset role;
select pg_temp.act_as('0d000000-0000-0000-0000-000000000001');
select pg_temp.expect('member created', public.accept_application('0d200000-0000-0000-0000-000000000001', '2015-04-05', 'Mia', 'Mama', true), 'created');
select pg_temp.expect('second time', public.accept_application('0d200000-0000-0000-0000-000000000001', null, null, null, true), 'exists');
select pg_temp.expect('same person linked', public.accept_application('0d200000-0000-0000-0000-000000000002', null, 'Mia', 'Mama', false), 'linked');
reset role;
select pg_temp.expect('one player', (select count(*)::text from public.player where last_name = 'Nieuw' and club_id = '0d100000-0000-0000-0000-000000000001'), '1');
select pg_temp.expect('one parent, address not used as own login', (select count(*) || ' ' || count(p.login_email) from public.guardian g join public.player p on p.id = g.player_id where g.email = 'ouder4@test.be'), '1 0');
select pg_temp.expect('one welcome mail', (select count(*)::text from public.guest_mail where to_email = 'ouder4@test.be'), '1');

-- Part payments: clothing
insert into public.apparel_project (id, club_id, title) values ('0d300000-0000-0000-0000-000000000001', '0d100000-0000-0000-0000-000000000001', 'Truitjes');
insert into public.apparel_order (id, project_id, player_id, total_cents)
select '0d400000-0000-0000-0000-000000000001', '0d300000-0000-0000-0000-000000000001', id, 5000 from public.player where last_name = 'Nieuw' and club_id = '0d100000-0000-0000-0000-000000000001';
create function pg_temp.paid() returns text language sql security definer as
  $$ select paid_cents || ' ' || paid_hand_cents || ' ' || (paid_at is not null) from public.apparel_order where id = '0d400000-0000-0000-0000-000000000001' $$;
create function pg_temp.pay(p_cents int, p_who text) returns text language plpgsql as $$
begin
  return public.import_bank_lines('club', '0d100000-0000-0000-0000-000000000001',
    jsonb_build_array(jsonb_build_object('date', '2026-12-01', 'amount_cents', p_cents, 'counterparty', p_who,
      'message', (select reference from public.apparel_order where id = '0d400000-0000-0000-0000-000000000001')))) ->> 'matched';
end $$;
select pg_temp.act_as('0d000000-0000-0000-0000-000000000001');
select pg_temp.expect('part by bank', pg_temp.pay(2000, 'A'), '1');
select pg_temp.expect('not fully paid', pg_temp.paid(), '2000 0 false');
update public.apparel_order set paid_hand_cents = 1000 where id = '0d400000-0000-0000-0000-000000000001';
select pg_temp.expect('part by hand', pg_temp.paid(), '3000 1000 false');
update public.apparel_order set paid_at = public.brussels_today() where id = '0d400000-0000-0000-0000-000000000001';
select pg_temp.expect('ticked', pg_temp.paid(), '5000 3000 true');
select pg_temp.expect('the rest by bank replaces the tick', pg_temp.pay(3000, 'B'), '1');
select pg_temp.expect('all in the journal', pg_temp.paid(), '5000 0 true');
select pg_temp.expect('a third payment stays to book', pg_temp.pay(700, 'C'), '0');
delete from public.fin_entry where apparel_order_id = '0d400000-0000-0000-0000-000000000001' and amount_cents = 3000;
select pg_temp.expect('booking removed', pg_temp.paid(), '2000 0 false');
select pg_temp.expect('line to book again', (select status from public.bank_line where amount_cents = 3000 and org_id = '0d100000-0000-0000-0000-000000000001'), 'open');
reset role;

-- Part payments: a camp that gets a higher price
insert into public.camp (id, org_kind, org_id, title, starts_on, ends_on, price_cents)
values ('0d500000-0000-0000-0000-000000000001', 'club', '0d100000-0000-0000-0000-000000000001', 'Kamp', current_date + 9, current_date + 10, 1000);
insert into public.camp_participant (camp_id, player_id, status)
select '0d500000-0000-0000-0000-000000000001', id, 'registered' from public.player where last_name = 'Nieuw' and club_id = '0d100000-0000-0000-0000-000000000001';
select pg_temp.act_as('0d000000-0000-0000-0000-000000000001');
update public.camp_participant set paid_at = public.brussels_today() where camp_id = '0d500000-0000-0000-0000-000000000001';
select pg_temp.expect('camp paid', (select paid_cents || ' ' || (paid_at is not null) from public.camp_participants('0d500000-0000-0000-0000-000000000001')), '1000 true');
update public.camp set price_cents = 1500 where id = '0d500000-0000-0000-0000-000000000001';
select pg_temp.expect('price went up', (select paid_cents || ' ' || (paid_at is not null) from public.camp_participants('0d500000-0000-0000-0000-000000000001')), '1000 false');
reset role;
rollback;
\echo 'Club extras tests passed.'
