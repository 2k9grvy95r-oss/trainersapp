-- Visibility follows the chosen profile (x-profile header) and the admin matrix.
-- Runs after access_test.sql (uses its clubs).
\set ON_ERROR_STOP on

create function pg_temp.act_as(p uuid, profile text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p::text, false);
  perform set_config('request.headers',
    case when profile is null then '{}' else json_build_object('x-profile', profile)::text end, false);
  execute 'set role authenticated';
end $$;
create function pg_temp.expect(label text, actual bigint, expected bigint) returns void language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAILED: % (got %, expected %)', label, actual, expected;
  end if;
  raise notice 'ok: %', label;
end $$;

-- Fixtures: Nico-like user = player of club 1, provincial trainer of Limburg, trainer of club 2.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000099', 'multi@test');
insert into public.player (id, club_id, user_id, first_name, last_name, birth_date) values
  ('20000000-0000-0000-0000-000000000099', '10000000-0000-0000-0000-000000000001',
   '00000000-0000-0000-0000-000000000099', 'Multi', 'Profiel', '1985-01-01'),
  ('20000000-0000-0000-0000-000000000098', '10000000-0000-0000-0000-000000000001', null, 'Selectie', 'Speler', '1995-01-01'),
  ('20000000-0000-0000-0000-000000000097', '10000000-0000-0000-0000-000000000001', null, 'Niet', 'Geselecteerd', '1996-01-01');
insert into public.role_assignment (user_id, role, province_id)
select '00000000-0000-0000-0000-000000000099', 'provincial_trainer', id from public.province where code = 'LIM';
insert into public.role_assignment (user_id, role, club_id) values
  ('00000000-0000-0000-0000-000000000099', 'trainer', '10000000-0000-0000-0000-000000000002');
insert into public.training_group (id, season_id, province_id, name, kind)
select '30000000-0000-0000-0000-000000000099', s.id, p.id, 'Selectie Limburg', 'youth'
from public.season s, public.province p where s.is_current and p.code = 'LIM';
insert into public.group_member (group_id, player_id) values
  ('30000000-0000-0000-0000-000000000099', '20000000-0000-0000-0000-000000000098');
insert into public.group_trainer (group_id, user_id) values
  ('30000000-0000-0000-0000-000000000099', '00000000-0000-0000-0000-000000000099');
insert into public.event (id, club_id, kind, name, date) values
  ('50000000-0000-0000-0000-000000000099', '10000000-0000-0000-0000-000000000001', 'tournament', 'Eigen tornooi', current_date),
  ('50000000-0000-0000-0000-000000000098', '10000000-0000-0000-0000-000000000001', 'tournament', 'Selectie tornooi', current_date),
  ('50000000-0000-0000-0000-000000000097', '10000000-0000-0000-0000-000000000001', 'tournament', 'Ander tornooi', current_date);
insert into public.event_player (event_id, player_id) values
  ('50000000-0000-0000-0000-000000000099', '20000000-0000-0000-0000-000000000099'),
  ('50000000-0000-0000-0000-000000000098', '20000000-0000-0000-0000-000000000098'),
  ('50000000-0000-0000-0000-000000000097', '20000000-0000-0000-0000-000000000097');

create temp view mine_players with (security_invoker = true) as select id from public.player
  where id in ('20000000-0000-0000-0000-000000000099', '20000000-0000-0000-0000-000000000098', '20000000-0000-0000-0000-000000000097');
create temp view mine_events with (security_invoker = true) as select id from public.event where id::text like '50000000-0000-0000-0000-0000000000%';
grant select on mine_players, mine_events to authenticated;

-- Profile keys
select (select id::text from public.province where code = 'LIM') as lim \gset

-- Without a header: everything together, as before.
select pg_temp.act_as('00000000-0000-0000-0000-000000000099', null);
select pg_temp.expect('no profile: all three players', (select count(*) from mine_players), 3);
select pg_temp.expect('switcher lists 3 profiles', (select count(*) from public.my_contexts()), 3);
reset role;

-- Player profile: only myself and my own match.
select pg_temp.act_as('00000000-0000-0000-0000-000000000099', 'player:10000000-0000-0000-0000-000000000001:20000000-0000-0000-0000-000000000099');
select pg_temp.expect('player: only myself', (select count(*) from mine_players), 1);
select pg_temp.expect('player: no selection group', (select count(*) from public.training_group where id = '30000000-0000-0000-0000-000000000099'), 0);
select pg_temp.expect('player: only own match', (select count(*) from mine_events), 1);
select pg_temp.expect('player: switcher still lists 3 profiles', (select count(*) from public.my_contexts()), 3);
reset role;

-- Provincial trainer profile: only the selection player, the selection and its match.
select pg_temp.act_as('00000000-0000-0000-0000-000000000099', 'provincial_trainer:' || :'lim' || ':');
select pg_temp.expect('prov trainer: only selection player', (select count(*) from mine_players), 1);
select pg_temp.expect('prov trainer: selection player is the one', (select count(*) from mine_players where id = '20000000-0000-0000-0000-000000000098'), 1);
select pg_temp.expect('prov trainer: selection group', (select count(*) from public.training_group where id = '30000000-0000-0000-0000-000000000099'), 1);
select pg_temp.expect('prov trainer: selection match only', (select count(*) from mine_events), 1);
reset role;

-- Admin widens provincial trainer to the whole province.
update public.profile_visibility set level = 'scope' where role = 'provincial_trainer';
select pg_temp.act_as('00000000-0000-0000-0000-000000000099', 'provincial_trainer:' || :'lim' || ':');
select pg_temp.expect('prov trainer scope: all three club-1 players', (select count(*) from mine_players), 3);
select pg_temp.expect('prov trainer scope: all matches', (select count(*) from mine_events), 3);
reset role;
update public.profile_visibility set level = 'own' where role = 'provincial_trainer';

-- Trainer profile at club 2: nothing of club 1.
select pg_temp.act_as('00000000-0000-0000-0000-000000000099', 'trainer:10000000-0000-0000-0000-000000000002:');
select pg_temp.expect('club-2 trainer: no club-1 players', (select count(*) from mine_players), 0);
select pg_temp.expect('club-2 trainer: no club-1 matches', (select count(*) from mine_events), 0);
reset role;

-- A made-up profile falls back to one of my own profiles, never to everything.
select pg_temp.act_as('00000000-0000-0000-0000-000000000099', 'admin::');
select pg_temp.expect('fake admin header: not admin', (select public.is_admin()::int), 0);
select pg_temp.expect('fake header: fewer than all', ((select count(*) from mine_players) < 3)::int, 1);
reset role;

-- Admin: as admin everything, as nobody else nothing extra.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a', 'admin::');
select pg_temp.expect('admin profile: all players', (select count(*) from mine_players), 3);
reset role;

-- Only an admin (in the admin profile) can change the matrix.
select pg_temp.act_as('00000000-0000-0000-0000-000000000099', 'provincial_trainer:' || :'lim' || ':');
update public.profile_visibility set level = 'scope' where role = 'player';
select pg_temp.expect('non-admin cannot change matrix', (select count(*) from public.profile_visibility where role = 'player' and level = 'scope'), 0);
reset role;
