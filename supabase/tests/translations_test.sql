-- Translation table: runs after access_test.sql (fixtures) and one sync of messages/*.json.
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

select pg_temp.expect('three languages per reference',
  (select count(distinct lang)::text from public.translation where desc_id = 'nav.home'), '3');

-- Everyone (also not logged in) can read the texts.
set role anon;
select pg_temp.expect('anon reads Dutch text', (select public.translations('nl') ->> 'flash.saved'), 'Bewaard.');
reset role;

-- A trainer cannot change a text.
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
update public.translation set text = 'hack' where desc_id = 'flash.saved' and lang = 'nl';
reset role;
select pg_temp.expect('trainer cannot change texts',
  (select text from public.translation where desc_id = 'flash.saved' and lang = 'nl'), 'Bewaard.');

-- The admin can, and a later sync keeps the admin's text but follows other standard texts.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
update public.translation set text = 'Opgeslagen.' where desc_id = 'flash.saved' and lang = 'nl';
reset role;
select pg_temp.expect('admin changed text',
  (select public.translations('nl') ->> 'flash.saved'), 'Opgeslagen.');
select public.sync_translations('{"flash.saved": {"nl": "Bewaard!", "fr": "Enregistré !", "en": "Saved!"}, "x.new": {"nl": "Nieuw"}}');
select pg_temp.expect('sync keeps admin text',
  (select text from public.translation where desc_id = 'flash.saved' and lang = 'nl'), 'Opgeslagen.');
select pg_temp.expect('sync follows standard text',
  (select text from public.translation where desc_id = 'flash.saved' and lang = 'en'), 'Saved!');
select pg_temp.expect('sync adds new reference', (select text from public.translation where desc_id = 'x.new'), 'Nieuw');
select pg_temp.expect('sync removes old references', (select count(*)::text from public.translation where desc_id = 'nav.home'), '0');

-- Admin functions: list and save; others are refused.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect('admin lists edited texts',
  (select public.admin_translations('', 'edited', 0, 50) ->> 'total'), '1');
select pg_temp.expect('admin saves via function',
  (select public.admin_save_translations('[{"desc_id":"x.new","lang":"fr","text":"Nouveau"},{"desc_id":"nope","lang":"fr","text":"x"}]'))::text, '1');
select pg_temp.expect('empty text resets to standard',
  (select public.admin_save_translations('[{"desc_id":"flash.saved","lang":"nl","text":""}]'))::text, '1');
reset role;
select pg_temp.expect('standard text back', (select text from public.translation where desc_id = 'flash.saved' and lang = 'nl'), 'Bewaard!');
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  perform public.admin_save_translations('[{"desc_id":"x.new","lang":"nl","text":"hack"}]');
  raise exception 'FAILED: trainer saved a translation';
exception when insufficient_privilege then raise notice 'ok: trainer cannot save translations';
end $$;
reset role;
\echo 'Translation tests passed.'
