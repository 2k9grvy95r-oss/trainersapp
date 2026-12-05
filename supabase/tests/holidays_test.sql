-- Holidays, closed days and training series: runs after access_test.sql (fixtures).
\set ON_ERROR_STOP on

create function pg_temp.act_as(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p::text, false);
  execute 'set role authenticated';
end $$;
create function pg_temp.expect(label text, actual text, expected text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAILED: % (got %, expected %)', label, actual, expected;
  end if;
  raise notice 'ok: %', label;
end $$;

-- Import as the workflow does (no logged-in user), in the shape of openholidaysapi.org.
select pg_temp.expect('import', public.import_holidays(
  '[{"id": "p1", "startDate": "2026-12-25", "endDate": "2026-12-25", "nationwide": true,
     "name": [{"language": "NL", "text": "Kerstmis"}, {"language": "FR", "text": "Noël"}]}]',
  '[{"id": "s1", "startDate": "2026-12-21", "endDate": "2027-01-03", "nationwide": false,
     "groups": [{"code": "BE-NL"}], "name": [{"language": "NL", "text": "Kerstvakantie"}]},
    {"id": "s2", "startDate": "2026-10-19", "endDate": "2026-11-01", "nationwide": false,
     "groups": [{"code": "BE-FR"}], "name": [{"language": "FR", "text": "Congé d''automne"}]}]',
  '2026-09-01', '2027-08-31')::text, '3');
select pg_temp.expect('names and communities',
  (select string_agg(kind || '/' || community || '/' || name_nl || '/' || coalesce(name_fr, '-'), ',' order by starts_on) from public.holiday),
  'school/fr/Congé d''automne/Congé d''automne,school/nl/Kerstvakantie/-,public/all/Kerstmis/Noël');
-- A second import without s2 removes it; a holiday added by hand stays.
insert into public.holiday (kind, community, starts_on, ends_on, name_nl, manual) values ('school', 'fr', '2027-07-03', '2027-08-23', 'Zomer', true);
select public.import_holidays('[]', '[{"id": "s1", "startDate": "2026-12-21", "endDate": "2027-01-03", "groups": [{"code": "BE-NL"}], "name": [{"language": "NL", "text": "Kerstvakantie"}]}]', '2026-09-01', '2027-08-31');
select pg_temp.expect('reimport keeps manual, drops missing', (select string_agg(name_nl, ',' order by starts_on) from public.holiday), 'Kerstvakantie,Zomer');

-- A trainer cannot import or add holidays, but can read them.
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  perform public.import_holidays('[]', '[]', '2026-09-01', '2027-08-31');
  raise exception 'FAILED: trainer imported holidays';
exception when insufficient_privilege then raise notice 'ok: trainer cannot import';
end $$;
do $$ begin
  insert into public.holiday (kind, starts_on, ends_on, name_nl, manual) values ('public', '2027-01-02', '2027-01-02', 'x', true);
  raise exception 'FAILED: trainer added a holiday';
exception when insufficient_privilege then raise notice 'ok: trainer cannot add holiday';
end $$;
select pg_temp.expect('trainer reads holidays', (select count(*)::text from public.holiday), '2');
select pg_temp.expect('community of a VTTL club group', public.group_community('30000000-0000-0000-0000-000000000001'), 'nl');

-- Closed days: trainer for own group, not for the club; club manager for the club.
insert into public.closed_day (group_id, starts_on, ends_on, reason) values ('30000000-0000-0000-0000-000000000001', '2027-02-10', '2027-02-10', 'Zaal bezet');
do $$ begin
  insert into public.closed_day (club_id, starts_on, ends_on) values ('10000000-0000-0000-0000-000000000001', '2027-03-01', '2027-03-01');
  raise exception 'FAILED: trainer closed the club';
exception when insufficient_privilege then raise notice 'ok: trainer cannot close the club';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
do $$ begin
  insert into public.closed_day (group_id, starts_on, ends_on) values ('30000000-0000-0000-0000-000000000001', '2027-03-01', '2027-03-01');
  raise exception 'FAILED: other club trainer closed the group';
exception when insufficient_privilege then raise notice 'ok: other club trainer cannot close the group';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into public.closed_day (club_id, starts_on, ends_on, reason) values ('10000000-0000-0000-0000-000000000001', '2027-03-01', '2027-03-07', 'Clubfeest');
select pg_temp.expect('closed days of the group', (select string_agg(scope || ':' || reason, ',' order by starts_on) from public.group_closed_days('30000000-0000-0000-0000-000000000001')), 'group:Zaal bezet,club:Clubfeest');

-- Series: copies plus the first training share one series id.
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
create temp table copies as
  select x as id from public.copy_training('40000000-0000-0000-0000-000000000001', array['2027-01-13', '2027-01-20']::date[]) x;
select public.link_series('40000000-0000-0000-0000-000000000001', (select array_agg(id) from copies));
select pg_temp.expect('one series', (select count(distinct series_id)::text from public.training
  where id = '40000000-0000-0000-0000-000000000001' or id in (select id from copies)), '1');
select pg_temp.expect('series id set', (select (series_id is not null)::text from public.training where id = '40000000-0000-0000-0000-000000000001'), 'true');
reset role;
\echo Holiday tests passed.
