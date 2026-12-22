-- Review of 2026-12-22, package 1: drafts on the agenda, shifts past midnight, fee reminders,
-- surveys after sending, e-mail addresses of staff. Runs after club_board_test.sql (same fixtures).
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

-- ===== A series of drafts on the agenda: one notification =====
insert into public.training (id, group_id, trainer_id, date) values
  ('d1000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', current_date + 20),
  ('d1000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', current_date + 27),
  ('d1000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', current_date + 34);
update public.training set series_id = 'd2000000-0000-0000-0000-000000000001' where id::text like 'd1000000%';
delete from public.notification where kind = 'training_planned';
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
do $$ begin
  perform public.plan_training('d1000000-0000-0000-0000-000000000001', true);
  raise exception 'FAILED: parent planned a training';
exception when insufficient_privilege then raise notice 'ok: parent cannot plan a training';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('three drafts on the agenda', public.plan_training('d1000000-0000-0000-0000-000000000001', true)::text, '3');
reset role;
select pg_temp.expect('all planned', (select count(*)::text from public.training where id::text like 'd1000000%' and status = 'planned'), '3');
select pg_temp.expect('one notification for the series',
  (select count(*)::text from public.notification where kind = 'training_planned' and user_id = '00000000-0000-0000-0000-000000000006'), '1');

-- ===== Shifts past midnight =====
do $$
declare v_event uuid := (select event_id from public.volunteer_slot limit 1);
begin
  insert into public.volunteer_slot (event_id, day, starts_at, ends_at) values (v_event, current_date + 3, '20:00', '01:00');
  raise notice 'ok: a shift may end after midnight';
  begin
    insert into public.volunteer_slot (event_id, day, starts_at, ends_at) values (v_event, current_date + 3, '20:00', '20:00');
    raise exception 'FAILED: empty shift';
  exception when check_violation then raise notice 'ok: start and end differ';
  end;
end $$;

-- ===== Fee reminders =====
insert into public.fee_plan (id, club_id, season, name, amount_cents)
values ('d3000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '2026-2027', 'Jeugd', 12550);
insert into public.member_fee (club_id, plan_id, player_id, amount_cents, reference)
values ('10000000-0000-0000-0000-000000000001', 'd3000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 12550, '+++999/0000/00001+++');
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
do $$ begin
  perform public.remind_fees('d3000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: parent sent reminders';
exception when insufficient_privilege then raise notice 'ok: only who keeps the money sends reminders';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('one open fee reminded', public.remind_fees('d3000000-0000-0000-0000-000000000001')::text, '1');
select pg_temp.expect('not twice in a week', public.remind_fees('d3000000-0000-0000-0000-000000000001')::text, '0');
reset role;
select pg_temp.expect('parent gets amount and reference',
  (select (payload ->> 'amount') || ' ' || (payload ->> 'reference') from public.notification
   where kind = 'fee_reminder' and user_id = '00000000-0000-0000-0000-000000000006'), '€ 125,50 +++999/0000/00001+++');
select pg_temp.expect('reminder by mail too', public.default_email('fee_reminder')::text, 'true');

-- ===== Surveys after sending =====
insert into public.survey (id, club_id, title, questions, anonymous)
values ('d4000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Zomer', '[{"q":"Tevreden?","type":"scale"}]', true);
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select public.send_survey('d4000000-0000-0000-0000-000000000001');
select public.edit_sent_survey('d4000000-0000-0000-0000-000000000001', 'Zomer 2027', null, current_date + 5);
select pg_temp.expect('title changed', (select title from public.survey where id = 'd4000000-0000-0000-0000-000000000001'), 'Zomer 2027');
select pg_temp.expect('reminder to who did not answer', (public.manage_survey('d4000000-0000-0000-0000-000000000001', 'remind') > 0)::text, 'true');
do $$ begin
  perform public.manage_survey('d4000000-0000-0000-0000-000000000001', 'remind');
  raise exception 'FAILED: reminded twice';
exception when invalid_parameter_value then raise notice 'ok: one reminder a day';
end $$;
select public.manage_survey('d4000000-0000-0000-0000-000000000001', 'close');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
do $$ begin
  perform public.answer_survey('d4000000-0000-0000-0000-000000000001', '[5]');
  raise exception 'FAILED: answered a closed survey';
exception when invalid_parameter_value then raise notice 'ok: closed is closed';
end $$;
do $$ begin
  perform public.manage_survey('d4000000-0000-0000-0000-000000000001', 'reopen');
  raise exception 'FAILED: parent reopened';
exception when insufficient_privilege then raise notice 'ok: only the club manages a survey';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select public.manage_survey('d4000000-0000-0000-0000-000000000001', 'reopen');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select public.answer_survey('d4000000-0000-0000-0000-000000000001', '[5]');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select public.manage_survey('d4000000-0000-0000-0000-000000000001', 'delete');
reset role;
select pg_temp.expect('survey and answers gone', (select count(*)::text from public.survey_answer where survey_id = 'd4000000-0000-0000-0000-000000000001'), '0');

-- ===== E-mail addresses of staff =====
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('colleague sees the address',
  (select count(email)::text from public.staff_emails(array['00000000-0000-0000-0000-000000000002']::uuid[])), '1');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent does not', (select count(*)::text from public.staff_emails(array['00000000-0000-0000-0000-000000000002']::uuid[])), '0');
select pg_temp.expect('but sees a name', (select (display_name <> '')::text from public.profile where id = '00000000-0000-0000-0000-000000000002'), 'true');
reset role;

\echo 'Small improvements tests passed.'
