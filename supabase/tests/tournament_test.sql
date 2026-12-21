-- Tournament program: runs after access_test.sql (fixtures: user 1 = club manager of club 1,
-- user 2 = trainer of club 1, user 3 = trainer of club 2).
\set ON_ERROR_STOP on

create function pg_temp.act_as(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p::text, false);
  execute 'set role authenticated';
end $$;
create function pg_temp.expect(label text, actual bigint, expected bigint) returns void language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAILED: % (got %, expected %)', label, actual, expected;
  end if;
  raise notice 'ok: %', label;
end $$;

-- The club manager makes user 2 tournament leader.
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into public.role_assignment (user_id, role, club_id)
values ('00000000-0000-0000-0000-000000000002', 'tournament_leader', '10000000-0000-0000-0000-000000000001');
reset role;

-- The tournament leader makes a tournament, a series, two players, publishes nothing yet.
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select set_config('test.t', public.tournament_create('10000000-0000-0000-0000-000000000001', 'Testtornooi', '{"date_from":"2027-01-10"}')::text, false);
select pg_temp.expect('first revision', public.tournament_apply(current_setting('test.t')::uuid, 0, jsonb_build_array(
  jsonb_build_object('t', 'tournament_series', 'op', 'upsert', 'row', jsonb_build_object('id', '30000000-0000-0000-0000-000000000001', 'name', 'Heren C')),
  jsonb_build_object('t', 'tournament_entry', 'op', 'upsert', 'row', jsonb_build_object('id', '30000000-0000-0000-0000-000000000011',
    'series_id', '30000000-0000-0000-0000-000000000001', 'last_name', 'Peeters', 'first_name', 'Jan', 'member_id', '500000')),
  jsonb_build_object('t', 'tournament_entry', 'op', 'upsert', 'row', jsonb_build_object('id', '30000000-0000-0000-0000-000000000012',
    'series_id', '30000000-0000-0000-0000-000000000001', 'last_name', 'Maes', 'first_name', 'Lien')),
  jsonb_build_object('t', 'tournament', 'op', 'upsert', 'row', jsonb_build_object('tables', 6, 'third_place', true, 'club_id', '10000000-0000-0000-0000-000000000002'))
), 'Reeks en spelers', 'Laptop 1'), 1);
select pg_temp.expect('tables changed', (select tables from public.tournament where id = current_setting('test.t')::uuid), 6);
select pg_temp.expect('club cannot be changed', (select count(*) from public.tournament
  where id = current_setting('test.t')::uuid and club_id = '10000000-0000-0000-0000-000000000001'), 1);
select pg_temp.expect('state has 2 players', jsonb_array_length(public.tournament_state(current_setting('test.t')::uuid)->'entries'), 2);
do $$ begin
  perform public.tournament_apply(current_setting('test.t')::uuid, 0, '[]');
  raise exception 'FAILED: an old revision was accepted';
exception when serialization_failure then raise notice 'ok: an old revision is refused';
end $$;
select pg_temp.expect('update of a player', public.tournament_apply(current_setting('test.t')::uuid, 1, jsonb_build_array(
  jsonb_build_object('t', 'tournament_entry', 'op', 'upsert', 'row', jsonb_build_object('id', '30000000-0000-0000-0000-000000000012',
    'series_id', '30000000-0000-0000-0000-000000000001', 'last_name', 'Maes', 'first_name', 'Lien', 'ranking', 'C2')),
  jsonb_build_object('t', 'tournament_match', 'op', 'upsert', 'row', jsonb_build_object('id', '30000000-0000-0000-0000-000000000021',
    'series_id', '30000000-0000-0000-0000-000000000001', 'number', 1, 'player1_id', '30000000-0000-0000-0000-000000000011',
    'player2_id', '30000000-0000-0000-0000-000000000012', 'status', 'done', 'sets', '[[11,8],[11,9],[11,5]]'))
)), 2);
select pg_temp.expect('ranking saved', (select count(*) from public.tournament_entry where ranking = 'C2'), 1);
reset role;

-- The public page shows nothing until the series is published.
select set_config('test.token', (select public_token from public.tournament limit 1), false);
set role anon;
select pg_temp.expect('nothing published yet', jsonb_array_length(public.tournament_public(
  current_setting('test.token'))->'series'), 0);
reset role;
update public.tournament_series set published = true where id = '30000000-0000-0000-0000-000000000001';
set role anon;
select pg_temp.expect('published series is public', jsonb_array_length(public.tournament_public(
  current_setting('test.token'))->'matches'), 1);
select pg_temp.expect('no member numbers in public', (select count(*) from jsonb_array_elements(public.tournament_public(
  current_setting('test.token'))->'entries') e where e ? 'member_id'), 0);
select pg_temp.expect('unknown token gives nothing', (public.tournament_public('bestaat-niet') is null)::int, 1);
do $$ begin
  perform * from public.tournament;
  raise exception 'FAILED: anon read the tournament table';
exception when insufficient_privilege then raise notice 'ok: anon cannot read the tables';
end $$;
reset role;

-- A trainer of another club sees nothing and cannot change anything.
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
select pg_temp.expect('other club sees no tournament', (select count(*) from public.tournament), 0);
select pg_temp.expect('other club sees no matches', (select count(*) from public.tournament_match), 0);
do $$ begin
  perform public.tournament_apply(current_setting('test.t')::uuid, 2, '[]');
  raise exception 'FAILED: outsider changed the tournament';
exception when insufficient_privilege then raise notice 'ok: outsider cannot change the tournament';
end $$;
do $$ begin
  perform public.tournament_create('10000000-0000-0000-0000-000000000001', 'X');
  raise exception 'FAILED: outsider made a tournament for another club';
exception when insufficient_privilege then raise notice 'ok: outsider cannot make a tournament';
end $$;
reset role;

-- The club manager can run it too, and delete it.
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('club manager sees the tournament', (select count(*) from public.tournament), 1);
select public.tournament_delete(current_setting('test.t')::uuid);
select pg_temp.expect('deleted with everything', (select count(*) from public.tournament_match), 0);
reset role;
