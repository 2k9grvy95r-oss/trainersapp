-- Package 2: "ik kom", physical tests, self-evaluation, lifts, polls, e-mail addresses.
-- Fixtures of access_test.sql: group 1 (club 1), trainer ...02, parent ...06 of player ...01.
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
-- Runs a statement that must be refused with this code.
create function pg_temp.refused(label text, stmt text, code text) returns void language plpgsql as $$
begin
  execute stmt;
  raise exception 'FAILED: % (was allowed)', label;
exception when others then
  if sqlstate <> code then raise exception 'FAILED: % (% %)', label, sqlstate, sqlerrm; end if;
  raise notice 'ok: %', label;
end $$;

insert into public.training (id, group_id, trainer_id, date, start_time, status) values
  ('e1000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', current_date + 1, '18:00', 'planned'),
  ('e1000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', current_date - 1, '18:00', 'given');
delete from public.absence where player_id = '20000000-0000-0000-0000-000000000001';
delete from public.notification;

-- ===== Ik kom / ik kom niet =====
select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
select pg_temp.refused('stranger cannot answer', $$select public.answer_training('e1000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', true)$$, '42501');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('trainer reminds', (public.remind_rsvp('e1000000-0000-0000-0000-000000000001') > 0)::text, 'true');
select pg_temp.refused('once a day', $$select public.remind_rsvp('e1000000-0000-0000-0000-000000000001')$$, '22023');
select public.set_group_rsvp_reminder('30000000-0000-0000-0000-000000000001', true);
reset role;
select pg_temp.expect('parent was asked', (select count(*)::text from public.notification where kind = 'training_rsvp' and user_id = '00000000-0000-0000-0000-000000000006'), '1');
select pg_temp.expect('no automatic reminder right after one by hand', public.queue_rsvp_reminders()::text, '0');
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select public.answer_training('e1000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', false);
select public.answer_training('e1000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', false);
select pg_temp.refused('not for a past training', $$select public.answer_training('e1000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', true)$$, '22023');
select pg_temp.refused('not straight into the table', $$insert into public.training_rsvp values ('e1000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', true)$$, '42501');
reset role;
select pg_temp.expect('trainer hears the no once', (select count(*)::text from public.notification where kind = 'absence' and user_id = '00000000-0000-0000-0000-000000000002'), '1');
update public.training set rsvp_reminded_at = null where id = 'e1000000-0000-0000-0000-000000000001';
delete from public.notification where kind = 'training_rsvp';
select public.queue_rsvp_reminders();
select pg_temp.expect('who answered is left alone', (select count(*)::text from public.notification where kind = 'training_rsvp' and user_id = '00000000-0000-0000-0000-000000000006'
  and payload ->> 'player' = public.player_name('20000000-0000-0000-0000-000000000001')), '0');
update public.training set date = current_date + 2 where id = 'e1000000-0000-0000-0000-000000000001';
select pg_temp.expect('another day clears the answers', (select count(*)::text from public.training_rsvp), '0');

-- ===== Physical tests =====
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
insert into public.fitness_result (player_id, test_id, value) select '20000000-0000-0000-0000-000000000001', id, 3.85 from public.fitness_test where code = 'sprint_20m';
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent sees the result', (select value::text from public.fitness_result), '3.85');
select pg_temp.refused('parent cannot add', $$insert into public.fitness_result (player_id, test_id, value) select '20000000-0000-0000-0000-000000000001', id, 1 from public.fitness_test where code = 'plank'$$, '42501');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
select pg_temp.expect('other club sees nothing', (select count(*)::text from public.fitness_result), '0');
reset role;

