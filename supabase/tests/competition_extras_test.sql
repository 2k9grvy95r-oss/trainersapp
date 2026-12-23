-- Package 3 of the review: enrolling in a tournament, standings and ELO points.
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

insert into auth.users (id, email) values ('0c000000-0000-0000-0000-000000000001', 'enrol@test.be'), ('0c000000-0000-0000-0000-000000000002', 'other@test.be');
insert into public.club (id, name, province_id) select x.id, x.name, (select id from public.province order by id limit 1)
  from (values ('0c100000-0000-0000-0000-000000000001'::uuid, 'Enrol club'), ('0c100000-0000-0000-0000-000000000002', 'Other club')) x (id, name);
insert into public.player (id, club_id, first_name, last_name, user_id, member_number, ranking) values
  ('0c200000-0000-0000-0000-000000000001', '0c100000-0000-0000-0000-000000000001', 'Eva', 'Enrol', '0c000000-0000-0000-0000-000000000001', '99900001', 'D2'),
  ('0c200000-0000-0000-0000-000000000002', '0c100000-0000-0000-0000-000000000002', 'Otto', 'Other', '0c000000-0000-0000-0000-000000000002', '99900002', 'D4');
insert into public.tournament (id, name, club_id, org_type, org_id, date_from) values
  ('0c300000-0000-0000-0000-000000000001', 'Clubtornooi', '0c100000-0000-0000-0000-000000000001', 'club', '0c100000-0000-0000-0000-000000000001', current_date + 20);
insert into public.tournament_series (id, tournament_id, name) values ('0c400000-0000-0000-0000-000000000001', '0c300000-0000-0000-0000-000000000001', 'Reeks D');

create function pg_temp.enrol(p_player uuid, p_on boolean) returns text language plpgsql as $$
begin
  perform public.tournament_enrol('0c400000-0000-0000-0000-000000000001', p_player, p_on);
  return 'ok';
exception when others then return sqlstate;
end $$;
create function pg_temp.entries() returns text language sql security definer as
  $$ select count(*)::text from public.tournament_entry where tournament_id = '0c300000-0000-0000-0000-000000000001' $$;

select pg_temp.act_as('0c000000-0000-0000-0000-000000000001');
select pg_temp.expect('nothing open yet', jsonb_array_length(public.tournament_signup_list('0c200000-0000-0000-0000-000000000001'))::text, '0');
select pg_temp.expect('cannot enrol while not open', pg_temp.enrol('0c200000-0000-0000-0000-000000000001', true), '22023');
reset role;
insert into public.tournament_signup (tournament_id, until_date) values ('0c300000-0000-0000-0000-000000000001', current_date + 10);

