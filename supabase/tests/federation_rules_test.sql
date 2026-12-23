-- What came out of the comparison with the VTTL/KBTTB rules (2026-12-22). Everything is rolled back.
\set ON_ERROR_STOP on
begin;
create function pg_temp.expect(p_what text, p_got text, p_want text) returns void language plpgsql as $$
begin
  if p_got is distinct from p_want then raise exception '%: got %, expected %', p_what, p_got, p_want; end if;
end $$;
create function pg_temp.refused(p_what text, p_sql text, p_state text default '42501') returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_state then return; end if;
    raise exception '%: refused with % (%), expected %', p_what, sqlstate, sqlerrm, p_state;
  end;
  raise exception '%: not refused', p_what;
end $$;
create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  set local role authenticated;
end $$;
insert into auth.users (id, email) values
  ('0e000000-0000-0000-0000-000000000001', 'manager5@test.be'), ('0e000000-0000-0000-0000-000000000002', 'stranger5@test.be'),
  ('0e000000-0000-0000-0000-000000000003', 'player5@test.be'), ('0e000000-0000-0000-0000-000000000004', 'player6@test.be');
insert into public.club (id, name, province_id) select '0e100000-0000-0000-0000-000000000001', 'Regelclub', id from public.province where code = 'LIM';
insert into public.role_assignment (user_id, role, club_id) values ('0e000000-0000-0000-0000-000000000001', 'club_manager', '0e100000-0000-0000-0000-000000000001');
insert into public.player (id, club_id, user_id, first_name, last_name, birth_date, member_number, ranking, tabt_status) values
  ('0e200000-0000-0000-0000-000000000001', '0e100000-0000-0000-0000-000000000001', '0e000000-0000-0000-0000-000000000003', 'Rik', 'Reserve', '1990-01-01', '995001', 'D6', 'R'),
  ('0e200000-0000-0000-0000-000000000002', '0e100000-0000-0000-0000-000000000001', '0e000000-0000-0000-0000-000000000004', 'Dirk', 'Dubbel', '1980-01-01', '995002', 'C2', 'D'),
  ('0e200000-0000-0000-0000-000000000003', '0e100000-0000-0000-0000-000000000001', null, 'Zon', 'Der', null, null, null, null);

-- Status of a member ---------------------------------------------------------------------------
select pg_temp.expect('letters of TabT', (select string_agg(coalesce(membership, '-'), ',' order by id) from public.player where club_id = '0e100000-0000-0000-0000-000000000001'), 'reserve,competition,-');
select pg_temp.act_as('0e000000-0000-0000-0000-000000000002');
select pg_temp.refused('a stranger sets no status', $q$select public.set_member_statuses('0e100000-0000-0000-0000-000000000001', '{"0e200000-0000-0000-0000-000000000001": "competition"}')$q$);
select pg_temp.act_as('0e000000-0000-0000-0000-000000000001');
select pg_temp.expect('the club chooses', public.set_member_statuses('0e100000-0000-0000-0000-000000000001', '{"0e200000-0000-0000-0000-000000000001": "competition", "0e200000-0000-0000-0000-000000000002": null}')::text, '1');
select pg_temp.expect('the choice counts', (select membership from public.player where id = '0e200000-0000-0000-0000-000000000001'), 'competition');
select pg_temp.expect('back to TabT', public.set_member_statuses('0e100000-0000-0000-0000-000000000001', '{"0e200000-0000-0000-0000-000000000001": null}')::text, '1');
select pg_temp.expect('the letter counts again', (select membership from public.player where id = '0e200000-0000-0000-0000-000000000001'), 'reserve');
select pg_temp.refused('no other status', $q$select public.set_member_statuses('0e100000-0000-0000-0000-000000000001', '{"0e200000-0000-0000-0000-000000000001": "vip"}')$q$, '23514');
select pg_temp.expect('dual affiliation on the board',
  (select string_agg(p ->> 'name', ',') from jsonb_array_elements(public.interclub_board('0e100000-0000-0000-0000-000000000001', current_date, current_date) -> 'players') p where (p ->> 'dual')::boolean), 'Dirk Dubbel');