-- ===== Self-evaluation =====
update public.player set user_id = null where id = '20000000-0000-0000-0000-000000000001';
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('one training to look back on', (select count(*)::text from public.self_rating_open('20000000-0000-0000-0000-000000000001') where training_id = 'e1000000-0000-0000-0000-000000000002'), '1');
select public.save_self_rating('e1000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', 4, null, 5, null, ' Goed gewerkt ');
select pg_temp.refused('stars needed', $$select public.save_self_rating('e1000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', null, null, null, null, 'x')$$, '22023');
select pg_temp.expect('average of the player', (select self_avg::text || '/' || self_count from public.self_vs_trainer('20000000-0000-0000-0000-000000000001') where aspect = 'technique'), '4.0/1');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('trainer reads it', (select note from public.self_rating), 'Goed gewerkt');
select pg_temp.refused('trainer cannot write it', $$select public.save_self_rating('e1000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', 1, 1, 1, 1, null)$$, '42501');
reset role;

-- ===== Lifts =====
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select public.add_ride('e1000000-0000-0000-0000-000000000001', null, 'offer', 1, 'Kerkplein 17u30', null);
reset role;
select set_config('test.ride', (select id::text from public.ride limit 1), false);
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select public.reply_ride(current_setting('test.ride')::uuid, true, '20000000-0000-0000-0000-000000000001');
select pg_temp.expect('rides along', (select public.ride_board('e1000000-0000-0000-0000-000000000001', null) -> 'rides' -> 0 ->> 'joined'), 'true');
select pg_temp.refused('only the driver removes it', format('select public.remove_ride(%L)', current_setting('test.ride')), '42501');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
select pg_temp.expect('stranger sees no rides', public.ride_board('e1000000-0000-0000-0000-000000000001', null)::text, null);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.refused('one seat is one seat', format('select public.reply_ride(%L, true, null)', current_setting('test.ride')), '22023');
reset role;
select pg_temp.expect('driver hears who comes along', (select payload ->> 'status' from public.notification where kind = 'ride' and user_id = '00000000-0000-0000-0000-000000000002'), 'join');
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select public.remove_ride(current_setting('test.ride')::uuid);
reset role;
select pg_temp.expect('passenger hears it is off', (select payload ->> 'status' from public.notification where kind = 'ride' and user_id = '00000000-0000-0000-0000-000000000006'), 'gone');

-- ===== Polls =====
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select set_config('test.channel', public.group_channel('30000000-0000-0000-0000-000000000001')::text, false);
select set_config('test.poll', public.create_poll(current_setting('test.channel')::uuid, 'Welke dag?', array['Zaterdag', ' ', 'Zondag'], false)::text, false);
select public.vote_poll(current_setting('test.poll')::uuid, array[1]);
select public.vote_poll(current_setting('test.poll')::uuid, array[2]);
select pg_temp.refused('one answer', format('select public.vote_poll(%L, array[1, 2])', current_setting('test.poll')), '22023');
select pg_temp.refused('known answers only', format('select public.vote_poll(%L, array[3])', current_setting('test.poll')), '22023');
select pg_temp.expect('the last vote counts', (select x ->> 'counts' from jsonb_array_elements(public.chat_polls(current_setting('test.channel')::uuid)) x where x ->> 'id' = current_setting('test.poll')), '[0, 1]');
select pg_temp.expect('poll stands in the chat', (select count(*)::text from public.chat_message where poll_id = current_setting('test.poll')::uuid), '1');
select pg_temp.refused('votes are not readable', 'select * from public.chat_poll_vote', '42501');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
select pg_temp.refused('outsider cannot vote', format('select public.vote_poll(%L, array[1])', current_setting('test.poll')), '42501');
select pg_temp.expect('outsider sees no polls', public.chat_polls(current_setting('test.channel')::uuid)::text, null);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select public.close_poll(current_setting('test.poll')::uuid);
select pg_temp.refused('closed is closed', format('select public.vote_poll(%L, array[1])', current_setting('test.poll')), '22023');

-- ===== E-mail addresses =====
select pg_temp.refused('the address is no longer readable', 'select email from public.profile', '42501');
select pg_temp.expect('names still are', (select (count(display_name) > 0)::text from public.profile), 'true');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('export holds the new data', (public.personal_data_export('20000000-0000-0000-0000-000000000001') ?& array['fysieke_testen', 'zelfbeoordelingen', 'aanwezigheid_doorgegeven', 'meerijden'])::text, 'true');
reset role;

\echo 'Training and players tests passed.'