select pg_temp.act_as('0c000000-0000-0000-0000-000000000001');
select pg_temp.expect('one tournament open', jsonb_array_length(public.tournament_signup_list('0c200000-0000-0000-0000-000000000001'))::text, '1');
select pg_temp.expect('enrol', pg_temp.enrol('0c200000-0000-0000-0000-000000000001', true), 'ok');
select pg_temp.expect('enrol twice stays one', pg_temp.enrol('0c200000-0000-0000-0000-000000000001', true), 'ok');
select pg_temp.expect('one entry', pg_temp.entries(), '1');
select pg_temp.expect('list says mine', public.tournament_signup_list('0c200000-0000-0000-0000-000000000001') #>> '{0,series,0,mine}', 'true');
select pg_temp.expect('not for somebody else', pg_temp.enrol('0c200000-0000-0000-0000-000000000002', true), '42501');
select pg_temp.expect('no settings for a player', (select count(*)::text from public.tournament_signup), '0');
select pg_temp.expect('leave', pg_temp.enrol('0c200000-0000-0000-0000-000000000001', false), 'ok');
select pg_temp.expect('entry gone', pg_temp.entries(), '0');
select pg_temp.expect('enrol again', pg_temp.enrol('0c200000-0000-0000-0000-000000000001', true), 'ok');
reset role;
select pg_temp.expect('revision counted', (select revision::text from public.tournament where id = '0c300000-0000-0000-0000-000000000001'), '3');

select pg_temp.act_as('0c000000-0000-0000-0000-000000000002');
select pg_temp.expect('other club sees nothing', jsonb_array_length(public.tournament_signup_list('0c200000-0000-0000-0000-000000000002'))::text, '0');
select pg_temp.expect('other club cannot enrol', pg_temp.enrol('0c200000-0000-0000-0000-000000000002', true), '22023');
reset role;
-- After the draw nobody goes in or out by himself.
update public.tournament_series set stage = 'groups' where id = '0c400000-0000-0000-0000-000000000001';
select pg_temp.act_as('0c000000-0000-0000-0000-000000000001');
select pg_temp.expect('no leaving after the draw', pg_temp.enrol('0c200000-0000-0000-0000-000000000001', false), '22023');
reset role;
update public.tournament_series set stage = 'registration' where id = '0c400000-0000-0000-0000-000000000001';
update public.tournament_signup set until_date = current_date - 2;
select pg_temp.act_as('0c000000-0000-0000-0000-000000000001');
select pg_temp.expect('past the last day', pg_temp.enrol('0c200000-0000-0000-0000-000000000001', false), '22023');
select pg_temp.expect('the tournament stays, as closed', (select concat_ws('|', l ->> 'closed', l #>> '{series,0,open}', l #>> '{series,0,mine}')
  from jsonb_array_elements(public.tournament_signup_list('0c200000-0000-0000-0000-000000000001')) l), 'true|false|true');
reset role;
update public.tournament_signup set until_date = null, check_rules = true;
update public.tournament set date_from = current_date + 3 where id = '0c300000-0000-0000-0000-000000000001';
update public.tournament_entry set member_id = null where tournament_id = '0c300000-0000-0000-0000-000000000001';
update public.player set member_number = null where id = '0c200000-0000-0000-0000-000000000001';
select pg_temp.act_as('0c000000-0000-0000-0000-000000000001');
select pg_temp.expect('also within four days, with the check on the regulations', (select concat_ws('|', l ->> 'closed', l ->> 'until')
  from jsonb_array_elements(public.tournament_signup_list('0c200000-0000-0000-0000-000000000001')) l), 'true|' || (current_date - 1));
select pg_temp.expect('enrolled without a member number: in my tournaments', (select count(*)::text from public.my_tournaments() where id = '0c300000-0000-0000-0000-000000000001'), '1');
reset role;
select pg_temp.expect('... and gets the messages', (select u.user_id::text from public.tournament_signup_entry m, public.tournament_entry_users(m.entry_id) u
  where m.player_id = '0c200000-0000-0000-0000-000000000001'), '0c000000-0000-0000-0000-000000000001');
update public.tournament set date_from = current_date - 1 where id = '0c300000-0000-0000-0000-000000000001';
select pg_temp.act_as('0c000000-0000-0000-0000-000000000001');
select pg_temp.expect('gone after the day itself', jsonb_array_length(public.tournament_signup_list('0c200000-0000-0000-0000-000000000001'))::text, '0');
reset role;

-- Standings and ELO points
insert into public.event (club_id, kind, name, date, is_home, home_team, away_team, tabt_division_id)
values ('0c100000-0000-0000-0000-000000000001', 'interclub', 'A - B', current_date, true, 'Enrol A', 'Ander B', 777);
insert into public.division_standing (division_id, season, name, rows) values (777, 27, 'Reeks 1', '[{"pos":1,"team":"Enrol A"}]');
update public.club set tabt_code = 'XX001' where id = '0c100000-0000-0000-0000-000000000001';
insert into public.division_standing (division_id, season, name, rows) values (778, 27, 'Reeks 2', '[{"pos":1,"team":"KTTC Ander B","club":"XX002"},{"pos":2,"team":"KTTC Enrol B","club":"XX001"}]');
insert into public.event (club_id, kind, name, date, is_home, home_team, away_team, tabt_division_id)
values ('0c100000-0000-0000-0000-000000000001', 'interclub', 'C - B', current_date, false, 'Ander B', 'Enrol B', 778);
insert into public.player_points (player_id, measured_on, points) values ('0c200000-0000-0000-0000-000000000001', current_date, 1200);
select pg_temp.act_as('0c000000-0000-0000-0000-000000000001');
select pg_temp.expect('standing of the own team', (select string_agg(team || ' ' || division || ' ' || own_line, ',' order by team) from public.club_standings('0c100000-0000-0000-0000-000000000001')), 'Enrol A Reeks 1 0,Enrol B Reeks 2 1');
select pg_temp.expect('own points', (select points::text from public.player_points), '1200');
select pg_temp.expect('export', (public.personal_data_export('0c200000-0000-0000-0000-000000000001') ?& array['elo_punten', 'tornooi_inschrijvingen'])::text, 'true');
reset role;
select pg_temp.act_as('0c000000-0000-0000-0000-000000000002');
select pg_temp.expect('points of others hidden', (select count(*)::text from public.player_points), '0');
reset role;
rollback;
\echo 'Competition extras tests passed.'
