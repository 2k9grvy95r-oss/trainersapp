-- The link with the club's Nextcloud: the promise of link_v1_*, keys, versions and what changed.
-- When this fails after a change of the database: adapt the link_v1_<part>_out / _in functions, not
-- this test. The Nextcloud of a club counts on these names.
\set ON_ERROR_STOP on
begin;
create function pg_temp.expect(label text, actual text, expected text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FAILED: % (got %, expected %)', label, actual, expected; end if;
  raise notice 'ok: %', label;
end $$;
create function pg_temp.act_as(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), true);
  if p is null then execute 'set local role anon'; else execute 'set local role authenticated'; end if;
end $$;

insert into auth.users (id, email) values ('0e000000-0000-0000-0000-000000000001', 'link-admin@test'), ('0e000000-0000-0000-0000-000000000002', 'link-nobody@test');
insert into public.club (id, name, province_id) select x.id::uuid, x.name, (select id from public.province order by name limit 1)
from (values ('0e100000-0000-0000-0000-000000000001', 'Linkclub'), ('0e100000-0000-0000-0000-000000000002', 'Andere club')) x (id, name);
insert into public.club_function (club_id, user_id, function) values ('0e100000-0000-0000-0000-000000000001', '0e000000-0000-0000-0000-000000000001', 'chair');
insert into public.material (id, org_type, org_id, name) values
  ('0e200000-0000-0000-0000-000000000001', 'club', '0e100000-0000-0000-0000-000000000001', 'Tafel'),
  ('0e200000-0000-0000-0000-000000000002', 'club', '0e100000-0000-0000-0000-000000000002', 'Geheim');

-- Keys
select pg_temp.act_as('0e000000-0000-0000-0000-000000000002');
do $$ begin
  perform public.club_link_create('0e100000-0000-0000-0000-000000000001', 'x');
  raise exception 'FAILED: a stranger made a key';
exception when insufficient_privilege then raise notice 'ok: a stranger makes no key'; end $$;
reset role;
select pg_temp.act_as('0e000000-0000-0000-0000-000000000001');
select set_config('test.key', public.club_link_create('0e100000-0000-0000-0000-000000000001', 'Cloud'), true);
select pg_temp.expect('the admin sees the link', (select label from public.club_link), 'Cloud');
do $$ begin
  perform key_hash from public.club_link;
  raise exception 'FAILED: the hash is readable';
exception when insufficient_privilege then raise notice 'ok: not its hash'; end $$;
reset role;

-- The promise: these fields exist with this type, and what goes out has exactly the described fields.
select pg_temp.expect('fields of material (v1)',
  (select string_agg((f ->> 'name') || ':' || (f ->> 'type'), ' ' order by f ->> 'name') from jsonb_array_elements(public.link_v1_fields('material')) f
   where f ->> 'name' in ('name', 'category', 'quantity', 'location', 'bought_on', 'value_cents', 'condition', 'note')),
  'bought_on:date category:text condition:choice location:text name:text note:text quantity:int value_cents:money');
select pg_temp.expect('material gives what it describes',
  (select string_agg(k, ' ' order by k) from jsonb_object_keys(public.link_v1_data('material', '0e200000-0000-0000-0000-000000000001', '0e100000-0000-0000-0000-000000000001')) k),
  (select string_agg(f ->> 'name', ' ' order by f ->> 'name') from jsonb_array_elements(public.link_v1_fields('material')) f));

