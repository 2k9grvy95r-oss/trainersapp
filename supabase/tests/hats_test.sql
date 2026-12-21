-- Hats ("petten") with tasks, and "Mensen en taken". Runs last (fixtures of access_test.sql).
\set ON_ERROR_STOP on
create function pg_temp.act_as(p uuid, profile text, hats boolean default true) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p::text, false);
  perform set_config('request.headers', (jsonb_build_object('x-profile', profile)
    || case when hats then '{"x-hats":"1"}'::jsonb else '{}'::jsonb end)::text, false);
  execute 'set role authenticated';
end $$;
create function pg_temp.expect(label text, actual text, expected text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FAILED: % (got %, expected %)', label, actual, expected; end if;
  raise notice 'ok: %', label;
end $$;
-- Runs a statement and gives the SQLSTATE, or 'ok'.
create function pg_temp.try(q text) returns text language plpgsql as $$
begin execute q; return 'ok'; exception when others then return sqlstate; end $$;

\set c1 '10000000-0000-0000-0000-000000000001'
\set c2 '10000000-0000-0000-0000-000000000002'
\set u1 '00000000-0000-0000-0000-00000000aa01'
\set u2 '00000000-0000-0000-0000-00000000aa02'
insert into auth.users (id, email) values (:'u1', 'hats@test'), (:'u2', 'hats-manager@test');
insert into public.role_assignment (user_id, role, club_id) values
  (:'u1', 'trainer', :'c1'), (:'u1', 'head_trainer', :'c1'), (:'u1', 'tournament_leader', :'c1'), (:'u1', 'trainer', :'c2'),
  (:'u2', 'club_manager', :'c1');
insert into public.club_function (club_id, user_id, function) values (:'c1', :'u1', 'treasurer');
insert into public.org_function (org_type, org_id, user_id, function)
select 'wing', id, :'u1', 'secretary' from public.wing where code = 'VTTL';

-- 1. The hats and their tasks.
select pg_temp.act_as(:'u1', '-');
select pg_temp.expect('one row per hat and place', (select string_agg(role || '=' || array_to_string(tasks, '+'), ' ' order by role, cardinality(tasks)) from public.my_hats()),
  'hat_board=secretary hat_club=tournament_leader+treasurer hat_trainer=trainer hat_trainer=head_trainer+trainer');

-- 2. The chosen hat decides; old keys open their hat; the old app keeps its old profiles.
select pg_temp.act_as(:'u1', 'trainer:' || :'c1' || ':');
select pg_temp.expect('an old key opens the hat', public.active_profile(), 'hat_trainer:' || :'c1' || ':');
select pg_temp.expect('both trainer tasks count', (public.has_club_role(:'c1', '{trainer}') and public.has_club_role(:'c1', '{head_trainer}'))::text, 'true');
select pg_temp.expect('... not the club task', public.has_club_role(:'c1', '{tournament_leader}')::text, 'false');
select pg_temp.expect('... nor the other club', public.has_club_role(:'c2', '{trainer}')::text, 'false');
select pg_temp.expect('the widest task sets the reach', public.vis('players'), 'scope');
reset role;
select pg_temp.act_as(:'u1', 'hat_trainer:' || :'c2' || ':');
select pg_temp.expect('a plain trainer elsewhere sees only the own groups', public.vis('players'), 'own');
reset role;
select pg_temp.act_as(:'u1', 'trainer:' || :'c1' || ':', false);
select pg_temp.expect('without x-hats: the one profile', public.active_profile(), 'trainer:' || :'c1' || ':');
select pg_temp.expect('... and only that role', public.has_club_role(:'c1', '{head_trainer}')::text, 'false');
reset role;
select pg_temp.act_as(:'u1', 'hat_club:' || :'c1' || ':');
select pg_temp.expect('club hat: tournaments and books together', (public.can_manage_club_tournaments(:'c1') and public.org_can_money('club', :'c1'))::text, 'true');
select pg_temp.expect('... no trainer rights', public.has_club_role(:'c1', '{trainer,head_trainer}')::text, 'false');
select pg_temp.expect('a hat I do not have falls back', (select public.can_manage_club_functions(:'c1'))::text, 'false');
select pg_temp.expect('... and I do not see the people list', pg_temp.try(format('select * from public.place_people(%L, %L)', 'club', :'c1')), '42501');
select pg_temp.expect('... nor give tasks', pg_temp.try(format('select public.set_place_tasks(%L, %L, null, %L, %L)', 'club', :'c1', 'hats@test', '{club_manager}')), '42501');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1', '-');
select pg_temp.expect('only a club function: the club hat', public.active_profile(), 'hat_club:' || :'c1' || ':');
select pg_temp.expect('... with the books', public.org_can_money('club', :'c1')::text, 'true');
select pg_temp.expect('... and no players', public.vis('players') || (select count(*) from public.player), 'none0');
reset role;

-- 3. "Mensen en taken" as club manager.
select pg_temp.act_as(:'u2', '-');
select pg_temp.expect('one row with all tasks', (select cardinality(tasks)::text from public.place_people('club', :'c1') where user_id = :'u1'), '4');
select pg_temp.expect('no provincial task here', (select count(*)::text from public.place_tasks('club', :'c1') where task like 'prov%'), '0');
select pg_temp.expect('save', public.set_place_tasks('club', :'c1', :'u1', null, '{coach,treasurer,captain}'), 'saved');
select pg_temp.expect('exactly the ticked tasks', (select array_to_string(array(select unnest(tasks) order by 1), '+') from public.place_people('club', :'c1') where user_id = :'u1'), 'captain+coach+treasurer');
select pg_temp.expect('not in another club', pg_temp.try(format('select public.set_place_tasks(%L, %L, null, %L, %L)', 'club', :'c2', 'hats@test', '{trainer}')), '42501');
select pg_temp.expect('not a stranger by id', pg_temp.try(format('select public.set_place_tasks(%L, %L, %L, null, %L)', 'club', :'c1', '00000000-0000-0000-0000-0000000000f3', '{trainer}')), 'P0002');
select pg_temp.expect('not your own manager task', pg_temp.try(format('select public.set_place_tasks(%L, %L, %L, null, %L)', 'club', :'c1', :'u2', '{trainer}')), 'P0003');
select pg_temp.expect('bad address', pg_temp.try(format('select public.set_place_tasks(%L, %L, null, %L, %L)', 'club', :'c1', 'x', '{trainer}')), '22023');
select pg_temp.expect('someone new waits', public.set_place_tasks('club', :'c1', null, 'New@Test', '{trainer,secretary}'), 'invited');
select pg_temp.expect('... and is in the list', (select waiting || ':' || cardinality(tasks) from public.place_people('club', :'c1') where email = 'new@test'), 'true:2');
select public.set_place_tasks('club', :'c1', null, 'new@test', '{treasurer,trainer}');
reset role;
select pg_temp.expect('trainer in the other club stays', (select count(*)::text from public.role_assignment where user_id = :'u1' and club_id = :'c2'), '1');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000aa03', 'new@test');
select pg_temp.expect('first login: role and function', (select string_agg(x, '+' order by x) from (
  select role::text x from public.role_assignment where user_id = '00000000-0000-0000-0000-00000000aa03'
  union select function from public.club_function where user_id = '00000000-0000-0000-0000-00000000aa03') y), 'trainer+treasurer');

-- 4. A wing board: the secretary gives board tasks, not sporting ones.
select pg_temp.act_as(:'u1', 'hat_board:' || (select id from public.wing where code = 'VTTL') || ':');
select public.set_place_tasks('wing', (select id from public.wing where code = 'VTTL'), null, 'new@test', '{treasurer,technical_director}');
reset role;
select pg_temp.expect('board task given, director not', (select string_agg(h, '+') from (
  select function h from public.org_function where user_id = '00000000-0000-0000-0000-00000000aa03'
  union all select role::text from public.role_assignment where user_id = '00000000-0000-0000-0000-00000000aa03' and wing_id is not null) x), 'treasurer');
select set_config('request.headers', '{}', false);
