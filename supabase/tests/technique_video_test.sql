-- Films next to the stroke technique: everybody reads them, only the admin adds or removes one.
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
insert into auth.users (id, email) values ('0d000000-0000-0000-0000-000000000001', 'manager4@test.be'), ('0d000000-0000-0000-0000-000000000002', 'stranger4@test.be');
insert into auth.users (id, email) values ('0e000000-0000-0000-0000-000000000001', 'admin5@test.be'), ('0e000000-0000-0000-0000-000000000002', 'player5@test.be');
update public.profile set is_admin = true where id = '0e000000-0000-0000-0000-000000000001';

select pg_temp.act_as('0e000000-0000-0000-0000-000000000001');
insert into public.technique_video (stroke, provider, provider_video_id) values ('smash', 'youtube', 'abcdefghijk');
reset role;

select pg_temp.act_as('0e000000-0000-0000-0000-000000000002');
select pg_temp.expect('player reads', (select count(*)::text from public.technique_video where provider_video_id = 'abcdefghijk'), '1');
do $$
begin
  insert into public.technique_video (stroke, provider, provider_video_id) values ('smash', 'vimeo', '123456');
  raise exception 'a player added a film';
exception when insufficient_privilege then null;
end $$;
delete from public.technique_video;
reset role;
select pg_temp.expect('player deletes nothing', (select count(*)::text from public.technique_video where provider_video_id = 'abcdefghijk'), '1');
rollback;
