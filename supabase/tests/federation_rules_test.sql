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
rollback;
\echo federation rules test ok
