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
rollback;
\echo federation rules test ok