select pg_temp.act_as('0e000000-0000-0000-0000-000000000003');
select pg_temp.expect('in the export', public.personal_data_export('0e200000-0000-0000-0000-000000000001') -> 'statuut' ->> 'status', 'reserve');
reset role;

-- Tournaments: who may enter which series, how many entries, a ranking over several tournaments ----------------
insert into public.tournament (id, name, club_id, org_type, org_id, date_from, tables) values
  ('0e300000-0000-0000-0000-000000000001', 'Regeltornooi', '0e100000-0000-0000-0000-000000000001', 'club', '0e100000-0000-0000-0000-000000000001', current_date + 20, 2);
insert into public.tournament_series (id, tournament_id, name, rankings, category, start_time) select x.id, '0e300000-0000-0000-0000-000000000001', x.name, x.rankings, x.category,
    ((current_date + 20) || ' 10:00')::timestamp at time zone 'Europe/Brussels'
  from (values ('0e400000-0000-0000-0000-000000000001'::uuid, 'B', array['B'], 'SEN'), ('0e400000-0000-0000-0000-000000000002', 'C', array['C'], 'SEN'),
               ('0e400000-0000-0000-0000-000000000003', 'D', array['D'], 'SEN'), ('0e400000-0000-0000-0000-000000000004', 'E/NG', array['E', 'NG'], 'SEN'),
               ('0e400000-0000-0000-0000-000000000005', 'Iedereen', '{}', 'SEN'), ('0e400000-0000-0000-0000-000000000006', 'Kadetten', '{}', 'cadet'),
               ('0e400000-0000-0000-0000-000000000007', 'Veteranen', '{}', 'v40')) x (id, name, rankings, category);
create function pg_temp.reason(p_nr int, p_ranking text, p_age int default null, p_others int[] default '{}') returns text language sql as $$
  select public.tournament_entry_reason(('0e400000-0000-0000-0000-00000000000' || p_nr)::uuid, p_ranking,
    case when p_age is not null then make_date(extract(year from current_date + 20)::int - case when extract(month from current_date + 20) < 7 then 1 else 0 end - p_age, 6, 1) end,
    (select array_agg(('0e400000-0000-0000-0000-00000000000' || o)::uuid) from unnest(p_others) o))
$$;
select pg_temp.expect('own series', pg_temp.reason(3, 'D6'), null);
select pg_temp.expect('the series above only with the own one', pg_temp.reason(2, 'D6'), 'ownFirst');
select pg_temp.expect('the series above', pg_temp.reason(2, 'D6', null, array[3]), null);
select pg_temp.expect('two series above', pg_temp.reason(1, 'D6', null, array[3]), 'tooHigh');
select pg_temp.expect('a series below', pg_temp.reason(4, 'D0'), 'tooLow');
select pg_temp.expect('not ranked', pg_temp.reason(4, null), null);
select pg_temp.expect('no third series', pg_temp.reason(5, 'D6', null, array[2, 3]), 'two');
select pg_temp.expect('cadet', pg_temp.reason(6, 'E0', 14), null);
select pg_temp.expect('miniem without ranking may play one higher', pg_temp.reason(6, 'NG', 12), null);
select pg_temp.expect('miniem with ranking may not', pg_temp.reason(6, 'E6', 12), 'age');
select pg_temp.expect('junior in the cadets', pg_temp.reason(6, 'NG', 15), 'age');
select pg_temp.expect('veteran', pg_temp.reason(7, 'C0', 40), null);
select pg_temp.expect('too young for the veterans', pg_temp.reason(7, 'C0', 39), 'age');
select pg_temp.expect('no birth date: no objection', pg_temp.reason(7, 'C0'), null);
select pg_temp.expect('3 entries x 2 tables x 10 hours', (select room::text from public.tournament_room('0e300000-0000-0000-0000-000000000001')), '60');

insert into public.tournament_signup (tournament_id) values ('0e300000-0000-0000-0000-000000000001');
select pg_temp.act_as('0e000000-0000-0000-0000-000000000003');
create function pg_temp.enrol(p_nr int, p_on boolean default true) returns text language plpgsql as $$
begin
  perform public.tournament_enrol(('0e400000-0000-0000-0000-00000000000' || p_nr)::uuid, '0e200000-0000-0000-0000-000000000001', p_on);
  return 'ok';
