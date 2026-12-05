-- Use of the app (logins and screens): runs after access_test.sql (fixtures).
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

-- The trainer logs in and opens screens; odd entries are skipped, repeats are counted.
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select public.log_login('password');
select public.log_login('hack');
select pg_temp.expect('screens stored', public.log_screens(jsonb_build_array(
  jsonb_build_object('s', '/trainings', 't', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  jsonb_build_object('s', '/trainings', 't', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  jsonb_build_object('s', '/players/[id]', 't', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  jsonb_build_object('s', '/x?y=<script>', 't', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  jsonb_build_object('s', '/old', 't', '2020-01-01T00:00:00Z'),
  jsonb_build_object('s', '/bad', 't', 'not a date')))::text, '2');
select public.log_screens('[{"s": "/trainings", "t": "2099-01-01T00:00:00Z"}]');
select pg_temp.expect('trainer cannot read usage', (select count(*)::text from public.usage_screen), '0');
select pg_temp.expect('trainer cannot read logins', (select count(*)::text from public.usage_login), '0');
do $$ begin
  perform public.usage_overview(current_date - 7, current_date);
  raise exception 'FAILED: trainer opened usage overview';
exception when insufficient_privilege then raise notice 'ok: trainer cannot open usage overview';
end $$;
select pg_temp.expect('own usage export', jsonb_array_length(public.usage_export() -> 'schermen')::text, '2');
reset role;

-- The other club's trainer only opens one screen.
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
select public.log_screens('[{"s": "/", "t": "2026-01-01T00:00:00Z"}]');
select public.log_screens(jsonb_build_array(jsonb_build_object('s', '/', 't', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))));
reset role;

insert into public.club (id, name, province_id)
select '10000000-0000-0000-0000-0000000000e1', 'Usage club', province_id from public.club where id = '10000000-0000-0000-0000-000000000002';
insert into public.role_assignment (user_id, role, club_id)
values ('00000000-0000-0000-0000-000000000003', 'trainer', '10000000-0000-0000-0000-0000000000e1');

select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect('one login, invalid method skipped', (select count(*)::text from public.usage_login), '1');
select pg_temp.expect('repeat counted, future clamped to now',
  (select views::text from public.usage_screen where screen = '/trainings'), '3');
select pg_temp.expect('overview users',
  (public.usage_overview(current_date - 7, current_date) -> 'totals' ->> 'users'), '2');
select pg_temp.expect('top screen',
  (public.usage_overview(current_date - 7, current_date) -> 'screens' -> 0 ->> 'screen'), '/trainings');
select pg_temp.expect('active today',
  (select d ->> 'users' from jsonb_array_elements(public.usage_overview(current_date - 7, current_date) -> 'days') d
   where d ->> 'day' = to_char(current_date, 'YYYY-MM-DD')), '2');
select pg_temp.expect('filter on club',
  (public.usage_overview(current_date - 7, current_date, null, '10000000-0000-0000-0000-0000000000e1') -> 'totals' ->> 'users'), '1');
select pg_temp.expect('filter on role',
  (public.usage_overview(current_date - 7, current_date, 'club_manager') -> 'totals' ->> 'users'), '1');
select pg_temp.expect('filter on role without users',
  (public.usage_overview(current_date - 7, current_date, 'sparring') -> 'totals' ->> 'users'), '0');
select pg_temp.expect('search by email',
  (public.usage_overview(current_date - 7, current_date, null, null, null, 'otherclub') -> 'users' -> 0 ->> 'email'), 'otherclubtrainer@test');
select pg_temp.expect('roles of user',
  (public.usage_overview(current_date - 7, current_date, null, null, null, 'otherclub') -> 'users' -> 0 ->> 'roles'), 'coach, trainer');
select pg_temp.expect('visits of one user',
  jsonb_array_length(public.usage_overview(current_date - 7, current_date, null, null, '00000000-0000-0000-0000-000000000002') -> 'visits')::text, '2');
reset role;

-- Retention: old rows go at night.
insert into public.usage_screen (user_id, day, screen, first_at, last_at)
values ('00000000-0000-0000-0000-000000000002', current_date - 366, '/old', now() - interval '366 days', now() - interval '366 days');
insert into public.usage_login (user_id, at, method) values ('00000000-0000-0000-0000-000000000002', now() - interval '731 days', 'link');
select pg_temp.expect('prune removes old rows', public.prune_usage()::text, '2');

-- Player with own login: the export of the player holds their usage; erasure removes it.
select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select public.log_login('link');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
do $$ begin
  perform public.usage_export('20000000-0000-0000-0000-000000000002');
  raise exception 'FAILED: other parent exported usage';
exception when insufficient_privilege then raise notice 'ok: unrelated parent cannot export usage';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000007');
select pg_temp.expect('player exports own usage',
  jsonb_array_length(public.usage_export('20000000-0000-0000-0000-000000000002') -> 'logins')::text, '1');
reset role;
update public.player set deleted_at = now() where id = '20000000-0000-0000-0000-000000000002';
insert into public.erasure_request (player_id, confirmed_at, purge_after)
values ('20000000-0000-0000-0000-000000000002', now() - interval '31 days', now() - interval '1 day');
select public.purge_erased_players();
select pg_temp.expect('erasure removes usage',
  (select count(*)::text from public.usage_login where user_id = '00000000-0000-0000-0000-000000000007'), '0');

\echo Usage tests passed.