select pg_temp.act_as(null);
select set_config('test.d', public.link_v1_describe(current_setting('test.key'))::text, true);
select pg_temp.expect('describes the club', current_setting('test.d')::jsonb #>> '{club,name}', 'Linkclub');
select pg_temp.expect('counts only this club', current_setting('test.d')::jsonb #>> '{parts,0,count}', '1');
do $$ begin
  perform public.link_v1_describe('ttk_wrong');
  raise exception 'FAILED: a wrong key works';
exception when invalid_authorization_specification then raise notice 'ok: a wrong key does not work'; end $$;
do $$ begin
  perform public.link_v1_data('material', '0e200000-0000-0000-0000-000000000002', '0e100000-0000-0000-0000-000000000002');
  raise exception 'FAILED: data without a key';
exception when insufficient_privilege then raise notice 'ok: no data without a key'; end $$;

-- Every field makes the round trip.
create function pg_temp.push(p_id text, p_base bigint, p_fields jsonb, p_deleted boolean default false) returns jsonb language sql as $$
  select public.link_v1_push(current_setting('test.key'), 'material', p_id::uuid, p_base, p_fields, p_deleted) $$;
select set_config('test.r', pg_temp.push('0e200000-0000-0000-0000-000000000009', null,
  '{"name":"Robot","category":"Robots","quantity":2,"location":"Zaal","bought_on":"2026-09-01","value_cents":45000,"condition":"new","note":"Nieuw"}')::text, true);
select pg_temp.expect('a new record', current_setting('test.r')::jsonb ->> 'status', 'ok');
select pg_temp.expect('comes back the same', (current_setting('test.r')::jsonb -> 'data')::text,
  '{"name":"Robot","category":"Robots","quantity":2,"location":"Zaal","bought_on":"2026-09-01","value_cents":45000,"condition":"new","note":"Nieuw"}'::jsonb::text);
select set_config('test.v', current_setting('test.r')::jsonb ->> 'version', true);
select set_config('test.r', pg_temp.push('0e200000-0000-0000-0000-000000000009', current_setting('test.v')::bigint, '{"note":null,"quantity":3}')::text, true);
select pg_temp.expect('only the given fields change', current_setting('test.r')::jsonb #>> '{data,name}', 'Robot');
select pg_temp.expect('... and can be emptied', current_setting('test.r')::jsonb #>> '{data,note}', null);
select pg_temp.expect('an old version is stale', pg_temp.push('0e200000-0000-0000-0000-000000000009', current_setting('test.v')::bigint, '{"quantity":9}') ->> 'status', 'stale');
select pg_temp.expect('... and changes nothing', pg_temp.push('0e200000-0000-0000-0000-000000000009', 1, '{"quantity":9}') #>> '{data,quantity}', '3');
select set_config('test.v', current_setting('test.r')::jsonb ->> 'version', true);
select pg_temp.expect('a wrong value is refused', pg_temp.push('0e200000-0000-0000-0000-000000000009', current_setting('test.v')::bigint, '{"quantity":-1}') ->> 'reason', 'invalid');
select pg_temp.expect('an unknown field is refused', pg_temp.push('0e200000-0000-0000-0000-000000000009', current_setting('test.v')::bigint, '{"color":"x"}') ->> 'reason', 'unknown_field');
select pg_temp.expect('nothing of another club', pg_temp.push('0e200000-0000-0000-0000-000000000002', null, '{"name":"x"}') ->> 'reason', 'not_yours');
select set_config('test.r', pg_temp.push('0e200000-0000-0000-0000-000000000009', current_setting('test.v')::bigint, null, true)::text, true);
select pg_temp.expect('deleted', current_setting('test.r')::jsonb ->> 'deleted', 'true');
select pg_temp.expect('... and put back', pg_temp.push('0e200000-0000-0000-0000-000000000009', (current_setting('test.r')::jsonb ->> 'version')::bigint, '{"name":"Robot"}') ->> 'status', 'ok');
reset role;

-- Saving without a change is no change.
select set_config('test.v', (select seq::text from public.link_state where record_id = '0e200000-0000-0000-0000-000000000001'), true);
update public.material set updated_at = now() + interval '1 hour', name = 'Tafel' where id = '0e200000-0000-0000-0000-000000000001';
select pg_temp.expect('no change, same version', (select seq::text from public.link_state where record_id = '0e200000-0000-0000-0000-000000000001'), current_setting('test.v'));

-- Withdrawn key
select pg_temp.act_as('0e000000-0000-0000-0000-000000000001');
select public.club_link_revoke(id) from public.club_link;
reset role;
select pg_temp.act_as(null);
do $$ begin
  perform public.link_v1_describe(current_setting('test.key'));
  raise exception 'FAILED: a withdrawn key works';
exception when invalid_authorization_specification then raise notice 'ok: a withdrawn key does not work'; end $$;
reset role;
rollback;
\echo 'Club link tests passed.'