exception when others then return sqlerrm;
end $$;
select pg_temp.expect('last day: four days before', public.tournament_signup_list('0e200000-0000-0000-0000-000000000001') #>> '{0,until}', (current_date + 16)::text);
select pg_temp.expect('the list says why not', public.tournament_signup_list('0e200000-0000-0000-0000-000000000001') #>> '{0,series,1,reason}', 'ownFirst');
select pg_temp.expect('not the higher series first', pg_temp.enrol(2), 'ownFirst');
select pg_temp.expect('own series first', pg_temp.enrol(3), 'ok');
select pg_temp.expect('then the higher one', pg_temp.enrol(2), 'ok');
select pg_temp.expect('no third', pg_temp.enrol(5), 'two');
select pg_temp.expect('not out of the own series while in the higher one', pg_temp.enrol(3, false), 'ownLast');
select pg_temp.expect('still in both', pg_temp.enrol(2, false) || pg_temp.enrol(3, false) || pg_temp.enrol(5), 'okokok');
reset role;
update public.tournament_series set start_time = ((current_date + 20) || ' 20:00')::timestamp at time zone 'Europe/Brussels' where tournament_id = '0e300000-0000-0000-0000-000000000001';
select pg_temp.act_as('0e000000-0000-0000-0000-000000000003');
select pg_temp.expect('full', pg_temp.enrol(3), 'full');
select pg_temp.refused('a player does not see the check', $q$select public.tournament_entry_check('0e300000-0000-0000-0000-000000000001')$q$);
reset role;
insert into public.tournament_entry (tournament_id, series_id, member_id, last_name, ranking, added_by_hand)
values ('0e300000-0000-0000-0000-000000000001', '0e400000-0000-0000-0000-000000000001', '995001', 'Reserve', 'D6', true);
select pg_temp.act_as('0e000000-0000-0000-0000-000000000001');
select pg_temp.expect('the organiser is warned', (select string_agg(value, ',') from jsonb_each_text(public.tournament_entry_check('0e300000-0000-0000-0000-000000000001') -> 'reasons')), 'tooHigh');

insert into public.tournament_ranking (org_type, org_id, name) values ('club', '0e100000-0000-0000-0000-000000000001', 'Clubcriterium');
insert into public.tournament_ranking_tournament (ranking_id, tournament_id) select id, '0e300000-0000-0000-0000-000000000001' from public.tournament_ranking;
update public.tournament_ranking set standings = '[{"series": "C", "rows": [{"place": 1, "name": "RESERVE Rik", "member_id": "995001", "points": 48, "results": {}}]}]', updated_at = now();
select pg_temp.refused('no token of your choice', $q$update public.tournament_ranking set public_token = 'x'$q$);
select set_config('test.token', (select public_token from public.tournament_ranking), true);
select pg_temp.act_as('0e000000-0000-0000-0000-000000000003');
select pg_temp.expect('a player does not manage it', (select count(*)::text from public.tournament_ranking), '0');
select pg_temp.expect('but sees the own place', public.my_tournament_rankings('0e200000-0000-0000-0000-000000000001') #>> '{0,points}', '48');
select pg_temp.expect('not of somebody else', public.my_tournament_rankings('0e200000-0000-0000-0000-000000000002')::text, null);
select pg_temp.expect('public, without member number', (public.tournament_ranking_public(current_setting('test.token')) #> '{standings,0,rows,0}')::text, '{"name": "RESERVE Rik", "place": 1, "points": 48, "results": {}}');
select pg_temp.act_as('0e000000-0000-0000-0000-000000000002');
select pg_temp.refused('a stranger makes no ranking for the club', $q$insert into public.tournament_ranking (org_type, org_id, name) values ('club', '0e100000-0000-0000-0000-000000000001', 'X')$q$);
reset role;

-- Interclub: teams without a match, cup teams, a calendar per team, the list of rules ------------------------
update public.season set is_current = false where is_current;
insert into public.season (name, starts_on, ends_on, is_current) values ('Regelseizoen', current_date - 100, current_date + 200, true);
insert into public.interclub_team (id, club_id, name, division, size) values
  ('0e500000-0000-0000-0000-000000000001', '0e100000-0000-0000-0000-000000000001', 'Regelclub A', 'Afdeling 3 - Heren', 4),
  ('0e500000-0000-0000-0000-000000000002', '0e100000-0000-0000-0000-000000000001', 'Regelclub A', 'Beker van Test - Heren', 3);
insert into public.event (id, club_id, kind, name, date, start_time, is_home, home_team, away_team, opponent_club, division, week_name) values
  ('0e600000-0000-0000-0000-000000000001', '0e100000-0000-0000-0000-000000000001', 'interclub', 'x', current_date + 3, '20:00', true, 'Regelclub A', 'Tegen A', 'Tegen', 'Afdeling 3 - Heren', '12'),
  ('0e600000-0000-0000-0000-000000000002', '0e100000-0000-0000-0000-000000000001', 'interclub', 'x', current_date - 9, '20:00', false, 'Tegen B', 'Regelclub A', 'Tegen', 'Beker van Test - Heren', '01'),
  ('0e600000-0000-0000-0000-000000000003', '0e100000-0000-0000-0000-000000000001', 'interclub', 'x', current_date + 4, '20:00', true, 'Regelclub B', 'Tegen B', 'Tegen', 'Beker van Test - Heren', '02');
insert into public.match (event_id, player_id, opponent_name) values ('0e600000-0000-0000-0000-000000000002', '0e200000-0000-0000-0000-000000000002', 'Iemand');
select pg_temp.act_as('0e000000-0000-0000-0000-000000000001');
select pg_temp.expect('season matches know team, division and size',
  (select string_agg(team || '|' || division || '|' || size, ',' order by date) from public.interclub_season_matches('0e100000-0000-0000-0000-000000000001')),
  'Regelclub A|Beker van Test - Heren|3,Regelclub A|Afdeling 3 - Heren|4,Regelclub B|Beker van Test - Heren|3');
select pg_temp.expect('who played for a cup team',
  (select string_agg((p ->> 'name') || (p ->> 'cup'), ',') from jsonb_array_elements(public.interclub_board('0e100000-0000-0000-0000-000000000001', current_date, current_date + 7) -> 'players') p where p ->> 'cup' <> '[]'),
  'Dirk Dubbel[{"team": "Regelclub A", "division": "Beker van Test - Heren"}]');
select pg_temp.expect('one team of TabT is new, the others are there', public.interclub_take_tabt_teams('0e100000-0000-0000-0000-000000000001', null)::text, '1');
select pg_temp.expect('a cup team has three players', (select size::text from public.interclub_team where name = 'Regelclub B'), '3');
select set_config('test.token', (select calendar_token from public.interclub_team where id = '0e500000-0000-0000-0000-000000000001'), true);
select pg_temp.refused('the club does not change the list of rules', $q$insert into public.rule_source (key, page) values ('place', 3)$q$);
select pg_temp.act_as('0e000000-0000-0000-0000-000000000002');
select pg_temp.refused('a stranger takes no teams', $q$select public.interclub_take_tabt_teams('0e100000-0000-0000-0000-000000000001', null)$q$);
select pg_temp.expect('a stranger sees no teams', (select count(*)::text from public.interclub_team where club_id = '0e100000-0000-0000-0000-000000000001'), '0');
reset role;
set local role anon;
select pg_temp.expect('calendar of the team, without the cup', (select string_agg(title || '|' || calendar, ',') from public.team_calendar(current_setting('test.token'))), 'Regelclub A - Tegen A|Regelclub A · Afdeling 3 - Heren');
select pg_temp.expect('a wrong link gives nothing', (select count(*)::text from public.team_calendar('x')), '0');
reset role;
update public.profile set is_admin = true where id = '0e000000-0000-0000-0000-000000000004';
select pg_temp.act_as('0e000000-0000-0000-0000-000000000004');
insert into public.rule_source (key, page, checked_season) values ('place', 46, 2026);
select pg_temp.expect('the admin checked it', (select checked_by::text from public.rule_source where key = 'place'), '0e000000-0000-0000-0000-000000000004');
reset role;
select public.queue_rules_review();
select pg_temp.expect('the admin is asked once a year', (select count(*)::text from public.notification where kind = 'rules_review' and user_id = '0e000000-0000-0000-0000-000000000004'), '1');
select pg_temp.expect('also by e-mail', public.default_email('rules_review')::text, 'true');
-- Live: who serves, time-outs and doubles --------------------------------------------------------------------
insert into public.event (id, club_id, kind, name, date) values ('0e600000-0000-0000-0000-000000000009', '0e100000-0000-0000-0000-000000000001', 'tournament', 'Livetornooi', current_date);
select pg_temp.act_as('0e000000-0000-0000-0000-000000000001');
insert into public.live_follow (event_id) values ('0e600000-0000-0000-0000-000000000009');
select set_config('test.single', public.live_start('0e600000-0000-0000-0000-000000000009', '0e200000-0000-0000-0000-000000000001', 'E. Enkel', null, 3::smallint)::text, true);
select set_config('test.game', public.live_start('0e600000-0000-0000-0000-000000000009', '0e200000-0000-0000-0000-000000000001', 'A. Tegen (C2)', 2::smallint, 3::smallint,
  true, '0e200000-0000-0000-0000-000000000002', 'B. Tegen')::text, true);
select pg_temp.expect('a doubles game is another game than the singles of that player', (current_setting('test.game') <> current_setting('test.single'))::text, 'true');
select pg_temp.expect('the pair in the other order goes on with the same game', public.live_start('0e600000-0000-0000-0000-000000000009', '0e200000-0000-0000-0000-000000000002', null, null, null,
  true, '0e200000-0000-0000-0000-000000000001')::text, current_setting('test.game'));
select pg_temp.refused('nobody plays with himself', $q$select public.live_start('0e600000-0000-0000-0000-000000000009', '0e200000-0000-0000-0000-000000000001', null, null, null, true, '0e200000-0000-0000-0000-000000000001')$q$, '22023');
select public.live_umpire(current_setting('test.game')::uuid, 'first', 'l'), public.live_umpire(current_setting('test.game')::uuid, 'receiver', '1'),
       public.live_umpire(current_setting('test.game')::uuid, 'server', '1', 3), public.live_umpire(current_setting('test.game')::uuid, 'timeout', 'w'),
       public.live_umpire(current_setting('test.game')::uuid, 'timeout', 'l'), public.live_umpire(current_setting('test.game')::uuid, 'timeout_undo', 'l');
select pg_temp.expect('what the umpire noted', (select concat_ws('|', i ->> 'first_server', i ->> 'first_receiver', i ->> 'set_servers', i ->> 'timeout_us_at' is not null, i ->> 'timeout_them_at' is not null,
    i ->> 'player_name', i ->> 'opponent_name', i ->> 'us', i ->> 'status')
  from public.live_game_info(current_setting('test.game')::uuid) i), 'l|1|001|t|f|Rik Reserve / Dirk Dubbel|A. Tegen (C2) / B. Tegen|["Rik", "Dirk"]|live');
select pg_temp.refused('only known notes', $q$select public.live_umpire(current_setting('test.game')::uuid, 'server', '2', 1)$q$, '22023');
select public.live_point(current_setting('test.game')::uuid, 'set', 11, 4), public.live_point(current_setting('test.game')::uuid, 'set', 11, 6);
select pg_temp.expect('the event page shows both names, without one ranking', (select concat_ws('|', g ->> 'player_name', g ->> 'opponent_name', g ->> 'ranking', g ->> 'doubles', g ->> 'status')
  from jsonb_array_elements(public.live_event_info('0e600000-0000-0000-0000-000000000009') -> 'games') g where g ->> 'id' = current_setting('test.game')),
  'Rik Reserve / Dirk Dubbel|A. Tegen (C2) / B. Tegen|true|done');
select pg_temp.act_as('0e000000-0000-0000-0000-000000000002');
select pg_temp.refused('a stranger notes nothing', $q$select public.live_umpire(current_setting('test.game')::uuid, 'timeout', 'w')$q$);
select pg_temp.expect('a stranger sees nothing', public.live_game_info(current_setting('test.game')::uuid)::text, null);
reset role;
select pg_temp.expect('a pair is never a match of one player', (select count(*)::text from public.match where event_id = '0e600000-0000-0000-0000-000000000009'), '0');

-- Doubles in a tournament ------------------------------------------------------------------------------------
insert into public.tournament_series (id, tournament_id, name, rankings, doubles, published, start_time) values
  ('0e400000-0000-0000-0000-000000000011', '0e300000-0000-0000-0000-000000000001', 'Dubbel C', array['C'], true, true, ((current_date + 20) || ' 14:00')::timestamp at time zone 'Europe/Brussels');
delete from public.tournament_entry where tournament_id = '0e300000-0000-0000-0000-000000000001';
insert into public.tournament_entry (id, tournament_id, series_id, member_id, first_name, last_name, ranking, club_name, partner) values
  ('0e700000-0000-0000-0000-000000000001', '0e300000-0000-0000-0000-000000000001', '0e400000-0000-0000-0000-000000000011', '995002', 'Dirk', 'Dubbel', 'C2', 'Regelclub',
   '{"member_id": "995001", "first_name": "Rik", "last_name": "Reserve", "ranking": "D6", "club_name": "Regelclub", "club_code": "L999"}'),
  ('0e700000-0000-0000-0000-000000000002', '0e300000-0000-0000-0000-000000000001', '0e400000-0000-0000-0000-000000000011', null, 'Els', 'Een', 'E0', 'Ander',
   '{"member_id": "995009", "first_name": "Tine", "last_name": "Twee", "ranking": "E2", "club_name": "Ander"}');
select pg_temp.act_as('0e000000-0000-0000-0000-000000000001');
select pg_temp.expect('a pair plays in the series of its strongest player, and only doubles need no own series',
  public.tournament_entry_check('0e300000-0000-0000-0000-000000000001') ->> 'reasons', '{}');
update public.tournament_signup set is_open = true where tournament_id = '0e300000-0000-0000-0000-000000000001';
select pg_temp.act_as('0e000000-0000-0000-0000-000000000003');
select pg_temp.expect('a player does not enrol in a doubles series', (select concat_ws('|', s ->> 'reason', s ->> 'listed') from jsonb_array_elements(public.tournament_signup_list('0e200000-0000-0000-0000-000000000001')) t,
  jsonb_array_elements(t -> 'series') s where s ->> 'name' = 'Dubbel C'), 'doubles|true');
select pg_temp.expect('the second player has the tournament in the agenda', (select array_to_string(series, ',') from public.my_tournaments() where id = '0e300000-0000-0000-0000-000000000001'), 'Dubbel C');
reset role;
select pg_temp.expect('both players get the call', (select count(*)::text from public.tournament_entry_users('0e700000-0000-0000-0000-000000000001')), '2');
select pg_temp.expect('names of a pair', public.tournament_entry_name('0e700000-0000-0000-0000-000000000001') || ', ' || public.tournament_entry_name('0e700000-0000-0000-0000-000000000001', true),
  'Dirk Dubbel / Rik Reserve, Dubbel Dirk / Reserve Rik');
select pg_temp.expect('no member number for helpers', (select count(*)::text from jsonb_array_elements(public.tournament_document_limited('0e300000-0000-0000-0000-000000000001') -> 'entries') x where x::text ~ '99500'), '0');
select set_config('test.token', (select public_token from public.tournament where id = '0e300000-0000-0000-0000-000000000001'), true);
set local role anon;
select pg_temp.expect('the public page shows both names, without numbers', (select concat_ws('|', count(*), bool_or(p::text ~ '99500|L999'), string_agg(e -> 'partner' ->> 'last_name', ',' order by e ->> 'id'))
  from public.tournament_public(current_setting('test.token')) p, jsonb_array_elements(p -> 'entries') e), '2|f|Reserve,Twee');
reset role;
rollback;
\echo federation rules test ok
