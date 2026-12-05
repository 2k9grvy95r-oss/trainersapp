-- Tactic boards: runs after access_test.sql (fixtures; test.m1 = match of the child,
-- coached by user 3, parent = user 6, user 5 = TD of the other wing).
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

select set_config('test.m1', (select id::text from public.match
  where player_id = '20000000-0000-0000-0000-000000000001' and opponent_name = 'Tegenstander' limit 1), false);

-- The coach draws a board for the match (trainers only at first) and a loose one.
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
insert into public.tactic_board (match_id, title, data)
values (current_setting('test.m1')::uuid, 'Kort op de voorhand', '{"v":1,"panels":1,"items":[]}');
insert into public.tactic_board (title, data) values ('Los bord', '{"v":1,"panels":2,"items":[]}');
select pg_temp.expect('coach sees both boards', (select count(*) from public.tactic_board), 2);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent does not see a trainers-only board', (select count(*) from public.tactic_board), 0);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
update public.tactic_board set show_player = true where match_id = current_setting('test.m1')::uuid;
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent sees the shared board of the child''s match', (select count(*) from public.tactic_board), 1);
update public.tactic_board set title = 'gehackt';
select pg_temp.expect('parent cannot change it', (select count(*) from public.tactic_board where title = 'gehackt'), 0);
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
select pg_temp.expect('someone of another wing sees no boards', (select count(*) from public.tactic_board), 0);
insert into public.tactic_board (title) values ('Eigen bord');
select pg_temp.expect('anyone can make an own loose board', (select count(*) from public.tactic_board), 1);
do $$ begin
  insert into public.tactic_board (match_id, title) values (current_setting('test.m1')::uuid, 'X');
  raise exception 'FAILED: outsider added a board to the match';
exception when insufficient_privilege then raise notice 'ok: outsider cannot add a board to this match';
end $$;
do $$ begin
  insert into public.tactic_board (created_by, title) values ('00000000-0000-0000-0000-000000000003', 'X');
  raise exception 'FAILED: board made in someone else''s name';
exception when insufficient_privilege then raise notice 'ok: no board in someone else''s name';
end $$;
reset role;
