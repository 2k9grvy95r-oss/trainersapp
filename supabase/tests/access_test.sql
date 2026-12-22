-- Access tests: run on a database with supabase_stub.sql + all migrations applied.
-- Fails (raises) on the first broken expectation.
\set ON_ERROR_STOP on

-- ---------------------------------------------------------------------------
-- Fixtures (as superuser)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@test'),
  ('00000000-0000-0000-0000-000000000001', 'clubmanager@test'),
  ('00000000-0000-0000-0000-000000000002', 'trainer@test'),
  ('00000000-0000-0000-0000-000000000003', 'otherclubtrainer@test'),
  ('00000000-0000-0000-0000-000000000004', 'td-vttl@test'),
  ('00000000-0000-0000-0000-000000000005', 'td-aftt@test'),
  ('00000000-0000-0000-0000-000000000006', 'parent@test'),
  ('00000000-0000-0000-0000-000000000007', 'adultplayer@test'),
  ('00000000-0000-0000-0000-000000000008', 'sparring@test');
update public.profile set is_admin = true where id = '00000000-0000-0000-0000-00000000000a';

insert into public.club (id, province_id, name)
select '10000000-0000-0000-0000-000000000001', id, 'TTC Test' from public.province where code = 'LIM';
insert into public.club (id, province_id, name)
select '10000000-0000-0000-0000-000000000002', id, 'TTC Ander' from public.province where code = 'ANT';

insert into public.role_assignment (user_id, role, club_id) values
  ('00000000-0000-0000-0000-000000000001', 'club_manager', '10000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000002', 'trainer', '10000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000003', 'trainer', '10000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000008', 'sparring', '10000000-0000-0000-0000-000000000001');
insert into public.role_assignment (user_id, role, wing_id)
select '00000000-0000-0000-0000-000000000004', 'technical_director', id from public.wing where code = 'VTTL';
insert into public.role_assignment (user_id, role, wing_id)
select '00000000-0000-0000-0000-000000000005', 'technical_director', id from public.wing where code = 'AFTT';

insert into public.player (id, club_id, user_id, first_name, last_name, birth_date) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', null, 'Kind', 'Minder', '2014-05-01'),
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000007', 'Volwassen', 'Speler', '1990-01-01'),
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', null, 'Ander', 'Kind', '2013-01-01');
insert into public.parent_child (parent_id, player_id) values
  ('00000000-0000-0000-0000-000000000006', '20000000-0000-0000-0000-000000000001');

insert into public.training_group (id, season_id, club_id, name, kind)
select '30000000-0000-0000-0000-000000000001', id, '10000000-0000-0000-0000-000000000001', 'Jeugd', 'youth'
from public.season where is_current;
insert into public.group_member (group_id, player_id) values
  ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001'),
  ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002');
insert into public.group_trainer (group_id, user_id) values
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002');

insert into public.training (id, group_id, trainer_id, date)
values ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001',
        '00000000-0000-0000-0000-000000000002', current_date);
insert into public.training_sparring (training_id, user_id) values
  ('40000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000008');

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

-- ---------------------------------------------------------------------------
-- Club trainer: sees own group players with details, other club players by name only
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('trainer sees 3 club players (names)', (select count(*) from public.player), 3);
select pg_temp.expect('trainer: details for own group player', (select count(*) from public.player where public.can_view_player_details(id)), 2);
select pg_temp.expect('trainer sees own group', (select count(*) from public.training_group), 1);
select pg_temp.expect('trainer sees training', (select count(*) from public.training), 1);
insert into public.attendance (training_id, player_id, status) values
  ('40000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'present');
select pg_temp.expect('trainer recorded attendance', (select count(*) from public.attendance), 1);
insert into public.player_aspect_rating (player_id, rated_by, training_id, aspect, stars) values
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002',
   '40000000-0000-0000-0000-000000000001', 'mental', 4);
select pg_temp.expect('trainer sees shared exercise bank', (select count(*) from public.exercise where owner_id is null), (select 1549));
insert into public.exercise (owner_id, card_type, title) values
  ('00000000-0000-0000-0000-000000000002', 'warmup', 'AP 1 tikspel');
reset role;

-- Trainer may not add to the shared bank
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  insert into public.exercise (owner_id, card_type, number) values (null, 'control', 9999);
  raise exception 'FAILED: trainer could add a shared exercise';
exception when insufficient_privilege then raise notice 'ok: trainer cannot add shared exercise';
end $$;
-- Trainer may not make themself admin
do $$ begin
  update public.profile set is_admin = true where id = auth.uid();
  raise exception 'FAILED: trainer could set is_admin';
exception when insufficient_privilege then raise notice 'ok: is_admin is protected';
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Trainer of another club: nothing of this club
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
select pg_temp.expect('other club trainer sees no players', (select count(*) from public.player), 0);
select pg_temp.expect('other club trainer sees no attendance', (select count(*) from public.attendance), 0);
select pg_temp.expect('private exercise of other trainer hidden', (select count(*) from public.exercise where owner_id is not null), 0);
reset role;

-- ---------------------------------------------------------------------------
-- Technical director VTTL: sees all players of the wing, details of minors only with consent
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000004');
select pg_temp.expect('TD sees wing players', (select count(*) from public.player), 3);
select pg_temp.expect('TD: details only for the adult', (select count(*) from public.player where public.can_view_player_details(id)), 1);
select pg_temp.expect('TD: no attendance of minor without consent', (select count(*) from public.attendance), 0);
insert into public.consent (player_id, requester_id, scope)
values ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000004', 'wing');
reset role;

-- AFTT technical director sees nothing in VTTL
select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
select pg_temp.expect('AFTT TD sees no VTTL players', (select count(*) from public.player), 0);
reset role;

-- ---------------------------------------------------------------------------
-- Parent approves, then the TD gets access
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent sees own child only', (select count(*) from public.player), 1);
select pg_temp.expect('parent sees consent request', (select count(*) from public.consent), 1);
update public.consent set status = 'approved', decided_by = auth.uid(), decided_at = now();
select pg_temp.expect('parent sees child attendance', (select count(*) from public.attendance), 1);
select pg_temp.expect('parent sees child aspect rating', (select count(*) from public.player_aspect_rating), 1);
select pg_temp.expect('parent sees the trainer of the club by name', (
  select count(*) from public.profile where id = '00000000-0000-0000-0000-000000000002'), 1);
select pg_temp.expect('parent does not see staff of another club', (
  select count(*) from public.profile where id = '00000000-0000-0000-0000-000000000003'), 0);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000004');
select pg_temp.expect('TD: details after consent', (select count(*) from public.player where public.can_view_player_details(id)), 2);
select pg_temp.expect('TD: attendance after consent', (select count(*) from public.attendance), 1);
reset role;

-- ---------------------------------------------------------------------------
-- Sparring: sees the training, not the players' data
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000008');
select pg_temp.expect('sparring sees own training', (select count(*) from public.training), 1);
select pg_temp.expect('sparring sees no players', (select count(*) from public.player), 0);
select pg_temp.expect('sparring sees no attendance', (select count(*) from public.attendance), 0);
reset role;

-- ---------------------------------------------------------------------------
-- Adult player: own data only; profile switcher
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select pg_temp.expect('player sees self', (select count(*) from public.player), 1);
select pg_temp.expect('player has a player context', (select count(*) from public.my_contexts() where role = 'player'), 1);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('club manager contexts', (select count(*) from public.my_contexts()), 1);
select pg_temp.expect('club manager sees all club players', (select count(*) from public.player where public.can_view_player_details(id)), 3);
insert into public.role_assignment (user_id, role, club_id)
values ('00000000-0000-0000-0000-000000000003', 'coach', '10000000-0000-0000-0000-000000000001');
do $$ begin
  insert into public.role_assignment (user_id, role, club_id)
  values ('00000000-0000-0000-0000-000000000003', 'coach', '10000000-0000-0000-0000-000000000002');
  raise exception 'FAILED: club manager could assign a role in another club';
exception when insufficient_privilege then raise notice 'ok: club manager limited to own club';
end $$;
reset role;

-- Injury (health data) of a minor: staff only with consent for medical information
insert into public.injury (player_id, kind, start_date) values ('20000000-0000-0000-0000-000000000001', 'enkel', current_date);
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('club manager: no injuries without medical consent', (select count(*) from public.injury), 0);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('group trainer: no injuries without medical consent', (select count(*) from public.injury), 0);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent sees injury', (select count(*) from public.injury), 1);
select public.set_consents('20000000-0000-0000-0000-000000000001', '{"medical_information": true}', '127.0.0.1', 'test');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('group trainer sees injury after consent', (select count(*) from public.injury), 1);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('club manager sees injury after consent', (select count(*) from public.injury), 1);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000004');
select pg_temp.expect('technical director never sees injuries', (select count(*) from public.injury), 0);
reset role;


-- ---------------------------------------------------------------------------
-- Club management: roles by e-mail, invitations claimed at first login
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('assign existing user',
  (select count(*) from (select public.assign_role('Sparring@Test', 'head_trainer', '10000000-0000-0000-0000-000000000001') as r) x where r = 'assigned'), 1);
select pg_temp.expect('invite unknown user',
  (select count(*) from (select public.assign_role('nieuw@test.be', 'trainer', '10000000-0000-0000-0000-000000000001') as r) x where r = 'invited'), 1);
select pg_temp.expect('club manager sees invitation', (select count(*) from public.invitation), 1);
do $$ begin
  perform public.assign_role('x@test.be', 'trainer', '10000000-0000-0000-0000-000000000002');
  raise exception 'FAILED: club manager could invite in another club';
exception when insufficient_privilege then raise notice 'ok: invitations limited to own club';
end $$;
do $$ begin
  perform public.assign_role('x@test.be', 'technical_director', null, null, (select id from public.wing where code = 'VTTL'));
  raise exception 'FAILED: club manager could assign a regional role';
