-- Club and board functions with the profile header the app always sends, and the admin on tournaments.
-- Runs after club_board_test.sql and tournament_test.sql (fixtures of access_test.sql).
\set ON_ERROR_STOP on

create function pg_temp.act_as(p uuid, profile text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p::text, false);
  perform set_config('request.headers', json_build_object('x-profile', profile)::text, false);
  execute 'set role authenticated';
end $$;
create function pg_temp.expect(label text, actual boolean, expected boolean) returns void language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAILED: % (got %, expected %)', label, actual, expected;
  end if;
  raise notice 'ok: %', label;
end $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'penning-only@test'), ('00000000-0000-0000-0000-0000000000f2', 'wing-only@test'),
  ('00000000-0000-0000-0000-0000000000f3', 'nobody@test');
insert into public.club_function (club_id, user_id, function)
values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f1', 'treasurer');
insert into public.org_function (org_type, org_id, user_id, function)
select 'wing', id, '00000000-0000-0000-0000-0000000000f2', 'treasurer' from public.wing where code = 'VTTL';

-- 1. Only a club function, no profile.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1', '-');
select pg_temp.expect('treasurer without profile keeps the books', public.org_can_money('club', '10000000-0000-0000-0000-000000000001'), true);
select pg_temp.expect('... and sees the club in the hub', (select money from public.my_orgs() where org_id = '10000000-0000-0000-0000-000000000001'), true);
select pg_temp.expect('... but does not run the board', public.org_can_admin('club', '10000000-0000-0000-0000-000000000001'), false);
select pg_temp.expect('... nor another club', public.org_can_money('club', '10000000-0000-0000-0000-000000000002'), false);
select pg_temp.expect('... and sees no players', exists (select 1 from public.player), false);
reset role;

-- 2. Only a wing board function.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f2', '-');
select pg_temp.expect('wing treasurer keeps the wing books', (select public.org_can_money('wing', id) from public.wing where code = 'VTTL'), true);
select pg_temp.expect('... not those of the other wing', (select public.org_can_money('wing', id) from public.wing where code = 'AFTT'), false);
select pg_temp.expect('... nor a club', public.org_can_money('club', '10000000-0000-0000-0000-000000000001'), false);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f3', '-');
select pg_temp.expect('someone without anything sees no organisation', exists (select 1 from public.my_orgs()), false);
select pg_temp.expect('... and makes no tournaments', exists (select 1 from public.my_tournament_clubs()), false);
reset role;

-- 3. The admin helps with tournaments.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a', '-');
select set_config('test.t', public.tournament_create('10000000-0000-0000-0000-000000000001', 'Van de admin')::text, false);
select pg_temp.expect('admin opens the tournament', public.tournament_state(current_setting('test.t')::uuid) is not null, true);
select pg_temp.expect('admin can pick every club', (select count(*) from public.my_tournament_clubs()) >= 2, true);
select public.tournament_delete(current_setting('test.t')::uuid);
reset role;
select set_config('request.headers', '{}', false);
