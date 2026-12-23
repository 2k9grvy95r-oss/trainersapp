-- Tournaments of a province/wing, helpers with a link and the umpire who enters a result.
-- Runs after hats_test.sql.
\set ON_ERROR_STOP on
create function pg_temp.act_as(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false);
  perform set_config('request.headers', '{"x-profile":"-","x-hats":"1"}', false);
  execute 'set role ' || case when p is null then 'anon' else 'authenticated' end;
end $$;
create function pg_temp.expect(label text, actual text, expected text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FAILED: % (got %, expected %)', label, actual, expected; end if;
  raise notice 'ok: %', label;
end $$;
create function pg_temp.try(q text) returns text language plpgsql as $$
begin execute q; return 'ok'; exception when others then return sqlstate; end $$;
create function pg_temp.up(t text, r jsonb) returns jsonb language sql as $$ select jsonb_build_object('t', t, 'op', 'upsert', 'row', r) $$;

\set lead '00000000-0000-0000-0000-00000000ab01'
\set boss '00000000-0000-0000-0000-00000000ab02'
\set ump  '00000000-0000-0000-0000-00000000ab03'
\set oth  '00000000-0000-0000-0000-00000000ab04'
insert into auth.users (id, email) values (:'lead', 'prov-lead@test'), (:'boss', 'prov-boss@test'), (:'ump', 'umpire@test'), (:'oth', 'other@test');
insert into public.role_assignment (user_id, role, province_id) select :'boss', 'provincial_manager', id from public.province where code = 'LIM';
insert into public.player (club_id, user_id, first_name, last_name, member_number) values
  ('10000000-0000-0000-0000-000000000001', :'ump', 'Uma', 'Umpire', 'M900'), ('10000000-0000-0000-0000-000000000001', :'oth', 'Otto', 'Other', 'M901');
select set_config('test.prov', (select id::text from public.province where code = 'LIM'), false);

-- 1. The province gives the task and organises.
select pg_temp.act_as(:'boss');
select public.set_place_tasks('province', current_setting('test.prov')::uuid, null, 'prov-lead@test', '{tournament_leader}');
select pg_temp.act_as(:'lead');
select pg_temp.expect('the leader organises for the province only', (select string_agg(org_type || ':' || name, ',') from public.my_tournament_orgs()), 'province:Limburg');
select set_config('test.t', public.tournament_create_for('province', current_setting('test.prov')::uuid, 'PK Limburg', '{"date_from":"2030-01-10"}')::text, false);
select pg_temp.expect('... not for a club', pg_temp.try($q$ select public.tournament_create_for('club', '10000000-0000-0000-0000-000000000001', 'X') $q$), '42501');
select pg_temp.expect('... and gets no other right in the province', public.can_lead_province(current_setting('test.prov')::uuid)::text, 'false');
\set s1 '20000000-0000-0000-0000-000000000001'
\set e1 '20000000-0000-0000-0000-0000000000e1'
\set e2 '20000000-0000-0000-0000-0000000000e2'
\set e3 '20000000-0000-0000-0000-0000000000e3'
\set m1 '20000000-0000-0000-0000-0000000000a1'
\set m2 '20000000-0000-0000-0000-0000000000a2'
\set m3 '20000000-0000-0000-0000-0000000000a3'
select public.tournament_apply(current_setting('test.t')::uuid, 0, jsonb_build_array(
  pg_temp.up('tournament', jsonb_build_object('tables', 4, 'org_type', 'club', 'org_id', '10000000-0000-0000-0000-000000000001')),
  pg_temp.up('tournament_series', jsonb_build_object('id', :'s1', 'name', 'A', 'stage', 'groups')),
  pg_temp.up('tournament_entry', jsonb_build_object('id', :'e1', 'series_id', :'s1', 'last_name', 'Een', 'member_id', 'M1')),
  pg_temp.up('tournament_entry', jsonb_build_object('id', :'e2', 'series_id', :'s1', 'last_name', 'Twee', 'member_id', 'M901')),
  pg_temp.up('tournament_entry', jsonb_build_object('id', :'e3', 'series_id', :'s1', 'last_name', 'Umpire', 'member_id', 'M900')),
  pg_temp.up('tournament_match', jsonb_build_object('id', :'m1', 'series_id', :'s1', 'number', 1, 'player1_id', :'e1', 'player2_id', :'e2', 'umpire_entry_id', :'e3', 'status', 'playing', 'table_no', 2)),
  pg_temp.up('tournament_match', jsonb_build_object('id', :'m2', 'series_id', :'s1', 'number', 2, 'player1_id', :'e1', 'player2_id', :'e3', 'status', 'done', 'winner_id', :'e1')),
  pg_temp.up('tournament_match', jsonb_build_object('id', :'m3', 'series_id', :'s1', 'number', 3, 'player1_id', :'e2', 'player2_id', :'e3', 'status', 'ready'))));
select pg_temp.expect('the organiser cannot be changed by saving', (select org_type from public.tournament where id = current_setting('test.t')::uuid), 'province');
insert into public.tournament_helper (tournament_id, name, valid_until) values (current_setting('test.t')::uuid, 'Hilde', current_date + 1), (current_setting('test.t')::uuid, 'Oud', current_date - 2);
select set_config('test.h', (select token from public.tournament_helper where name = 'Hilde'), false), set_config('test.old', (select token from public.tournament_helper where name = 'Oud'), false);

-- 2. The umpire and the players.
select pg_temp.act_as(:'ump');
select pg_temp.expect('the player sees the tournament and the match to umpire', (select name || ':' || (umpiring->>'match_id') || ':' || coalesce(playing::text, '-') from public.my_tournaments()), 'PK Limburg:' || :'m1' || ':-');
select pg_temp.expect('no member numbers', (select count(*)::text from jsonb_array_elements(public.tournament_umpire_state(:'m1')->'entries') e where e->>'member_id' is not null), '0');
select pg_temp.expect('no access as organiser', pg_temp.try($q$ select public.tournament_state(current_setting('test.t')::uuid) $q$), '42501');
select pg_temp.expect('not another result', pg_temp.try(format($q$ select public.tournament_umpire_apply(%L, 1, %L) $q$, :'m1',
  jsonb_build_array(pg_temp.up('tournament_match', jsonb_build_object('id', :'m2', 'winner_id', :'e3', 'status', 'done'))))), '42501');
select pg_temp.expect('... nor a player', pg_temp.try(format($q$ select public.tournament_umpire_apply(%L, 1, %L) $q$, :'m1',
  jsonb_build_array(pg_temp.up('tournament_entry', jsonb_build_object('id', :'e1', 'last_name', 'X'))))), '42501');
select pg_temp.act_as(:'oth');
select pg_temp.expect('a player of the match is not its umpire', pg_temp.try(format($q$ select public.tournament_umpire_state(%L) $q$, :'m1')), '42501');
select pg_temp.expect('the player sees the table, also when the series is not published', (select playing->>'table' from public.my_tournaments()), '2');
reset role;
update public.tournament set date_from = current_date - 30 where id = current_setting('test.t')::uuid;
select pg_temp.act_as(:'oth');
select pg_temp.expect('an old tournament is gone', (select count(*)::text from public.my_tournaments()), '0');
reset role;
update public.tournament_match set called_at = now() where id = :'m1';
select pg_temp.act_as(:'oth');
select pg_temp.expect('... but not while called to a table', (select playing->>'table' from public.my_tournaments()), '2');
reset role;
update public.tournament set date_from = '2030-01-10' where id = current_setting('test.t')::uuid;
select pg_temp.act_as(:'ump');
select pg_temp.expect('the umpire saves the result', public.tournament_umpire_apply(:'m1', 1, jsonb_build_array(pg_temp.up('tournament_match',
  jsonb_build_object('id', :'m1', 'series_id', :'s1', 'number', 1, 'status', 'done', 'winner_id', :'e1', 'sets', '[[11,5],[11,5],[11,5]]'::jsonb))))::text, '2');
select pg_temp.expect('... once', pg_temp.try(format($q$ select public.tournament_umpire_state(%L) $q$, :'m1')), '42501');

-- 3. The helper, without login.
select pg_temp.act_as(null);
select pg_temp.expect('the link opens the tournament', public.tournament_helper_state(current_setting('test.h'))->>'helper', 'Hilde');
select pg_temp.expect('an old link does not', pg_temp.try($q$ select public.tournament_helper_state(current_setting('test.old')) $q$), '42501');
select pg_temp.expect('nor a guess', pg_temp.try($q$ select public.tournament_helper_state('x') $q$), '42501');
select pg_temp.expect('the helper saves a result', public.tournament_helper_apply(current_setting('test.h'), 2, jsonb_build_array(pg_temp.up('tournament_match',
  jsonb_build_object('id', :'m3', 'series_id', :'s1', 'number', 3, 'status', 'done', 'winner_id', :'e2')),
  pg_temp.up('tournament_series', jsonb_build_object('id', :'s1', 'name', 'Gekaapt', 'stage', 'knockout'))), 'uitslag')::text, '3');
select pg_temp.expect('no settings', pg_temp.try(format($q$ select public.tournament_helper_apply(current_setting('test.h'), 3, %L) $q$, jsonb_build_array(pg_temp.up('tournament', '{"name":"X"}')))), '42501');
select pg_temp.expect('no deleting', pg_temp.try(format($q$ select public.tournament_helper_apply(current_setting('test.h'), 3, %L) $q$, jsonb_build_array(jsonb_build_object('t', 'tournament_match', 'op', 'delete', 'row', jsonb_build_object('id', :'m2'))))), '42501');
select pg_temp.expect('the writer itself is closed', pg_temp.try($q$ select public.tournament_write(current_setting('test.t')::uuid, 3, '[]', null, null, false, null) $q$), '42501');
select pg_temp.expect('... and the helper list', pg_temp.try($q$ select * from public.tournament_helper $q$), '42501');
reset role;
select pg_temp.expect('a helper changes only the stage of a series', (select name || ':' || stage from public.tournament_series where id = :'s1'), 'A:knockout');
select pg_temp.expect('the log names who did it', (select string_agg(device, ',' order by id) from public.tournament_log where tournament_id = current_setting('test.t')::uuid and device is not null), 'helper Hilde');
delete from public.tournament where id = current_setting('test.t')::uuid;
select set_config('request.headers', '{}', false);