exception when insufficient_privilege then raise notice 'ok: no regional roles from a club';
end $$;
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  perform public.assign_role('y@test.be', 'trainer', '10000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: trainer could assign a role';
exception when insufficient_privilege then raise notice 'ok: trainer cannot assign roles';
end $$;
select pg_temp.expect('trainer does not see invitations', (select count(*) from public.invitation), 0);
reset role;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000009', 'Nieuw@Test.be');
select pg_temp.expect('invitation became a role',
  (select count(*) from public.role_assignment where user_id = '00000000-0000-0000-0000-000000000009' and role = 'trainer'), 1);
select pg_temp.expect('invitation marked accepted', (select count(*) from public.invitation where accepted_at is null), 0);

select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect('admin assigns club manager in other club',
  (select count(*) from (select public.assign_role('trainer@test', 'club_manager', '10000000-0000-0000-0000-000000000002') as r) x where r = 'assigned'), 1);
reset role;


-- ---------------------------------------------------------------------------
-- Settings: only admins set the TabT login; the password is never readable via the app
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
do $$ begin
  perform public.set_tabt_credentials('x', 'y');
  raise exception 'FAILED: club manager could set TabT credentials';
exception when insufficient_privilege then raise notice 'ok: only admins set TabT credentials';
end $$;
select pg_temp.expect('club manager sees no settings', (select count(*) from public.app_setting), 0);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.set_tabt_credentials('account1', 'geheim');
select public.set_tabt_credentials('account2', '');
select pg_temp.expect('admin sees account', (select count(*) from public.app_setting where key = 'tabt_account' and value = 'account2'), 1);
do $$ begin
  perform 1 from vault.decrypted_secrets;
  raise exception 'FAILED: app user could read the vault';
exception when insufficient_privilege then raise notice 'ok: vault not readable from the app';
end $$;
reset role;
select pg_temp.expect('password kept when left empty', (select count(*) from vault.decrypted_secrets where name = 'tabt_password' and decrypted_secret = 'geheim'), 1);


-- ---------------------------------------------------------------------------
-- GDPR phase 1: guardians, consent by link, revoking
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into public.guardian (id, player_id, first_name, last_name, email, relationship)
values ('50000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003', 'Moeder', 'Kind', 'Moeder@Test.be', 'mother');
create temp table tok as select public.create_consent_invitation('50000000-0000-0000-0000-000000000001') as t;
reset role;
grant select on tok to anon, authenticated;

set role anon;
select pg_temp.expect('link shows 9 consent types', (select count(*) from public.consent_invitation_info((select t from tok))), 9);
select pg_temp.expect('link: both choices stored',
  (select public.submit_consent_invitation((select t from tok), '{"cross_club_visibility": true, "photos_and_media": false}', '10.0.0.1', 'Firefox')), 2);
do $$ begin
  perform public.submit_consent_invitation((select t from tok), '{"photos_and_media": true}');
  raise exception 'FAILED: link could be used twice';
exception when insufficient_privilege then raise notice 'ok: link works once';
end $$;
do $$ begin
  insert into public.parent_consent (player_id, consent_type, granted, consent_version)
  values ('20000000-0000-0000-0000-000000000003', 'photos_and_media', true, 1);
  raise exception 'FAILED: anon could write consent';
exception when insufficient_privilege then raise notice 'ok: consent only through the link';
end $$;
reset role;

select pg_temp.expect('consent stored with ip', (select count(*) from public.parent_consent
  where player_id = '20000000-0000-0000-0000-000000000003' and ip_address = '10.0.0.1' and expires_at > now() + interval '364 days'), 1);

-- cross-club visibility gives the technical director details of this minor
select pg_temp.act_as('00000000-0000-0000-0000-000000000004');
select pg_temp.expect('TD: details with cross-club consent',
  (select count(*) from public.player where id = '20000000-0000-0000-0000-000000000003' and public.can_view_player_details(id)), 1);
reset role;

-- the guardian logs in later: linked as parent, can revoke
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000010', 'moeder@test.be');
select pg_temp.act_as('00000000-0000-0000-0000-000000000010');
select pg_temp.expect('guardian linked as parent', (select count(*) from public.player), 1);
select public.set_consents('20000000-0000-0000-0000-000000000003', '{"cross_club_visibility": false}');
select pg_temp.expect('guardian sees consent history', (select count(*) from public.parent_consent), 3);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000004');
select pg_temp.expect('TD: basic again after revoke',
  (select count(*) from public.player where id = '20000000-0000-0000-0000-000000000003' and public.can_view_player_details(id)), 0);
reset role;

-- the player gets an own login, separate from the parent
update public.player set login_email = 'Kind3@Test.be' where id = '20000000-0000-0000-0000-000000000003';
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000011', 'kind3@test.be');
select pg_temp.act_as('00000000-0000-0000-0000-000000000011');
select pg_temp.expect('player has own login', (select count(*) from public.my_contexts() where role = 'player'), 1);
reset role;

-- a trainer may not decide or invite
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  perform public.set_consents('20000000-0000-0000-0000-000000000003', '{"photos_and_media": true}');
  raise exception 'FAILED: trainer could set consent';
exception when insufficient_privilege then raise notice 'ok: trainer cannot set consent';
end $$;
do $$ begin
  perform public.create_consent_invitation('50000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: trainer could invite';
exception when insufficient_privilege then raise notice 'ok: trainer cannot invite';
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Provincial and wing groups
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000012', 'provman-lim@test'),
  ('00000000-0000-0000-0000-000000000013', 'wingtrainer@test');
insert into public.role_assignment (user_id, role, club_id) values
  ('00000000-0000-0000-0000-000000000013', 'trainer', '10000000-0000-0000-0000-000000000002');

-- the VTTL technical director names a provincial manager and creates a wing group
select pg_temp.act_as('00000000-0000-0000-0000-000000000004');
select pg_temp.expect('TD: names provincial manager',
  (select count(*) from public.assign_role('provman-lim@test', 'provincial_manager',
     p_province => (select id from public.province where code = 'LIM'))
   where assign_role = 'assigned'), 1);
insert into public.training_group (id, season_id, wing_id, name, kind)
select '30000000-0000-0000-0000-000000000010', s.id, w.id, 'VTTL selectie', 'competition'
from public.season s, public.wing w where s.is_current and w.code = 'VTTL'
returning id;  -- the app reads the new id back in the same statement
select pg_temp.expect('TD: finds player of a club in the wing',
  (select count(*) from public.search_players_for_group('30000000-0000-0000-0000-000000000010', 'ander kind')), 1);
insert into public.group_member (group_id, player_id) values
  ('30000000-0000-0000-0000-000000000010', '20000000-0000-0000-0000-000000000003');
insert into public.group_trainer (group_id, user_id) values
  ('30000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000013');
select pg_temp.expect('TD: sees own wing group', (select count(*) from public.training_group where wing_id is not null), 1);
select pg_temp.expect('TD: my_regions has wing and its provinces',
  (select count(*) from public.my_regions() where kind = 'wing'), 1);
reset role;

-- the AFTT technical director can neither see nor create VTTL wing groups
select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
select pg_temp.expect('AFTT TD: no VTTL wing group', (select count(*) from public.training_group where wing_id is not null), 0);
do $$ begin
  insert into public.training_group (season_id, wing_id, name)
  select s.id, w.id, 'x' from public.season s, public.wing w where s.is_current and w.code = 'VTTL';
  raise exception 'FAILED: AFTT TD created VTTL group';
exception when insufficient_privilege then raise notice 'ok: AFTT TD cannot create VTTL group';
end $$;
do $$ begin
  perform public.search_players_for_group('30000000-0000-0000-0000-000000000010', 'kind');
  raise exception 'FAILED: AFTT TD could search';
exception when insufficient_privilege then raise notice 'ok: AFTT TD cannot search';
end $$;
reset role;

-- the provincial manager creates a provincial group and names a provincial trainer
select pg_temp.act_as('00000000-0000-0000-0000-000000000012');
insert into public.training_group (id, season_id, province_id, name, kind)
select '30000000-0000-0000-0000-000000000011', s.id, p.id, 'Limburg selectie', 'competition'
from public.season s, public.province p where s.is_current and p.code = 'LIM';
insert into public.group_member (group_id, player_id) values
  ('30000000-0000-0000-0000-000000000011', '20000000-0000-0000-0000-000000000003');
select pg_temp.expect('provincial manager: names trainer',
  (select count(*) from public.assign_role('trainer@test', 'provincial_trainer',
     p_province => (select id from public.province where code = 'LIM'))
   where assign_role = 'assigned'), 1);
do $$ begin
  perform public.assign_role('x@test', 'technical_director', p_wing => (select id from public.wing where code = 'VTTL'));
  raise exception 'FAILED: provincial manager named a technical director';
exception when insufficient_privilege then raise notice 'ok: provincial manager cannot name TD';
end $$;
reset role;
select pg_temp.expect('player in club, province and wing groups at once',
  (select count(*) from public.group_member gm join public.training_group g on g.id = gm.group_id
   where gm.player_id = '20000000-0000-0000-0000-000000000003'
     and (g.club_id is not null or g.province_id is not null or g.wing_id is not null)), 2);
insert into public.group_member (group_id, player_id) values
  ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003');

-- a wing-group trainer from another club: basic without consent, details with national selection sharing
select pg_temp.act_as('00000000-0000-0000-0000-000000000013');
select pg_temp.expect('wing trainer: basic without consent',
  (select count(*) from public.player where id = '20000000-0000-0000-0000-000000000003' and public.can_view_player_details(id)), 0);
select pg_temp.expect('wing trainer: sees the player', (select count(*) from public.player where id = '20000000-0000-0000-0000-000000000003'), 1);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000010');
select public.set_consents('20000000-0000-0000-0000-000000000003', '{"national_selection_sharing": true}');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000013');
select pg_temp.expect('wing trainer: details with national selection consent',
  (select count(*) from public.player where id = '20000000-0000-0000-0000-000000000003' and public.can_view_player_details(id)), 1);
reset role;

-- ---------------------------------------------------------------------------
-- Training builder
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('trainer: plannable groups (club + province)', (select count(*) from public.my_plannable_groups()), 2);
insert into public.training (id, group_id, trainer_id, created_by, date, duration_min, level, equipment)
values ('40000000-0000-0000-0000-000000000020', '30000000-0000-0000-0000-000000000001',
        '00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', current_date + 7, 60, 3, '{robot}');
insert into public.training_block (id, training_id, position, name, start_min, end_min, goal) values
  ('41000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000020', 1, 'Opwarming', 0, 10, 'warmup'),
  ('41000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000020', 2, 'Techniek', 10, 40, 'technique'),
  ('41000000-0000-0000-0000-000000000003', '40000000-0000-0000-0000-000000000020', 3, 'Match', 40, 70, 'match');
insert into public.training_exercise (block_id, free_text, position, execution_form, execution_count) values
  ('41000000-0000-0000-0000-000000000002', 'Forehand topspin', 1, 'point', 6);
select public.layout_training_blocks('40000000-0000-0000-0000-000000000020',
  array['41000000-0000-0000-0000-000000000002', '41000000-0000-0000-0000-000000000001']::uuid[]);
select pg_temp.expect('layout: moved block first',
  (select position from public.training_block where id = '41000000-0000-0000-0000-000000000002'), 1);
select pg_temp.expect('layout: minutes recomputed',
  (select end_min from public.training_block where id = '41000000-0000-0000-0000-000000000003'), 70);
select pg_temp.expect('layout: duration updated',
  (select duration_min from public.training where id = '40000000-0000-0000-0000-000000000020'), 70);
select pg_temp.expect('copy as weekly series',
  (select count(*) from public.copy_training('40000000-0000-0000-0000-000000000020',
     array[current_date + 14, current_date + 21, current_date + 28])), 3);
select pg_temp.expect('series shares id and exercises',
  (select count(distinct t.series_id) from public.training t
   join public.training_block b on b.training_id = t.id
   join public.training_exercise e on e.block_id = b.id
   where t.date > current_date + 7 and e.free_text = 'Forehand topspin'), 1);
select pg_temp.expect('copy keeps execution form and count',
  (select count(*) from public.training t
   join public.training_block b on b.training_id = t.id
   join public.training_exercise e on e.block_id = b.id
   where t.date > current_date + 7 and e.execution_form = 'point' and e.execution_count = 6), 3);
select public.save_training_as_template('40000000-0000-0000-0000-000000000020', 'Mijn sjabloon');
select pg_temp.expect('save as own template',
  (select count(*) from public.template_block b join public.template t on t.id = b.template_id
   where t.name = 'Mijn sjabloon'), 3);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000013');
do $$ begin
  perform public.copy_training('40000000-0000-0000-0000-000000000020', array[current_date]);
  raise exception 'FAILED: other trainer copied a training';
exception when insufficient_privilege then raise notice 'ok: other trainer cannot copy';
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Chat
-- ---------------------------------------------------------------------------
-- group chat of "Jeugd": trainer, minor's parent and adult player are in; another club's trainer is not
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('trainer: group chat listed before first use',
  (select count(*) from public.my_channels() where kind = 'group' and title = 'Jeugd'), 1);
-- the app opens the channel first, then posts (two requests)
select public.group_channel('30000000-0000-0000-0000-000000000001') as group_chat \gset
insert into public.chat_message (channel_id, author_id, body)
values (:'group_chat', '00000000-0000-0000-0000-000000000002', 'Welkom!');
-- 1-on-1 with the minor
select public.direct_channel('20000000-0000-0000-0000-000000000001') as direct_chat \gset
insert into public.chat_message (channel_id, author_id, body)
values (:'direct_chat', '00000000-0000-0000-0000-000000000002', 'Goed gespeeld');
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent reads group chat and the minor''s 1-on-1', (select count(*) from public.chat_message), 2);
select pg_temp.expect('parent: unread in both', (select sum(unread)::bigint from public.my_channels()), 2);
insert into public.chat_message (channel_id, author_id, body)
select id, '00000000-0000-0000-0000-000000000006', 'Dank je' from public.chat_channel where kind = 'direct';
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000013');
select pg_temp.expect('other club trainer: no chats of this group', (select count(*) from public.chat_message), 0);
do $$ begin
  perform public.group_channel('30000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: outsider opened group chat';
exception when insufficient_privilege then raise notice 'ok: outsider cannot open group chat';
end $$;
do $$ begin
  perform public.direct_channel('20000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: outsider opened direct chat';
exception when insufficient_privilege then raise notice 'ok: outsider cannot start a 1-on-1';
end $$;
select set_config('test.group_chat', :'group_chat', false) \g /dev/null
do $$ begin
  insert into public.chat_message (channel_id, author_id, body)
  values (current_setting('test.group_chat')::uuid, '00000000-0000-0000-0000-000000000013', 'x');
  raise exception 'FAILED: outsider posted';
exception when insufficient_privilege then raise notice 'ok: outsider cannot post';
end $$;
reset role;

-- messages cannot be changed or removed
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
update public.chat_message set body = 'gewijzigd';
delete from public.chat_message;
reset role;
select pg_temp.expect('messages kept unchanged', (select count(*) from public.chat_message where body <> 'gewijzigd'), 3);

-- ---------------------------------------------------------------------------
-- GDPR phase 2: audit log and export
-- ---------------------------------------------------------------------------
select pg_temp.expect('consent changes are in the audit log',
  (select (count(*) >= 3)::int from public.audit_log where action in ('CONSENT_GRANTED', 'CONSENT_REVOKED')
     and player_id = '20000000-0000-0000-0000-000000000003'), 1);
select pg_temp.act_as('00000000-0000-0000-0000-000000000010');
select pg_temp.expect('guardian exports the data',
  (select count(*) from jsonb_object_keys(public.personal_data_export('20000000-0000-0000-0000-000000000003'))), 13);
select pg_temp.expect('guardian sees the audit trail incl. the export',
  (select count(*) from public.audit_log where action = 'EXPORT_PERSONAL_DATA'), 1);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000013');
do $$ begin
  perform public.personal_data_export('20000000-0000-0000-0000-000000000003');
  raise exception 'FAILED: trainer exported personal data';
exception when insufficient_privilege then raise notice 'ok: trainer cannot export';
end $$;
select pg_temp.expect('trainer: no audit trail', (select count(*) from public.audit_log), 0);
select public.log_view('VIEW_EVALUATION', '20000000-0000-0000-0000-000000000003');
do $$ begin
  perform public.log_view('DELETE_PLAYER', '20000000-0000-0000-0000-000000000003');
  raise exception 'FAILED: forged audit action';
exception when insufficient_privilege then raise notice 'ok: only view actions can be logged by the app';
end $$;
do $$ begin
  insert into public.audit_log (action, player_id) values ('VIEW_INJURY', '20000000-0000-0000-0000-000000000003');
  raise exception 'FAILED: direct audit insert';
exception when insufficient_privilege then raise notice 'ok: no direct audit writes';
end $$;
reset role;
select pg_temp.expect('view logged with actor',
  (select count(*) from public.audit_log where action = 'VIEW_EVALUATION' and actor_id = '00000000-0000-0000-0000-000000000013' and actor_label is not null), 1);

-- ---------------------------------------------------------------------------
-- GDPR phase 3 (erasure) and phase 4 (reminders)
-- ---------------------------------------------------------------------------
insert into public.player (id, club_id, first_name, last_name, birth_date) values
  ('20000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000001', 'Weg', 'Gaand', '2015-03-03');
insert into public.parent_child (parent_id, player_id) values
  ('00000000-0000-0000-0000-000000000006', '20000000-0000-0000-0000-000000000004');
insert into public.group_member (group_id, player_id) values
  ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000004');
insert into public.parent_consent (player_id, given_by, consent_type, granted, consent_version, granted_at, expires_at)
values ('20000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000006', 'photos_and_media', true, 1,
        now() - interval '358 days', (current_date + 7)::timestamp + interval '12 hours');
select pg_temp.expect('reminder 7 days before expiry', public.consent_reminders(), 1);
select pg_temp.expect('no double reminder', public.consent_reminders(), 0);

select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select public.request_erasure('20000000-0000-0000-0000-000000000004', 'Stopt met tafeltennis') as erasure \gset
select set_config('test.erasure', :'erasure', false) \g /dev/null
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  perform public.confirm_erasure(current_setting('test.erasure')::uuid);
  raise exception 'FAILED: trainer confirmed erasure';
exception when insufficient_privilege then raise notice 'ok: trainer cannot confirm erasure';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('club manager sees the request',
  (select count(*) from public.pending_erasures('10000000-0000-0000-0000-000000000001')), 1);
select public.confirm_erasure(current_setting('test.erasure')::uuid);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('trainer: erased player hidden at once',
  (select count(*) from public.player where id = '20000000-0000-0000-0000-000000000004'), 0);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent still sees the hidden player (to cancel)',
  (select count(*) from public.player where id = '20000000-0000-0000-0000-000000000004'), 1);
select public.cancel_erasure(current_setting('test.erasure')::uuid);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('trainer: visible again after cancel',
  (select count(*) from public.player where id = '20000000-0000-0000-0000-000000000004'), 1);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select public.request_erasure('20000000-0000-0000-0000-000000000004') as erasure2 \gset
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select public.confirm_erasure(:'erasure2');
reset role;
select pg_temp.expect('not purged before 30 days', public.purge_erased_players(), 0);
update public.erasure_request set purge_after = now() - interval '1 minute' where id = :'erasure2';
select pg_temp.expect('purged after 30 days', public.purge_erased_players(), 1);
select pg_temp.expect('player gone', (select count(*) from public.player where id = '20000000-0000-0000-0000-000000000004'), 0);
select pg_temp.expect('no name left in the audit log',
  (select count(*) from public.audit_log where player_label like '%Gaand%' or details::text like '%Gaand%'), 0);
select pg_temp.expect('no reminders about the erased player left',
  (select count(*) from public.notification where payload::text like '%Gaand%'), 0);
select pg_temp.expect('audit keeps anonymised entries',
  (select count(*) from public.audit_log where action = 'ANONYMIZED'), 1);
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  perform public.purge_erased_players();
  raise exception 'FAILED: app user could purge';
exception when insufficient_privilege then raise notice 'ok: purge only from the nightly job';
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Attendance, ratings, absences, injuries
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
insert into public.absence (player_id, from_date, to_date, reason, reported_by)
values ('20000000-0000-0000-0000-000000000001', current_date, current_date, 'illness', '00000000-0000-0000-0000-000000000006');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('trainer sees the reported absence', (select count(*) from public.absence where player_id = '20000000-0000-0000-0000-000000000001'), 1);
insert into public.attendance (training_id, player_id, status) values
  ('40000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'excused'),
  ('40000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'present')
on conflict (training_id, player_id) do update set status = excluded.status;
insert into public.player_aspect_rating (player_id, rated_by, training_id, aspect, stars)
values ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000001', 'mental', 4);
delete from public.player_aspect_rating where training_id = '40000000-0000-0000-0000-000000000001' and rated_by = '00000000-0000-0000-0000-000000000002';
insert into public.player_aspect_rating (player_id, rated_by, training_id, aspect, stars)
values ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000001', 'mental', 5);
reset role;
select pg_temp.expect('evaluation changes are audited',
  (select count(*) from public.audit_log where action = 'UPDATE_EVALUATION' and player_id = '20000000-0000-0000-0000-000000000002'), 3);
select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select pg_temp.expect('adult player sees own rating', (select count(*) from public.player_aspect_rating), 1);
select pg_temp.expect('adult player sees own attendance', (select count(*) from public.attendance), 1);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000013');
do $$ begin
  insert into public.attendance (training_id, player_id, status)
  values ('40000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'absent')
  on conflict (training_id, player_id) do update set status = excluded.status;
  raise exception 'FAILED: other trainer changed attendance';
exception when insufficient_privilege then raise notice 'ok: other trainer cannot change attendance';
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Matches: coach ratings
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
select pg_temp.expect('coach (club 1) and trainer (club 2) may create events in both clubs', (select count(*) from public.my_event_clubs()), 2);
insert into public.event (club_id, kind, name, date, created_by)
values ('10000000-0000-0000-0000-000000000001', 'tournament', 'Jeugdtornooi', current_date, '00000000-0000-0000-0000-000000000003')
returning id as ev_id \gset
select pg_temp.expect('creator is event coach', (select count(*) from public.event_coach where event_id = :'ev_id'), 1);
select pg_temp.expect('event gets the current season', (select count(*) from public.event where id = :'ev_id' and season_id is not null), 1);
insert into public.event_player (event_id, player_id) values
  (:'ev_id', '20000000-0000-0000-0000-000000000001'), (:'ev_id', '20000000-0000-0000-0000-000000000002');
insert into public.match (event_id, player_id, opponent_name, sets, won)
values (:'ev_id', '20000000-0000-0000-0000-000000000001', 'Tegenstander', '{11-8,9-11,11-6,11-9}', true)
returning id as m1 \gset
insert into public.match (event_id, player_id, opponent_name, won)
values (:'ev_id', '20000000-0000-0000-0000-000000000002', 'Iemand', false)
returning id as m2 \gset
insert into public.match_rating (match_id, coach_id, aspect, stars) values
  (:'m1', '00000000-0000-0000-0000-000000000003', 'tactics', 4),
  (:'m2', '00000000-0000-0000-0000-000000000003', 'mental', 2);
insert into public.match_note (match_id, kind, text, created_by)
values (:'m1', 'work_point', 'Service kort houden', '00000000-0000-0000-0000-000000000003');
select pg_temp.expect('coach sees the event in my_events', (select count(*) from public.my_events() where id = :'ev_id' and can_edit and match_count = 2), 1);
reset role;
select pg_temp.expect('match evaluations are audited',
  (select count(*) from public.audit_log where action = 'UPDATE_EVALUATION' and details ? 'match_id'), 3);
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent sees the child''s match rating', (select count(*) from public.match_rating), 1);
select pg_temp.expect('parent sees the child''s work point', (select count(*) from public.match_note), 1);
select pg_temp.expect('parent sees the event', (select count(*) from public.my_events()), 1);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select pg_temp.expect('adult player sees only own match', (select count(*) from public.match), 1);
select set_config('test.m1', :'m1', false);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
-- A trainer is automatically a coach for matches (Nico, 2026-12-05).
select pg_temp.expect('club trainer may create events in that club', (select count(*) from public.my_event_clubs() where id = '10000000-0000-0000-0000-000000000001'), 1);
insert into public.event (club_id, kind, name, date)
values ('10000000-0000-0000-0000-000000000001', 'tournament', 'Trainerstornooi', current_date);
select pg_temp.expect('trainer created a tournament', (select count(*) from public.event where name = 'Trainerstornooi'), 1);
delete from public.event where name = 'Trainerstornooi';
insert into public.match_rating (match_id, coach_id, aspect, stars)
values (current_setting('test.m1')::uuid, '00000000-0000-0000-0000-000000000002', 'mental', 3);
select pg_temp.expect('trainer rates the match of an own player', (select count(*) from public.match_rating where coach_id = auth.uid()), 1);
delete from public.match_rating where coach_id = auth.uid();
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
do $$ begin
  insert into public.event (club_id, kind, name, date)
  values ('10000000-0000-0000-0000-000000000001', 'tournament', 'X', current_date);
  raise exception 'FAILED: parent created an event';
exception when insufficient_privilege then raise notice 'ok: parent cannot create events';
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('trainer is told about the absence', (select count(*) from public.notification where kind = 'absence'), 1);
select pg_temp.expect('trainer sees only own notifications', (select count(*) from public.notification where user_id <> auth.uid()), 0);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent is told about the selection', (select count(*) from public.notification where kind = 'selected'), 1);
select pg_temp.expect('parent has unread notifications', (public.unread_notifications() > 0)::int, 1);
select public.mark_notifications_read();
select pg_temp.expect('mark all read', public.unread_notifications(), 0);
do $$ begin
  perform public.player_name('20000000-0000-0000-0000-000000000003');
  raise exception 'FAILED: player_name callable';
exception when insufficient_privilege then raise notice 'ok: player_name is internal';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select pg_temp.expect('adult player is told about the selection', (select count(*) from public.notification where kind = 'selected'), 1);
reset role;

-- ---------------------------------------------------------------------------
-- Seasons and calendar feed
-- ---------------------------------------------------------------------------
insert into public.season (id, name, starts_on, ends_on)
values ('60000000-0000-0000-0000-000000000001', '2099-2100', '2099-07-01', '2100-06-30');
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
do $$ begin
  perform public.set_current_season('60000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: club manager switched the season';
exception when insufficient_privilege then raise notice 'ok: only admin switches seasons';
end $$;
select pg_temp.expect('club manager copies groups to next season',
  (select public.copy_groups_to_season('10000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001', true) > 0)::int, 1);
select pg_temp.expect('copy again makes nothing',
  public.copy_groups_to_season('10000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001', true)::bigint, 0);
select pg_temp.expect('players come along',
  ((select count(*) from public.group_member gm join public.training_group g on g.id = gm.group_id
   where g.season_id = '60000000-0000-0000-0000-000000000001') > 0)::int, 1);
do $$ begin
  perform public.copy_groups_to_season('10000000-0000-0000-0000-000000000002', '60000000-0000-0000-0000-000000000001', true);
  raise exception 'FAILED: copied groups of another club';
exception when insufficient_privilege then raise notice 'ok: only own club';
end $$;
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select public.my_calendar_token() as cal_token \gset
select pg_temp.expect('token is stable', (select (public.my_calendar_token() = :'cal_token')::int), 1);
select pg_temp.expect('nobody reads tokens directly', (select count(*) from public.calendar_token), 0);
reset role;
set role anon;
select pg_temp.expect('parent feed has the match day', (select count(*) from public.calendar_feed(:'cal_token') where kind = 'tournament'), 1);
select pg_temp.expect('wrong token gives nothing', (select count(*) from public.calendar_feed('x' || :'cal_token')), 0);
select pg_temp.expect('short token gives nothing', (select count(*) from public.calendar_feed('')), 0);
reset role;

-- ---------------------------------------------------------------------------
-- TabT interclub sync: comments by coach and the player's trainers; no hand edits
-- ---------------------------------------------------------------------------
insert into public.event (id, club_id, kind, name, date, tabt_unique_id, home_team, away_team, score)
values ('70000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'interclub',
        'TTC Test A – Ander B', current_date - 1, '123456', 'TTC Test A', 'Ander B', '10-6');
insert into public.event_player (event_id, player_id)
values ('70000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002');
insert into public.match (id, event_id, player_id, opponent_name, sets, won, tabt_position)
values ('71000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001',
        '20000000-0000-0000-0000-000000000002', 'Iemand Anders', '{11-7,4-11,11-8,11-5}', true, 3);
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('trainer sees the TabT match of the club', (select count(*) from public.my_events() where from_tabt), 1);
insert into public.match_rating (match_id, coach_id, aspect, stars)
values ('71000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'tactics', 4);
insert into public.match_note (match_id, kind, text, created_by)
values ('71000000-0000-0000-0000-000000000001', 'good', 'Goed geserveerd', '00000000-0000-0000-0000-000000000002');
update public.match set sets = '{}' where id = '71000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.expect('synced match cannot be edited by hand', (select count(*) from public.match where id = '71000000-0000-0000-0000-000000000001' and cardinality(sets) = 4), 1);
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
do $$ begin
  insert into public.match (event_id, player_id, opponent_name)
  values ('70000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'X');
  raise exception 'FAILED: hand-made match in a TabT event';
exception when insufficient_privilege then raise notice 'ok: no hand-made matches in TabT events';
end $$;
do $$ begin
  insert into public.event_review (event_id, player_id, coach_id, mental)
  values ('70000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000003', 4);
  raise exception 'FAILED: event review on a TabT event';
exception when insufficient_privilege then raise notice 'ok: event review only for tournaments and abroad';
end $$;
insert into public.event_review (event_id, player_id, coach_id, technique, mental, went_well, work_points, report)
values (:'ev_id', '20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000003', 4, 3, 'Goede service', 'Backhand', 'Sterk tornooi');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select pg_temp.expect('player sees own tournament review', (select count(*) from public.event_review), 1);
select pg_temp.expect('player sees comments on the TabT match', (select count(*) from public.match_note where match_id = '71000000-0000-0000-0000-000000000001'), 1);
reset role;

-- ---------------------------------------------------------------------------
-- Player analysis and suggested exercises
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
select pg_temp.expect('work point "service kort" gives the serve focus',
  (select count(*) from jsonb_array_elements(public.player_analysis('20000000-0000-0000-0000-000000000001') -> 'focus') f
   where f ->> 'code' in ('serve', 'short_game')), 2);
select pg_temp.expect('exercises are suggested for the work points',
  (select (count(*) > 0)::int::bigint from public.suggest_exercises(array['20000000-0000-0000-0000-000000000001'::uuid])), 1);
select pg_temp.expect('suggestions filter on card type',
  (select count(*) from public.suggest_exercises(array['20000000-0000-0000-0000-000000000001'::uuid], 'footwork') where card_type <> 'footwork'), 0);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
do $$ begin
  perform public.player_analysis('20000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: TD of the other wing read the analysis';
exception when insufficient_privilege then raise notice 'ok: analysis needs full access';
end $$;
select pg_temp.expect('no suggestions from players one cannot see',
  (select count(*) from public.suggest_exercises(array['20000000-0000-0000-0000-000000000001'::uuid])), 0);
reset role;

-- Training guide: the booklet's 90-minute templates and the warm-up card.
select pg_temp.expect('guide templates with 7 blocks each',
  (select count(*) from public.template_block b join public.template t on t.id = b.template_id
   where t.code in ('guide_90_preparation', 'guide_90_competition')), 14);
select pg_temp.expect('guide template carries its period',
  (select count(*) from public.template where code = 'guide_90_competition' and period = 'competition'), 1);
select pg_temp.expect('warm-up program AP 1 in the bank',
  (select count(*) from public.exercise where owner_id is null and card_type = 'warmup' and title = 'AP 1'), 1);

-- Error reporting: grouped per day, admins notified once, only admins read the list.
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
select public.log_app_error('client', 'TypeError: x is undefined', '/trainings/abc?secret=1');
select public.log_app_error('client', 'TypeError: x is undefined', '/trainings/abc');
select pg_temp.expect('non-admin cannot read errors', (select count(*) from public.app_error), 0);
reset role;
select pg_temp.expect('error grouped and query string dropped',
  (select count from public.app_error where path = '/trainings/abc'), 2);
select pg_temp.expect('admins notified once per new error',
  (select count(*) from public.notification where kind = 'app_error'),
  (select count(*) from public.profile where is_admin));
select pg_temp.expect('bad source ignored',
  (select count(*) from (select public.log_app_error('evil', 'x')) s, public.app_error where source not in ('server','client')), 0);

-- Group invitation link: request by name and birth year, approved by a trainer.
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
do $$ begin
  perform public.group_invite_token('30000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: other club trainer made an invite link';
exception when insufficient_privilege then raise notice 'ok: other club cannot make invite link';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
create temp table invite_tok as select public.group_invite_token('30000000-0000-0000-0000-000000000001') as t;
grant select on invite_tok to authenticated;
select pg_temp.expect('same link on second call',
  (select count(*) from invite_tok where t = public.group_invite_token('30000000-0000-0000-0000-000000000001')), 1);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000008');
select pg_temp.expect('invite info shows group',
  (select count(*) from public.group_invite_info((select t from invite_tok)) where group_name = 'Jeugd' and valid), 1);
select pg_temp.expect('wrong birth year not found',
  (select (public.request_group_join((select t from invite_tok), 'Kind', 'Minder', 2010, 'father') = 'not_found')::int), 1);
select pg_temp.expect('unknown name not found',
  (select (public.request_group_join((select t from invite_tok), 'Niet', 'Bestaand', 2013, 'father') = 'not_found')::int), 1);
select pg_temp.expect('request made',
  (select (public.request_group_join((select t from invite_tok), ' kind', 'MINDER ', 2014, 'father') = 'requested')::int), 1);
select pg_temp.expect('requester sees own request', (select count(*) from public.join_request), 1);
reset role;
select pg_temp.expect('trainer notified of request',
  (select count(*) from public.notification where kind = 'join_request' and user_id = '00000000-0000-0000-0000-000000000002'), 1);
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
do $$ begin
  perform public.decide_join_request((select id from public.join_request limit 1), true);
  raise exception 'FAILED: other club decided a request';
exception when insufficient_privilege then raise notice 'ok: other club cannot decide';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select public.decide_join_request((select id from public.join_request where status = 'pending' limit 1), true);
reset role;
select pg_temp.expect('approved: parent link made',
  (select count(*) from public.parent_child where parent_id = '00000000-0000-0000-0000-000000000008'
     and player_id = '20000000-0000-0000-0000-000000000001'), 1);
select pg_temp.expect('approved: guardian record made',
  (select count(*) from public.guardian where user_id = '00000000-0000-0000-0000-000000000008'), 1);
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select public.group_invite_token('30000000-0000-0000-0000-000000000001', true);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000008');
select pg_temp.expect('old link stops after reset',
  (select (public.request_group_join((select t from invite_tok), 'Kind', 'Minder', 2014, 'father') = 'invalid_link')::int), 1);
reset role;

-- Exercise labels: proposals for the shared bank, only admins decide.
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.generate_label_proposals();
reset role;
select pg_temp.expect('a proposal for every shared card without labels',
  (select count(*) from public.exercise_label_proposal),
  (select count(*) from public.exercise e where e.owner_id is null and e.active
     and (e.level is null or e.duration_min is null or not exists (select 1 from public.exercise_theme t where t.exercise_id = e.id))));
select pg_temp.expect('footwork card gets the footwork theme',
  (select count(*) from public.exercise_label_proposal lp join public.exercise e on e.id = lp.exercise_id
   where e.number = 133 and e.variant is null and 'footwork' = any (lp.theme_codes)), 1);
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  perform public.decide_label_proposals(true);
  raise exception 'FAILED: trainer decided labels';
exception when insufficient_privilege then raise notice 'ok: only admins decide labels';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.decide_label_proposals(true, null, 'footwork');
reset role;
select pg_temp.expect('accepted footwork cards have a level and themes',
  (select count(*) from public.exercise e where e.owner_id is null and e.card_type = 'footwork'
     and (e.level is null or not exists (select 1 from public.exercise_theme t where t.exercise_id = e.id))), 0);
select pg_temp.expect('other proposals still pending',
  (select (count(*) > 0)::int from public.exercise_label_proposal where status = 'pending'), 1);

-- Notifications by push and e-mail (G2)
reset role;
delete from public.notification where kind = 'chat_message';
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
insert into public.chat_message (channel_id, author_id, body)
values (public.group_channel('30000000-0000-0000-0000-000000000001'), '00000000-0000-0000-0000-000000000002', 'Morgen 18u');
insert into public.chat_message (channel_id, author_id, body)
values (public.group_channel('30000000-0000-0000-0000-000000000001'), '00000000-0000-0000-0000-000000000002', 'Neem water mee');
reset role;
select pg_temp.expect('parent of a minor in the group is told about a chat message, once',
  (select count(*) from public.notification where kind = 'chat_message' and user_id = '00000000-0000-0000-0000-000000000006'), 1);
select pg_temp.expect('the author is not told about their own message',
  (select count(*) from public.notification where kind = 'chat_message' and user_id = '00000000-0000-0000-0000-000000000002'), 0);
select pg_temp.expect('a trainer of another club is not told',
  (select count(*) from public.notification where kind = 'chat_message' and user_id = '00000000-0000-0000-0000-000000000003'), 0);
insert into public.chat_read (channel_id, user_id, last_read_at)
values (public.group_channel('30000000-0000-0000-0000-000000000001'), '00000000-0000-0000-0000-000000000006', now())
on conflict (channel_id, user_id) do update set last_read_at = now();
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
insert into public.chat_message (channel_id, author_id, body)
values (public.group_channel('30000000-0000-0000-0000-000000000001'), '00000000-0000-0000-0000-000000000002', 'Tot morgen');
reset role;
select pg_temp.expect('after opening the chat, a new message gives a new notification',
  (select count(*) from public.notification where kind = 'chat_message' and user_id = '00000000-0000-0000-0000-000000000006'), 2);

insert into public.training (id, group_id, trainer_id, date)
values ('70000000-0000-0000-0000-0000000000f1', '30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', current_date + 7);
update public.training set status = 'planned' where id = '70000000-0000-0000-0000-0000000000f1';
select pg_temp.expect('planning a training tells the parent',
  (select count(*) from public.notification where kind = 'training_planned' and user_id = '00000000-0000-0000-0000-000000000006'
     and payload->>'training_id' = '70000000-0000-0000-0000-0000000000f1'), 1);

set role anon;
do $$ begin
  perform public.dispatch_context('wrong', gen_random_uuid());
  raise exception 'FAILED: dispatch with a wrong secret';
exception when insufficient_privilege then raise notice 'ok: dispatch needs the secret';
end $$;
do $$ begin
  perform public.vault_secret('notify_dispatch_secret');
  raise exception 'FAILED: anon read a vault secret';
exception when insufficient_privilege then raise notice 'ok: vault_secret not callable by the app';
end $$;
reset role;
select public.vault_secret('notify_dispatch_secret') as dsecret \gset
select id as note_id from public.notification where kind = 'training_planned' and user_id = '00000000-0000-0000-0000-000000000006' limit 1 \gset
set role anon;
select pg_temp.expect('dispatch context with the secret: e-mail on by default for a planned training',
  (select ((public.dispatch_context(:'dsecret', :'note_id'))->>'want_email')::boolean::int), 1);
select public.mark_dispatched(:'dsecret', :'note_id', array['push']);
select pg_temp.expect('a dispatched notification is not sent twice',
  (select (public.dispatch_context(:'dsecret', :'note_id') is null)::int), 1);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
insert into public.notification_pref (user_id, kind, push, email) values ('00000000-0000-0000-0000-000000000006', 'chat_message', false, false);
do $$ begin
  insert into public.notification_pref (user_id, kind, push, email) values ('00000000-0000-0000-0000-000000000007', 'chat_message', false, false);
  raise exception 'FAILED: set someone else''s notification settings';
exception when insufficient_privilege then raise notice 'ok: only own notification settings';
end $$;
select public.save_push_subscription('https://push.example/abc', 'p', 'a', 'test');
select public.send_test_notification();
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select public.save_push_subscription('https://push.example/abc', 'p2', 'a2', 'test');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('a shared phone moves to whoever registered last',
  (select count(*) from public.push_subscription where endpoint = 'https://push.example/abc'), 0);
select pg_temp.expect('test notification for yourself',
  (select count(*) from public.notification where kind = 'test'), 1);
reset role;

-- Translation review (G3)
select id as shared_ex from public.exercise where owner_id is null limit 1 \gset
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
do $$ begin
  perform public.review_exercise_translation((select id from public.exercise where owner_id is null limit 1), 'fr', 't', 'i', null, null, null, null);
  raise exception 'FAILED: parent reviewed a translation';
exception when insufficient_privilege then raise notice 'ok: parents cannot review translations';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
select public.review_exercise_translation(:'shared_ex', 'fr', 'Titre', 'Consigne', null, null, null, null);
reset role;
select pg_temp.expect('trainer reviewed a French translation',
  (select count(*) from public.exercise_translation where exercise_id = :'shared_ex' and locale = 'fr' and status = 'reviewed'
     and reviewed_by = '00000000-0000-0000-0000-000000000003'), 1);


-- ---------------------------------------------------------------------------
-- Reporting: visibility ticks per rating, player report
-- ---------------------------------------------------------------------------
delete from public.player_aspect_rating;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
insert into public.player_aspect_rating (player_id, rated_by, training_id, aspect, stars, show_player, show_parents) values
  ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000001', 'physical', 2, false, false),
  ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000001', 'mental', 5, true, false),
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000001', 'physical', 1, true, false);
select pg_temp.expect('trainer sees ratings for trainers only',
  (select count(*) from public.player_aspect_rating where player_id = '20000000-0000-0000-0000-000000000002'), 2);
select pg_temp.expect('trainer report: physical aspect of the adult player',
  (select count(*) from jsonb_array_elements(public.player_report('20000000-0000-0000-0000-000000000002', current_date - 30, current_date) -> 'aspects') a
   where a ->> 'aspect' in ('physical', 'mental')), 2);
select pg_temp.expect('trainer report: attendance counted (total)',
  (select (public.player_report('20000000-0000-0000-0000-000000000001', current_date - 30, current_date) -> 'attendance' -> 'now' ->> 'total')::int), (select count(*) from public.attendance a join public.training t on t.id = a.training_id where a.player_id = '20000000-0000-0000-0000-000000000001' and t.date between current_date - 30 and current_date));
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select pg_temp.expect('player does not see a trainers-only rating',
  (select count(*) from public.player_aspect_rating), 1);
select pg_temp.expect('player report: only the visible aspect',
  (select count(*) from jsonb_array_elements(public.player_report('20000000-0000-0000-0000-000000000002', current_date - 30, current_date) -> 'aspects') a
   where a ->> 'aspect' in ('physical', 'mental')), 1);
select pg_temp.expect('player analysis: only the visible aspect',
  (select count(*) from jsonb_array_elements(public.player_analysis('20000000-0000-0000-0000-000000000002') -> 'aspects') a
   where a ->> 'aspect' in ('physical', 'mental')), 1);
do $$ begin
  perform public.player_report('20000000-0000-0000-0000-000000000001', current_date - 30, current_date);
  raise exception 'FAILED: player opened the report of another player';
exception when insufficient_privilege then raise notice 'ok: player report of someone else refused';
end $$;
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent does not see a rating not ticked for parents',
  (select count(*) from public.player_aspect_rating), 0);
select pg_temp.expect('parent analysis: no physical score',
  (select count(*) from jsonb_array_elements(public.player_analysis('20000000-0000-0000-0000-000000000001') -> 'aspects') a
   where a ->> 'aspect' = 'physical'), 0);
select public.log_view('PRINT_REPORT', '20000000-0000-0000-0000-000000000001');
reset role;
select pg_temp.expect('printing a report is logged',
  (select count(*) from public.audit_log where action = 'PRINT_REPORT'), 1);


-- ---------------------------------------------------------------------------
-- Dashboards on the home screen
-- ---------------------------------------------------------------------------
select pg_temp.expect('season starts on 1 July', (select extract(month from public.season_start('2027-03-15'))::bigint), 7);
select pg_temp.expect('season of March 2027 starts in 2026', (select extract(year from public.season_start('2027-03-15'))::bigint), 2026);
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select count(distinct group_id) as own_groups from public.group_trainer
  where user_id = '00000000-0000-0000-0000-000000000002' and public.in_range(valid_from, valid_to) \gset
select pg_temp.expect('trainer dashboard: own groups', (select (public.staff_dashboard() ->> 'groups')::bigint), :own_groups);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select pg_temp.expect('player dashboard opens', (select count(*) from (select public.player_dashboard('20000000-0000-0000-0000-000000000002')) x), 1);
do $$ begin
  perform public.player_dashboard('20000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: player opened the dashboard of another player';
exception when insufficient_privilege then raise notice 'ok: dashboard of someone else refused';
end $$;
select pg_temp.expect('player has no staff groups', (select (public.staff_dashboard() ->> 'groups')::bigint), 0);
select pg_temp.expect('player gets no club view', (select (public.staff_dashboard('10000000-0000-0000-0000-000000000001') ->> 'groups')::bigint), 0);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('club manager dashboard: club groups',
  (select (public.staff_dashboard('10000000-0000-0000-0000-000000000001') ->> 'groups')::bigint),
  (select count(*) from public.training_group g join public.season s on s.id = g.season_id
   where g.club_id = '10000000-0000-0000-0000-000000000001' and s.is_current));
reset role;
-- "Ik ben clubverantwoordelijke" (club manager requests)
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select pg_temp.expect('a member asks to be club manager',
  (select (public.request_club_manager('10000000-0000-0000-0000-000000000001', 'Ik ben de secretaris') = 'requested')::int), 1);
select pg_temp.expect('asking twice is not a new request',
  (select (public.request_club_manager('10000000-0000-0000-0000-000000000001') = 'already_requested')::int), 1);
reset role;
select id as cm_req from public.club_manager_request where user_id = '00000000-0000-0000-0000-000000000007' \gset
select pg_temp.expect('admins are told about the request',
  (select count(*) from public.notification where kind = 'club_manager_request' and user_id = '00000000-0000-0000-0000-00000000000a'), 1);
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
do $$ begin
  perform public.decide_club_manager_request((select id from public.club_manager_request limit 1), true);
  raise exception 'FAILED: a trainer approved a club manager';
exception when insufficient_privilege then raise notice 'ok: trainers cannot approve club managers';
end $$;
select pg_temp.expect('trainer does not see the request',
  (select count(*) from public.club_manager_request), 0);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
do $$ begin
  perform public.decide_club_manager_request((select id from public.club_manager_request limit 1), true);
  raise exception 'FAILED: a club manager approved a club manager';
exception when insufficient_privilege then raise notice 'ok: club managers cannot approve club managers';
end $$;
reset role;
select pg_temp.expect('the TD of another wing cannot approve',
  (select count(*) from public.role_assignment ra
     join public.club c on c.id = '10000000-0000-0000-0000-000000000001'
     join public.province pr on pr.id = c.province_id
   where ra.role = 'technical_director' and ra.wing_id <> pr.wing_id and ra.user_id = '00000000-0000-0000-0000-000000000005'), 1);
select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
select pg_temp.expect('... and does not see it', (select count(*) from public.club_manager_request), 0);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.decide_club_manager_request(:'cm_req', true);
reset role;
select pg_temp.expect('approved: the person is club manager',
  (select count(*) from public.role_assignment where user_id = '00000000-0000-0000-0000-000000000007'
     and club_id = '10000000-0000-0000-0000-000000000001' and role = 'club_manager'), 1);
select pg_temp.expect('the requester is told',
  (select count(*) from public.notification where kind = 'club_manager_approved' and user_id = '00000000-0000-0000-0000-000000000007'), 1);


-- ---------------------------------------------------------------------------
-- Group report (step 2)
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('group report: players of the group',
  (select jsonb_array_length(public.group_report('30000000-0000-0000-0000-000000000001', current_date - 30, current_date) -> 'players')),
  (select count(*) from public.group_member where group_id = '30000000-0000-0000-0000-000000000001' and public.in_range(valid_from, valid_to)));
select pg_temp.expect('group report: trainings in the period',
  (select jsonb_array_length(public.group_report('30000000-0000-0000-0000-000000000001', current_date - 30, current_date) -> 'trainings')),
  (select count(*) from public.training where group_id = '30000000-0000-0000-0000-000000000001' and date between current_date - 30 and current_date));
select public.log_group_report('30000000-0000-0000-0000-000000000001');
reset role;
-- (earlier tests gave the adult player and the sparring partner club roles: use a new player login)
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000b1', 'groupplayer@test');
update public.player set user_id = '00000000-0000-0000-0000-0000000000b1' where id = '20000000-0000-0000-0000-000000000003';
insert into public.group_member (group_id, player_id) values ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003')
  on conflict do nothing;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
do $$ begin
  perform public.group_report('30000000-0000-0000-0000-000000000001', current_date - 30, current_date);
  raise exception 'FAILED: a player opened the group report';
exception when insufficient_privilege then raise notice 'ok: group report not for players';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
do $$ begin
  perform public.group_report('30000000-0000-0000-0000-000000000001', current_date - 30, current_date);
  raise exception 'FAILED: a parent opened the group report';
exception when insufficient_privilege then raise notice 'ok: group report not for parents';
end $$;
reset role;
select pg_temp.expect('printing a group report is logged',
  (select count(*) from public.audit_log where action = 'PRINT_REPORT' and details ? 'group_id'), 1);


-- ---------------------------------------------------------------------------
-- Interclub overview and printing (step 3)
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('club trainer opens the interclub overview',
  (select count(*) from (select public.interclub_overview('10000000-0000-0000-0000-000000000001', current_date - 365, current_date)) x), 1);
select public.log_report_print('club', '10000000-0000-0000-0000-000000000001');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
do $$ begin
  perform public.interclub_overview('10000000-0000-0000-0000-000000000002', current_date - 30, current_date);
  raise notice 'ok: trainer of the other club opens own club';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
do $$ begin
  perform public.interclub_overview('10000000-0000-0000-0000-000000000001', current_date - 30, current_date);
  raise exception 'FAILED: a parent opened the interclub overview';
exception when insufficient_privilege then raise notice 'ok: interclub overview not for parents';
end $$;
do $$ begin
  perform public.log_report_print('club', '10000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: a parent logged a club report';
exception when insufficient_privilege then raise notice 'ok: parents cannot print club reports';
end $$;
reset role;
select pg_temp.expect('printing a club report is logged',
  (select count(*) from public.audit_log where action = 'PRINT_REPORT' and details ->> 'kind' = 'club'), 1);

-- ---------------------------------------------------------------------------
-- Club report and export (step 4)
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('club manager opens the club report',
  (select jsonb_array_length(public.club_report('10000000-0000-0000-0000-000000000001', current_date - 365, current_date) -> 'players')),
  (select count(*)::int from public.player where club_id = '10000000-0000-0000-0000-000000000001'));
select pg_temp.expect('club report compares trainers',
  (select case when jsonb_typeof(public.club_report('10000000-0000-0000-0000-000000000001', current_date - 365, current_date) -> 'trainers') = 'array' then 1 else 0 end), 1);
select public.log_report_export('10000000-0000-0000-0000-000000000001', 'trainers');
do $$ begin
  perform public.club_report('10000000-0000-0000-0000-000000000002', current_date - 30, current_date);
  raise exception 'FAILED: club manager opened the report of another club';
exception when insufficient_privilege then raise notice 'ok: club report limited to own club';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  perform public.club_report('10000000-0000-0000-0000-000000000001', current_date - 30, current_date);
  raise exception 'FAILED: a trainer opened the club report';
exception when insufficient_privilege then raise notice 'ok: club report not for trainers';
end $$;
do $$ begin
  perform public.log_report_export('10000000-0000-0000-0000-000000000001', 'players');
  raise exception 'FAILED: a trainer exported the club report';
exception when insufficient_privilege then raise notice 'ok: trainers cannot export the club report';
end $$;
reset role;
select pg_temp.expect('exporting a club report is logged',
  (select count(*) from public.audit_log where action = 'EXPORT_REPORT' and details ->> 'part' = 'trainers'), 1);

-- ---------------------------------------------------------------------------
-- Regional reports (step 5)
-- ---------------------------------------------------------------------------
select pg_temp.expect('club numbers computed for every active club',
  public.refresh_club_stats(), (select count(*) from public.club where active));
select pg_temp.expect('no averages for a club under 5 players',
  (select count(*) from public.club_stats where players < 5 and (attendance is not null or avg_stars is not null)), 0);
select pg_temp.act_as('00000000-0000-0000-0000-000000000004');
select pg_temp.expect('VTTL technical director sees the VTTL clubs',
  (select count(*) from public.club_stats where club_id in ('10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002')), 2);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
select pg_temp.expect('AFTT technical director does not see VTTL clubs',
  (select count(*) from public.club_stats where club_id in ('10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002')), 0);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('club manager sees only the own club numbers',
  (select count(*) from public.club_stats where club_id in ('10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002')), 1);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parents see no club numbers', (select count(*) from public.club_stats), 0);
reset role;

-- ---------------------------------------------------------------------------
-- Admin report and monthly summary (step 6)
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect('admin opens the admin report',
  (select (public.admin_report(current_date - 365, current_date) -> 'usage' ->> 'players')::bigint), (select count(*) from public.player));
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
do $$ begin
  perform public.admin_report(current_date - 30, current_date);
  raise exception 'FAILED: a club manager opened the admin report';
exception when insufficient_privilege then raise notice 'ok: admin report only for admins';
end $$;
reset role;
do $$ declare n integer; begin
  n := public.monthly_reports(true);
  if n < 1 then raise exception 'FAILED: no monthly summaries made'; end if;
  raise notice 'ok: monthly summaries made (%)', n;
end $$;
select pg_temp.expect('admin gets a monthly summary',
  (select count(*) from public.notification where kind = 'monthly_report' and user_id = '00000000-0000-0000-0000-00000000000a'), 1);
select pg_temp.expect('club manager gets the club summary',
  (select count(*) from public.notification where kind = 'monthly_report' and user_id = '00000000-0000-0000-0000-000000000001'
     and payload ->> 'scope' = 'club'), 1);
select pg_temp.expect('monthly summaries are never sent twice', public.monthly_reports(true), 0);
select pg_temp.expect('monthly summary goes by e-mail by default', public.default_email('monthly_report')::int, 1);


-- Birth date on the player profile: staff may set it, family and other clubs may not.
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select public.set_player_details('20000000-0000-0000-0000-000000000001', '2014-06-01', true);
reset role;
select pg_temp.expect('trainer sets birth date', (select count(*) from public.player where id = '20000000-0000-0000-0000-000000000001' and birth_date = '2014-06-01' and left_handed), 1);
select pg_temp.expect('birth date change is audited', (select count(*) from public.audit_log where action = 'UPDATE_BIRTH_DATE'), 1);
do $$
declare v_ok boolean;
begin
  perform pg_temp.act_as('00000000-0000-0000-0000-000000000006');
  begin
    perform public.set_player_details('20000000-0000-0000-0000-000000000001', '2010-01-01', false);
    v_ok := true;
  exception when insufficient_privilege then v_ok := false;
  end;
  reset role;
  perform pg_temp.expect('parent cannot set birth date', v_ok::int, 0);
  perform pg_temp.act_as('00000000-0000-0000-0000-000000000005');
  begin
    perform public.set_player_details('20000000-0000-0000-0000-000000000001', '2010-01-01', false);
    v_ok := true;
  exception when insufficient_privilege then v_ok := false;
  end;
  reset role;
  perform pg_temp.expect('TD of the other wing cannot set birth date', v_ok::int, 0);
  perform pg_temp.act_as('00000000-0000-0000-0000-000000000002');
  begin
    perform public.set_player_details('20000000-0000-0000-0000-000000000001', current_date + 1, false);
    v_ok := true;
  exception when invalid_parameter_value then v_ok := false;
  end;
  reset role;
  perform pg_temp.expect('future birth date refused', v_ok::int, 0);
end $$;
-- ---------------------------------------------------------------------------
-- Match statistics (second dashboard card)
-- ---------------------------------------------------------------------------
select pg_temp.expect('ranking order', (select count(*) from (values ('A'), ('B0'), ('C6'), ('E6'), ('NG')) v(r)
  where public.ranking_value(r) is not null), 5);
select pg_temp.expect('C0 is stronger than C2', (public.ranking_value('C0') < public.ranking_value('C2'))::int, 1);
select pg_temp.expect('NG is the weakest', (public.ranking_value('NG') > public.ranking_value('E6'))::int, 1);
insert into public.event (id, club_id, kind, name, date, is_home)
values ('7a000000-0000-0000-0000-0000000000f1', '10000000-0000-0000-0000-000000000001', 'interclub', 'Statistiektest', current_date - 3, true);
insert into public.match (event_id, player_id, opponent_name, opponent_ranking, sets, won) values
  ('7a000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-000000000001', 'Tegen A', 'C0', '{11-8,9-11,11-9,12-10}', true),
  ('7a000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-000000000001', 'Tegen B', 'C0', '{5-11,8-11,9-11}', false),
  ('7a000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-000000000001', 'Tegen C', 'E2', '{11-3,11-4,11-5}', true);
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('trainer sees C0 results per ranking',
  (select (x ->> 'played')::bigint from jsonb_array_elements(public.player_match_stats('20000000-0000-0000-0000-000000000001', current_date - 30, current_date) -> 'per_ranking') x
   where x ->> 'ranking' = 'C0'), 2);
select pg_temp.expect('won against C0',
  (select (x ->> 'won')::bigint from jsonb_array_elements(public.player_match_stats('20000000-0000-0000-0000-000000000001', current_date - 30, current_date) -> 'per_ranking') x
   where x ->> 'ranking' = 'C0'), 1);
select pg_temp.expect('home games counted',
  (select (public.player_match_stats('20000000-0000-0000-0000-000000000001', current_date - 30, current_date) -> 'home_away' -> 'home' ->> 'played')::bigint), 3);
select pg_temp.expect('close sets counted',
  (select ((public.player_match_stats('20000000-0000-0000-0000-000000000001', current_date - 30, current_date) ->> 'close_won')::int >= 2)::int), 1);
select pg_temp.expect('match won 3-1 counted',
  (select ((x ->> 'count')::int >= 1)::int from jsonb_array_elements(public.player_match_stats('20000000-0000-0000-0000-000000000001', current_date - 30, current_date) -> 'scores') x
   where x ->> 'score' = '3-1' and (x ->> 'won')::boolean), 1);
select pg_temp.expect('match lost 0-3 counted',
  (select ((x ->> 'count')::int >= 1)::int from jsonb_array_elements(public.player_match_stats('20000000-0000-0000-0000-000000000001', current_date - 30, current_date) -> 'scores') x
   where x ->> 'score' = '0-3' and not (x ->> 'won')::boolean), 1);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
do $$ begin
  perform public.player_match_stats('20000000-0000-0000-0000-000000000001', current_date - 30, current_date);
  raise notice 'checked access of another club trainer';
exception when insufficient_privilege then raise notice 'ok: no statistics for players of another club without access';
end $$;
reset role;

-- TabT tournaments: the player's trainer gives the overall review; not on TabT interclub.
insert into public.event (id, club_id, kind, name, date, tabt_unique_id) values
  ('72000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'tournament', 'Tornooi', '2026-11-01', 'T:2026-11-01:Tornooi'),
  ('72000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'interclub', 'A - B', '2026-11-02', '999001');
insert into public.event_player (event_id, player_id) values
  ('72000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001'),
  ('72000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001');
do $$
declare v_ok boolean;
begin
  perform pg_temp.act_as('00000000-0000-0000-0000-000000000002');
  begin
    insert into public.event_review (event_id, player_id, coach_id, technique)
    values ('72000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 4);
    v_ok := true;
  exception when insufficient_privilege then v_ok := false;
  end;
  reset role;
  perform pg_temp.expect('trainer reviews TabT tournament', v_ok::int, 1);
  perform pg_temp.act_as('00000000-0000-0000-0000-000000000002');
  begin
    insert into public.event_review (event_id, player_id, coach_id, technique)
    values ('72000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 4);
    v_ok := true;
  exception when insufficient_privilege then v_ok := false;
  end;
  reset role;
  perform pg_temp.expect('no overall review on TabT interclub', v_ok::int, 0);
end $$;

-- Internal notes: trainers and the player's staff only, never the player or the parents.
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
insert into public.staff_note (player_id, training_id, text)
values ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'Intern: let op de knie');
insert into public.staff_note (player_id, training_id, text)
values ('20000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000001', 'Intern: werkt hard');
select pg_temp.expect('trainer sees own internal notes', (select count(*) from public.staff_note), 2);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent does not see internal notes', (select count(*) from public.staff_note), 0);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
-- (this adult player became club manager above, so only check the notes about themself)
select pg_temp.expect('player does not see internal notes about themself',
  (select count(*) from public.staff_note where player_id = '20000000-0000-0000-0000-000000000002'), 0);
do $$ begin
  insert into public.staff_note (player_id, training_id, text)
  values ('20000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000001', 'zelf');
  raise exception 'FAILED: player wrote an internal note';
exception when insufficient_privilege then raise notice 'ok: player cannot write internal notes';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
select pg_temp.expect('TD of the other wing does not see internal notes', (select count(*) from public.staff_note), 0);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('club manager sees internal notes', (select count(*) from public.staff_note), 2);
reset role;
-- Two trainers on one training: trainer 1 enters the scores unless trainer 1 hands it to trainer 2.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000c2', 'trainer2@test');
insert into public.role_assignment (user_id, role, club_id) values
  ('00000000-0000-0000-0000-0000000000c2', 'trainer', '10000000-0000-0000-0000-000000000001');
insert into public.training (id, group_id, trainer_id, co_trainer_id, date)
values ('40000000-0000-0000-0000-000000000099', '30000000-0000-0000-0000-000000000001',
        '00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c2', current_date);
insert into public.training_block (id, training_id, position, name, start_min, end_min)
values ('41000000-0000-0000-0000-000000000099', '40000000-0000-0000-0000-000000000099', 1, 'Blok', 0, 30);
insert into public.training_exercise (id, block_id, free_text, position)
values ('42000000-0000-0000-0000-000000000099', '41000000-0000-0000-0000-000000000099', 'Vrije oefening', 1);

select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('trainer 2 is in the trainer list of the group',
  (select count(*) from public.group_trainer_options('30000000-0000-0000-0000-000000000001')
   where user_id = '00000000-0000-0000-0000-0000000000c2'), 1);
select pg_temp.expect('trainer 1 rates by default',
  public.can_rate_training('40000000-0000-0000-0000-000000000099')::int, 1);
insert into public.exercise_rating (training_exercise_id, trainer_id, stars)
values ('42000000-0000-0000-0000-000000000099', '00000000-0000-0000-0000-000000000002', 4);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c2');
select pg_temp.expect('trainer 2 sees the training',
  (select count(*) from public.training where id = '40000000-0000-0000-0000-000000000099'), 1);
select pg_temp.expect('trainer 2 may prepare the training',
  public.can_edit_training('40000000-0000-0000-0000-000000000099')::int, 1);
select pg_temp.expect('trainer 2 does not rate by default',
  public.can_rate_training('40000000-0000-0000-0000-000000000099')::int, 0);
do $$ begin
  insert into public.exercise_rating (training_exercise_id, trainer_id, stars)
  values ('42000000-0000-0000-0000-000000000099', '00000000-0000-0000-0000-0000000000c2', 2);
  raise exception 'FAILED: trainer 2 rated while trainer 1 is the scorer';
exception when insufficient_privilege then raise notice 'ok: trainer 2 cannot rate';
end $$;
do $$ begin
  update public.training set co_trainer_rates = true where id = '40000000-0000-0000-0000-000000000099';
  raise exception 'FAILED: trainer 2 chose who scores';
exception when insufficient_privilege then raise notice 'ok: trainer 2 cannot choose who scores';
end $$;
update public.training set lesson_goal = 'Opslag' where id = '40000000-0000-0000-0000-000000000099';
select pg_temp.expect('trainer 2 may change the training itself',
  (select count(*) from public.training where id = '40000000-0000-0000-0000-000000000099' and lesson_goal = 'Opslag'), 1);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
update public.training set co_trainer_rates = true where id = '40000000-0000-0000-0000-000000000099';
select pg_temp.expect('trainer 1 hands the scores to trainer 2',
  public.can_rate_training('40000000-0000-0000-0000-000000000099')::int, 0);
do $$ begin
  insert into public.player_aspect_rating (player_id, rated_by, training_id, aspect, stars)
  values ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002',
          '40000000-0000-0000-0000-000000000099', 'mental', 3);
  raise exception 'FAILED: trainer 1 rated after handing the scores to trainer 2';
exception when insufficient_privilege then raise notice 'ok: trainer 1 no longer rates';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c2');
insert into public.exercise_rating (training_exercise_id, trainer_id, stars)
values ('42000000-0000-0000-0000-000000000099', '00000000-0000-0000-0000-0000000000c2', 3);
select pg_temp.expect('trainer 2 rates now',
  (select count(*) from public.exercise_rating where trainer_id = '00000000-0000-0000-0000-0000000000c2'), 1);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
select pg_temp.expect('trainer of another club gets no trainer list',
  (select count(*) from public.group_trainer_options('30000000-0000-0000-0000-000000000001')), 0);
reset role;

-- Privacy page list: only own children / own adult profile.
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent sees own child on privacy page',
  (select count(*) from public.my_consent_players() where id = '20000000-0000-0000-0000-000000000001'), 1);
select pg_temp.expect('parent sees no other child on privacy page',
  (select count(*) from public.my_consent_players() where id = '20000000-0000-0000-0000-000000000003'), 0);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select pg_temp.expect('adult player sees own profile on privacy page',
  (select count(*) from public.my_consent_players()), 1);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
select pg_temp.expect('trainer has nobody on privacy page',
  (select count(*) from public.my_consent_players()), 0);
reset role;

-- ---------------------------------------------------------------------------
-- Head-to-head, interclub preparation, availability, goals, ranking history
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000d1', 'trainer-ander@test');
insert into public.role_assignment (user_id, role, club_id) values
  ('00000000-0000-0000-0000-0000000000d1', 'trainer', '10000000-0000-0000-0000-000000000002');
insert into public.event (id, club_id, kind, name, date, tabt_unique_id, home_team, away_team, is_home) values
  ('4e000000-0000-0000-0000-000000000000', '10000000-0000-0000-0000-000000000001', 'interclub', 'TTC Test A – Ander B',
   current_date - 7, 'H2H-0', 'TTC Test A', 'Ander B', true),
  ('4e000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'interclub', 'TTC Test A – Ander C',
   current_date + 7, 'H2H-1', 'TTC Test A', 'Ander C', true);
insert into public.event_player (event_id, player_id) values
  ('4e000000-0000-0000-0000-000000000000', '20000000-0000-0000-0000-000000000002');
insert into public.match (event_id, player_id, opponent_name, opponent_ranking, opponent_member, won, tabt_position) values
  ('4e000000-0000-0000-0000-000000000000', '20000000-0000-0000-0000-000000000002', 'Tegen Stander', 'C4', '999', true, 1);
insert into public.tabt_result (player_id, season, date, competition, label, opponent_member, opponent_name, won, set_for, set_against, tabt_key)
values ('20000000-0000-0000-0000-000000000002', 26, current_date - 400, 'T', 'Tornooi', '999', 'Tegen Stander', false, 1, 3, 'h2h-test');
insert into public.event_opponent (event_id, member, name, ranking, appearances) values
  ('4e000000-0000-0000-0000-000000000001', '999', 'Tegen Stander', 'C4', 3);
insert into public.player_ranking (player_id, season, ranking) values
  ('20000000-0000-0000-0000-000000000001', 26, 'E6'), ('20000000-0000-0000-0000-000000000001', 27, 'E4');

select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select pg_temp.expect('player sees head-to-head of both seasons',
  (select (public.head_to_head('20000000-0000-0000-0000-000000000002', '999') ->> 'played')::int), 2);
select pg_temp.expect('player sees opponent list',
  (select played from public.player_opponents('20000000-0000-0000-0000-000000000002') where member = '999'), 2);
select pg_temp.expect('player sees upcoming match of own team',
  (select count(*) from public.availability_events('20000000-0000-0000-0000-000000000002')
   where event_id = '4e000000-0000-0000-0000-000000000001' and my_team), 1);
select public.set_availability('4e000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'no', 'ziek');
select pg_temp.expect('player sees own answer',
  (select count(*) from public.event_availability where player_id = '20000000-0000-0000-0000-000000000002'), 1);
reset role;
select pg_temp.expect('staff told that a player cannot play',
  (select count(*) from public.notification where kind = 'availability' and payload ->> 'player_id' = '20000000-0000-0000-0000-000000000002'
   and user_id <> '00000000-0000-0000-0000-000000000007'), 1);

select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select public.set_availability('4e000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'yes');
do $$ begin
  perform public.set_availability('4e000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'yes');
  raise exception 'FAILED: parent answered for another player';
exception when insufficient_privilege then raise notice 'ok: parent cannot answer for another player';
end $$;
select pg_temp.expect('parent answers for child',
  (select count(*) from public.event_availability where player_id = '20000000-0000-0000-0000-000000000001'), 1);
select pg_temp.expect('parent sees ranking history', (select count(*) from public.player_ranking
  where player_id = '20000000-0000-0000-0000-000000000001'), 2);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('trainer sees preparation with both own players',
  (select jsonb_array_length(public.interclub_preparation('4e000000-0000-0000-0000-000000000001') -> 'ours')), 2);
select pg_temp.expect('preparation has head-to-head of pair',
  (select (x ->> 'played')::int from jsonb_array_elements(public.interclub_preparation('4e000000-0000-0000-0000-000000000001') -> 'pairs') x
   where x ->> 'member' = '999'), 2);
select pg_temp.expect('trainer sees all answers',
  (select count(*) from public.event_availability_list('4e000000-0000-0000-0000-000000000001') where status is not null), 2);
insert into public.player_goal (id, player_id, title, target_date)
values ('4f000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Backhand-flip', current_date + 60);
insert into public.player_goal_exercise (goal_id, exercise_id)
select '4f000000-0000-0000-0000-000000000001', id from public.exercise where owner_id is null limit 1;
update public.player_goal set progress = 3 where id = '4f000000-0000-0000-0000-000000000001';
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent sees goal of child', (select count(*) from public.player_goal), 1);
do $$ begin
  insert into public.player_goal (player_id, title) values ('20000000-0000-0000-0000-000000000001', 'Zelf');
  raise exception 'FAILED: parent added a goal';
exception when insufficient_privilege then raise notice 'ok: parent cannot add a goal';
end $$;
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select pg_temp.expect('other club trainer sees no goals', (select count(*) from public.player_goal), 0);
select pg_temp.expect('other club trainer sees no answers', (select count(*) from public.event_availability), 0);
select pg_temp.expect('other club trainer gets no availability list',
  (select count(*) from public.event_availability_list('4e000000-0000-0000-0000-000000000001')), 0);
do $$ begin
  perform public.interclub_preparation('4e000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: other club trainer prepared the match';
exception when insufficient_privilege then raise notice 'ok: other club trainer cannot prepare';
end $$;
do $$ begin
  perform public.set_availability('4e000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'yes');
  raise exception 'FAILED: other club trainer answered';
exception when insufficient_privilege then raise notice 'ok: other club trainer cannot answer';
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Foreign opponents and tournaments abroad
-- ---------------------------------------------------------------------------
update public.player set member_number = '998', ranking = 'C2' where id = '20000000-0000-0000-0000-000000000003';
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into public.event (id, club_id, kind, name, date, country, level, age_category, created_by) values
  ('4e000000-0000-0000-0000-0000000000f1', '10000000-0000-0000-0000-000000000001', 'abroad', 'Open Lille',
   current_date - 3, 'FR', 'international', 'U15', '00000000-0000-0000-0000-000000000001');
insert into public.event_player (event_id, player_id) values
  ('4e000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-000000000002');
insert into public.opponent (id, name, country, club, ranking, ranking_be, created_by) values
  ('4e000000-0000-0000-0000-0000000000f2', 'Jean Dupont', 'FR', 'Lille TT', '1250 pt', 'C2', '00000000-0000-0000-0000-000000000001');
insert into public.match (event_id, player_id, opponent_id, sets, won) values
  ('4e000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-000000000002', '4e000000-0000-0000-0000-0000000000f2', '{11-8,11-9,11-5}', true),
  ('4e000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-000000000002', '4e000000-0000-0000-0000-0000000000f2', '{8-11,9-11,5-11}', false);
insert into public.match (event_id, player_id, opponent_member, sets, won) values
  ('4e000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-000000000002', '998', '{11-8,11-9,11-5}', true);
select pg_temp.expect('foreign opponent fills the match',
  (select count(*) from public.match where opponent_member = 'X4e000000-0000-0000-0000-0000000000f2'
     and opponent_name = 'Jean Dupont' and opponent_ranking = '1250 pt'), 2);
select pg_temp.expect('Belgian opponent picked from TabT fills the match',
  (select count(*) from public.match where opponent_member = '998' and opponent_name = 'Ander Kind' and opponent_ranking = 'C2'), 1);
select pg_temp.expect('head-to-head counts the foreign opponent',
  (select (public.head_to_head('20000000-0000-0000-0000-000000000002', 'X4e000000-0000-0000-0000-0000000000f2') ->> 'played')::int), 2);
select pg_temp.expect('opponent list shows the country',
  (select count(*) from public.player_opponents('20000000-0000-0000-0000-000000000002') where member like 'X%' and country = 'FR'), 1);
select pg_temp.expect('search finds foreign and Belgian opponents',
  (select count(*) from public.search_opponents('dupont')) + (select count(*) from public.search_opponents('ander kind')), 2);
select public.set_event_placing('4e000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-000000000002', 'Kwartfinale');
select pg_temp.expect('final_result saved',
  (select count(*) from public.event_player where event_id = '4e000000-0000-0000-0000-0000000000f1' and final_result = 'Kwartfinale'), 1);
select pg_temp.expect('event list shows country and level',
  (select count(*) from public.my_events() where id = '4e000000-0000-0000-0000-0000000000f1' and country = 'FR' and level = 'international'), 1);
select pg_temp.expect('foreign opponents grouped per country in statistics',
  (select (x ->> 'played')::int from jsonb_array_elements(
     public.player_match_stats('20000000-0000-0000-0000-000000000002', current_date - 30, current_date) -> 'per_ranking') x
   where x ->> 'ranking' = '🌍 FR'), 2);
reset role;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f8', 'sparring-only@test');
insert into public.role_assignment (user_id, role, club_id) values
  ('00000000-0000-0000-0000-0000000000f8', 'sparring', '10000000-0000-0000-0000-000000000001');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f8');
select pg_temp.expect('sparring sees no foreign opponents', (select count(*) from public.opponent), 0);
do $$ begin
  perform public.search_opponents('dupont');
  raise exception 'FAILED: sparring searched opponents';
exception when insufficient_privilege then raise notice 'ok: sparring cannot search opponents';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
do $$ begin
  insert into public.opponent (name, country) values ('Iemand', 'NL');
  raise exception 'FAILED: parent added an opponent';
exception when insufficient_privilege then raise notice 'ok: parent cannot add opponents';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
do $$ begin
  perform public.set_event_placing('4e000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-000000000002', 'Winnaar');
  raise exception 'FAILED: other club trainer set a final_result';
exception when insufficient_privilege then raise notice 'ok: other club trainer cannot set a final_result';
end $$;
reset role;
-- Match tagging: points per stroke, work points, preparation, day-before notification
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into public.match_point (match_id, seq, set_no, stroke, outcome, video_sec)
select m.id, x.seq, 1, x.stroke, x.outcome, x.seq * 20
from public.match m,
  (values (1, 'return', 'error_net'), (2, 'return', 'error_out'), (3, 'return', 'won'), (4, 'return', 'error_net'),
          (5, 'return', 'error_net'), (6, 'return', 'lost'), (7, 'topspin_fh', 'won'), (8, 'topspin_fh', 'won')) x(seq, stroke, outcome)
where m.event_id = '4e000000-0000-0000-0000-000000000000' and m.player_id = '20000000-0000-0000-0000-000000000002';
select pg_temp.expect('club manager tagged 8 points', (select count(*) from public.match_point), 8);
select pg_temp.expect('return is a work point',
  (select count(*) from public.player_tag_stats('20000000-0000-0000-0000-000000000002') where stroke = 'return' and work_point and errors = 4), 1);
select pg_temp.expect('forehand topspin is no work point',
  (select count(*) from public.player_tag_stats('20000000-0000-0000-0000-000000000002') where stroke = 'topspin_fh' and not work_point), 1);
select pg_temp.expect('exercises suggested for return', (select (count(*) > 0)::int from public.exercises_for_stroke('return', 3)), 1);
select pg_temp.expect('analysis focus includes match tags',
  (select count(*) from jsonb_array_elements(public.player_analysis('20000000-0000-0000-0000-000000000002') -> 'focus') f
   where f ->> 'code' = 'return' and f -> 'reasons' @> '[{"reason": "match_tags"}]'), 1);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select pg_temp.expect('player sees own tags', (select count(*) from public.match_point mp join public.match m on m.id = mp.match_id
  where m.player_id = '20000000-0000-0000-0000-000000000002'), 8);
do $$ begin
  insert into public.match_point (match_id, seq, stroke, outcome)
  select id, 99, 'serve', 'won' from public.match where event_id = '4e000000-0000-0000-0000-000000000000';
  raise exception 'FAILED: player tagged a match';
exception when insufficient_privilege then raise notice 'ok: player cannot tag';
end $$;
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select pg_temp.expect('other club trainer sees no tags', (select count(*) from public.match_point), 0);
select pg_temp.expect('other club trainer gets no tag stats',
  (select count(*) from public.player_tag_stats('20000000-0000-0000-0000-000000000002')), 0);
do $$ begin
  perform public.interclub_tag_focus('4e000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: other club trainer read tag focus';
exception when insufficient_privilege then raise notice 'ok: other club trainer cannot read tag focus';
end $$;
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('preparation shows work point of own player',
  (select count(*) from jsonb_array_elements(public.interclub_tag_focus('4e000000-0000-0000-0000-000000000001')) x
   where x ->> 'player_id' = '20000000-0000-0000-0000-000000000002' and x -> 'focus' -> 0 ->> 'stroke' = 'return'), 1);
select pg_temp.expect('preparation shows tagged match against opponent',
  (select (x -> 'vs' -> 0 ->> 'matches')::int from jsonb_array_elements(public.interclub_tag_focus('4e000000-0000-0000-0000-000000000001')) x
   where x ->> 'player_id' = '20000000-0000-0000-0000-000000000002'), 1);
reset role;

insert into public.event (id, club_id, kind, name, date, home_team, away_team, is_home) values
  ('4e000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'interclub', 'TTC Test A – Morgen',
   (now() at time zone 'Europe/Brussels')::date + 1, 'TTC Test A', 'Morgen', true);
insert into public.event_player (event_id, player_id) values
  ('4e000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002');
select public.notify_match_focus();
select public.notify_match_focus();
select pg_temp.expect('player gets work points the day before, once',
  (select count(*) from public.notification where kind = 'match_focus' and user_id = '00000000-0000-0000-0000-000000000007'
   and payload ->> 'strokes' = 'return'), 1);
-- ---------------------------------------------------------------------------
-- Live matches: own club follows and enters, selection staff follow their players
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e1', 'provtrainer-ant@test');
insert into public.role_assignment (user_id, role, province_id)
select '00000000-0000-0000-0000-0000000000e1', 'provincial_trainer', id from public.province where code = 'ANT';
insert into public.training_group (id, season_id, province_id, name, kind)
select '3e000000-0000-0000-0000-000000000001', s.id, pr.id, 'Selectie Antwerpen', 'other'
from public.season s, public.province pr where s.is_current and pr.code = 'ANT';
insert into public.group_member (group_id, player_id) values
  ('3e000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002');
insert into public.event (id, club_id, kind, name, date, home_team, away_team, is_home) values
  ('4e000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000001', 'interclub', 'TTC Test A – Live',
   (now() at time zone 'Europe/Brussels')::date, 'TTC Test A', 'Live B', true);
insert into public.event (id, club_id, kind, name, date) values
  ('4e000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-000000000001', 'tournament', 'Tornooi live',
   (now() at time zone 'Europe/Brussels')::date);

select pg_temp.expect('score rule 11-9', (select sets_us from public.live_score(public.live_set_points(11, 9))), 1);
select pg_temp.expect('score rule 13-11 then 2 points', (select cur_us from public.live_score(public.live_set_points(11, 13) || 'ww'))
  , 2);

select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into public.live_follow (event_id) values ('4e000000-0000-0000-0000-000000000010');
select pg_temp.expect('club manager sees today''s club events', (select count(*) from public.live_club_events() where event_id::text like '4e000000-0000-0000-0000-00000000001_'), 2);
reset role;

-- The adult player of the club starts and scores his own game.
select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select public.live_start('4e000000-0000-0000-0000-000000000010', '20000000-0000-0000-0000-000000000002', 'J. Tegen', 1::smallint);
select pg_temp.expect('player started a live game', (select count(*) from public.live_game), 1);
select public.live_point(id, 'w') from public.live_game, generate_series(1, 11);
select public.live_point(id, 'set', 11, 7) from public.live_game;
select public.live_point(id, 'l') from public.live_game;
select public.live_point(id, 'undo') from public.live_game;
select pg_temp.expect('two sets won, nothing in set 3', (select sets_us * 10 + cur_them from public.live_game), 20);
select pg_temp.expect('live badge counts the game', public.live_count(), 1);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select pg_temp.expect('other club trainer does not see the live game', (select count(*) from public.live_game), 0);
select pg_temp.expect('other club trainer gets no event info', (select count(*) from (select public.live_event_info('4e000000-0000-0000-0000-000000000010') i) x where i is not null), 0);
do $$ begin
  perform public.live_point(id, 'w') from public.live_game;
  perform public.live_start('4e000000-0000-0000-0000-000000000010', '20000000-0000-0000-0000-000000000002');
  raise exception 'FAILED: other club trainer started a live game';
exception when insufficient_privilege then raise notice 'ok: other club trainer cannot enter live scores';
end $$;
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select pg_temp.expect('provincial trainer follows selection player', (select count(*) from public.live_selection_games()), 1);
select pg_temp.expect('provincial trainer: no club section', (select count(*) from public.live_club_events()), 0);
select pg_temp.expect('provincial trainer sees the game', (select count(*) from public.live_game), 1);
select pg_temp.expect('provincial trainer sees the event info', (select jsonb_array_length(public.live_event_info('4e000000-0000-0000-0000-000000000010') -> 'games')), 1);
reset role;
insert into public.match (event_id, player_id, opponent_name, won)
select '4e000000-0000-0000-0000-000000000010', g.player_id, 'Official opponent', true from public.live_game g limit 1;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select pg_temp.expect('provincial trainer sees the official result of his selection player',
  (select count(*) from public.live_selection_matches() where kind = 'played' and event_id = '4e000000-0000-0000-0000-000000000010' and won = 1), 1);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select pg_temp.expect('other club trainer sees no selection matches', (select count(*) from public.live_selection_matches()), 0);
reset role;
delete from public.match where opponent_name = 'Official opponent';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select pg_temp.expect('province profile shows its selection groups on LIVE', (
   (select count(*) from public.my_contexts() c, public.live_context(c.role, c.scope_type, c.scope_id) x
   where c.scope_type = 'province' and x.kind = 'group') > 0)::int, 1);
select pg_temp.expect('player profile shows no selection groups on LIVE',
  (select count(*) from public.live_context('player', 'club', '10000000-0000-0000-0000-000000000001') where kind = 'group'), 0);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent of a club player sees the club events', (select count(*) from public.live_club_events() where event_id::text like '4e000000-0000-0000-0000-00000000001_'), 2);
reset role;

-- Finishing: followers get the result; a hand-made tournament gets the match result.
select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select public.live_point(id, 'set', 11, 5) from public.live_game;
select pg_temp.expect('game done after 3 sets', (select count(*) from public.live_game where status = 'done'), 1);
reset role;
select pg_temp.expect('follower notified of the result',
  (select count(*) from public.notification where kind = 'live_result' and user_id = '00000000-0000-0000-0000-000000000001'
   and payload ->> 'score' = '3-0'), 1);
select pg_temp.expect('follower notified after each set',
  (select count(*) from public.notification where kind = 'live_set' and user_id = '00000000-0000-0000-0000-000000000001'), 2);
select pg_temp.expect('the one who taps gets no notification',
  (select count(*) from public.notification where kind like 'live_%' and user_id = '00000000-0000-0000-0000-000000000007'), 0);
select pg_temp.expect('interclub gets no hand-made match',
  (select count(*) from public.match where event_id = '4e000000-0000-0000-0000-000000000010'), 0);

select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select public.live_start('4e000000-0000-0000-0000-000000000011', '20000000-0000-0000-0000-000000000002', 'X. Buiten', null, 3::smallint);
select public.live_point(g.id, 'set', 11, 3) from public.live_game g where g.event_id = '4e000000-0000-0000-0000-000000000011';
select public.live_point(g.id, 'set', 9, 11) from public.live_game g where g.event_id = '4e000000-0000-0000-0000-000000000011';
select public.live_point(g.id, 'set', 12, 10) from public.live_game g where g.event_id = '4e000000-0000-0000-0000-000000000011';
select pg_temp.expect('tournament game result stored as match',
  (select count(*) from public.match where event_id = '4e000000-0000-0000-0000-000000000011' and won and sets = array['11-3', '9-11', '12-10']), 1);
select pg_temp.expect('live page now lists that game with its result',
  (select count(*) from jsonb_array_elements(public.live_event_info('4e000000-0000-0000-0000-000000000011') -> 'matches') x
   where (x ->> 'won')::boolean and x ->> 'opponent_name' = 'X. Buiten'), 1);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select pg_temp.expect('next match per team: tomorrow''s match of TTC Test A',
  (select count(*) from public.live_next_matches() where team = 'TTC Test A' and event_id = '4e000000-0000-0000-0000-000000000002'), 1);
reset role;
insert into public.event (id, club_id, kind, name, date, home_team, away_team, is_home) values
  ('4e000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000001', 'interclub', 'TTC Test B – Vandaag',
   (now() at time zone 'Europe/Brussels')::date, 'TTC Test B', 'Vandaag C', true);
select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select pg_temp.expect('next match per team includes today''s match not yet started',
  (select count(*) from public.live_next_matches() where event_id = '4e000000-0000-0000-0000-000000000012'), 1);
select pg_temp.expect('a match that started live is no longer the next one',
  (select count(*) from public.live_next_matches() where event_id = '4e000000-0000-0000-0000-000000000010'), 0);
reset role;
update public.event set score = '10-6' where id = '4e000000-0000-0000-0000-000000000000';
select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select pg_temp.expect('teams: last result of TTC Test A seen from our side',
  (select count(*) from public.live_teams() where team = 'TTC Test A' and last_score = '10-6' and last_won), 1);
select pg_temp.expect('teams: TTC Test A has a next match',
  (select count(*) from public.live_teams() where team = 'TTC Test A' and next_event_id = '4e000000-0000-0000-0000-000000000002'), 1);
select pg_temp.expect('match days: today''s match is on the current match day',
  (select count(*) from public.live_matchdays() where slot = 'current' and event_id = '4e000000-0000-0000-0000-000000000012'), 1);
select pg_temp.expect('match days: every row has a slot and our team',
  (select count(*) from public.live_matchdays() where slot is null or our_team is null), 0);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select pg_temp.expect('other club sees no teams of TTC Test', (select count(*) from public.live_teams() where club_name = 'TTC Test'), 0);
select pg_temp.expect('other club sees no match days of TTC Test', (select count(*) from public.live_matchdays() where club_name = 'TTC Test'), 0);
select pg_temp.expect('other club sees no next matches of TTC Test', (select count(*) from public.live_next_matches() where club_name = 'TTC Test'), 0);
select pg_temp.expect('other club sees no games', (select count(*) from (select public.live_event_info('4e000000-0000-0000-0000-000000000011') i) x where i is not null), 0);
reset role;

-- ---------------------------------------------------------------------------
-- Club statistics: what each role sees
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('club manager: full level',
  (select (public.club_statistics('10000000-0000-0000-0000-000000000001', current_date - 365, current_date) ->> 'level' = 'full')::int), 1);
select pg_temp.expect('club manager sees trainers',
  (select (jsonb_typeof(public.club_statistics('10000000-0000-0000-0000-000000000001', current_date - 365, current_date) -> 'trainers') = 'array')::int), 1);
select pg_temp.expect('club manager sees interclub players with names',
  (select (jsonb_array_length(public.club_statistics('10000000-0000-0000-0000-000000000001', current_date - 365, current_date) -> 'interclub' -> 'players') > 0)::int), 1);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent: member level',
  (select (public.club_statistics('10000000-0000-0000-0000-000000000001', current_date - 365, current_date) ->> 'level' = 'member')::int), 1);
select pg_temp.expect('parent sees no trainers',
  (select (public.club_statistics('10000000-0000-0000-0000-000000000001', current_date - 365, current_date) -> 'trainers' = 'null'::jsonb)::int), 1);
create temp table parent_stats as
  select public.club_statistics('10000000-0000-0000-0000-000000000001', current_date - 365, current_date) as s;
reset role;
-- Names next to the own players: only adults, or minors with parental consent (Nico, option C).
select pg_temp.expect('parent sees no minor without consent in ranked lists',
  (select count(*) from parent_stats, jsonb_array_elements(s -> 'interclub' -> 'players') x
   where not (x ->> 'me')::boolean and public.is_minor((x ->> 'id')::uuid)
     and not exists (select 1 from public.current_consent c where c.player_id = (x ->> 'id')::uuid
                     and c.consent_type = 'performance_tracking' and c.active)), 0);
select pg_temp.expect('parent sees at most 10 others in the interclub ranking',
  (select (count(*) filter (where not (x ->> 'me')::boolean) <= 10)::int
   from parent_stats, jsonb_array_elements(s -> 'interclub' -> 'players') x), 1);
select pg_temp.expect('parent sees no per-player training list of others',
  (select count(*) from parent_stats, jsonb_array_elements(s -> 'training' -> 'players') x where not (x ->> 'me')::boolean), 0);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000004');
select pg_temp.expect('technical director: region level without names',
  (select ((public.club_statistics('10000000-0000-0000-0000-000000000001', current_date - 365, current_date) ->> 'level' = 'region')
     and jsonb_array_length(public.club_statistics('10000000-0000-0000-0000-000000000001', current_date - 365, current_date) -> 'interclub' -> 'players') = 0)::int), 1);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
do $$ begin
  perform public.club_statistics('10000000-0000-0000-0000-000000000001', current_date - 30, current_date);
  raise exception 'FAILED: technical director of the other wing opened club statistics';
exception when insufficient_privilege then raise notice 'ok: club statistics not for the other wing';
end $$;
reset role;

\echo 'All access tests passed.'
