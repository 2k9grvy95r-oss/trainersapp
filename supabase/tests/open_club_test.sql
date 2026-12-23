-- Open to everyone: trial trainings, guests of a camp, club news with photos, the club ladder.
-- Runs after club_year_test.sql. Uses own people and an own club.
\set ON_ERROR_STOP on

create function pg_temp.act_as(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false);
  if p is null then execute 'set role anon'; else execute 'set role authenticated'; end if;
end $$;
create function pg_temp.expect(label text, actual text, expected text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAILED: % (got %, expected %)', label, actual, expected;
  end if;
  raise notice 'ok: %', label;
end $$;
-- The statement must be refused with this error code.
create function pg_temp.refused(label text, statement text, code text) returns void language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlstate <> code then raise exception 'FAILED: % (got % %, expected %)', label, sqlstate, sqlerrm, code; end if;
    raise notice 'ok: %', label;
    return;
  end;
  raise exception 'FAILED: % (was allowed)', label;
end $$;

insert into auth.users (id, email) values
  ('dd000000-0000-0000-0000-000000000001', 'secretary@open.test'), ('dd000000-0000-0000-0000-000000000002', 'trainer@open.test'),
  ('dd000000-0000-0000-0000-000000000003', 'ann@open.test'), ('dd000000-0000-0000-0000-000000000004', 'parent@open.test'),
  ('dd000000-0000-0000-0000-000000000005', 'stranger@open.test'), ('dd000000-0000-0000-0000-000000000006', 'bob@open.test');
insert into public.club (id, name, city, province_id)
select x.id::uuid, x.name, 'Genk', (select p.id from public.province p join public.wing w on w.id = p.wing_id where w.code = 'VTTL' order by p.name limit 1)
from (values ('dd100000-0000-0000-0000-000000000001', 'TTC Open'), ('dd100000-0000-0000-0000-000000000002', 'TTC Dicht')) x(id, name);
insert into public.player (id, club_id, user_id, first_name, last_name, birth_date, ranking) values
  ('dd200000-0000-0000-0000-000000000001', 'dd100000-0000-0000-0000-000000000001', 'dd000000-0000-0000-0000-000000000003', 'Ann', 'Een', '1990-01-01', 'E6'),
  ('dd200000-0000-0000-0000-000000000002', 'dd100000-0000-0000-0000-000000000001', 'dd000000-0000-0000-0000-000000000006', 'Bob', 'Twee', '1991-01-01', 'B2'),
  ('dd200000-0000-0000-0000-000000000003', 'dd100000-0000-0000-0000-000000000001', null, 'Kind', 'Drie', '2016-01-01', 'NG'),
  ('dd200000-0000-0000-0000-000000000004', 'dd100000-0000-0000-0000-000000000001', null, 'Zus', 'Vier', '2015-01-01', 'NG'),
  ('dd200000-0000-0000-0000-000000000005', 'dd100000-0000-0000-0000-000000000001', null, 'Cas', 'Vijf', '1980-01-01', 'C4'),
  ('dd200000-0000-0000-0000-000000000006', 'dd100000-0000-0000-0000-000000000001', null, 'Jong', 'Onbekend', null, 'NG'),
  ('dd200000-0000-0000-0000-000000000007', 'dd100000-0000-0000-0000-000000000002', 'dd000000-0000-0000-0000-000000000005', 'Vreemd', 'Zeven', '1985-01-01', 'E0');
insert into public.parent_child (parent_id, player_id) values ('dd000000-0000-0000-0000-000000000004', 'dd200000-0000-0000-0000-000000000003');
insert into public.role_assignment (user_id, role, club_id) values
  ('dd000000-0000-0000-0000-000000000001', 'club_manager', 'dd100000-0000-0000-0000-000000000001'),
  ('dd000000-0000-0000-0000-000000000002', 'trainer', 'dd100000-0000-0000-0000-000000000001');
insert into public.training_group (id, name, kind, club_id, season_id)
select 'dd300000-0000-0000-0000-000000000001', 'Starters', 'youth', 'dd100000-0000-0000-0000-000000000001', (select id from public.season order by starts_on desc limit 1);
insert into public.group_trainer (group_id, user_id) values ('dd300000-0000-0000-0000-000000000001', 'dd000000-0000-0000-0000-000000000002');
insert into public.group_member (group_id, player_id) values ('dd300000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000006');
insert into public.training (id, group_id, trainer_id, date, start_time, status) values
  ('dd400000-0000-0000-0000-000000000001', 'dd300000-0000-0000-0000-000000000001', 'dd000000-0000-0000-0000-000000000002', public.brussels_today() + 3, '19:00', 'planned'),
  ('dd400000-0000-0000-0000-000000000002', 'dd300000-0000-0000-0000-000000000001', 'dd000000-0000-0000-0000-000000000002', public.brussels_today() + 60, '19:00', 'planned');
insert into public.club_signup (club_id, token, open) values ('dd100000-0000-0000-0000-000000000001', 'opentoken0000000000000001', true);

-- 1. Trial training ----------------------------------------------------------------------------------
select pg_temp.act_as(null);
select pg_temp.expect('no places set: nothing to choose', (select count(*)::text from public.signup_trainings('opentoken0000000000000001')), '0');
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000003');
select pg_temp.refused('a player does not set the places', $q$select public.set_group_trial_spots('dd300000-0000-0000-0000-000000000001', 5)$q$, '42501');
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000002');
select public.set_group_trial_spots('dd300000-0000-0000-0000-000000000001', 1);
reset role;
select pg_temp.act_as(null);
select pg_temp.expect('one training within four weeks, one place', (select string_agg(training_id || ' ' || free, ',') from public.signup_trainings('opentoken0000000000000001')), 'dd400000-0000-0000-0000-000000000001 1');
select pg_temp.expect('a wrong link shows nothing', (select count(*)::text from public.signup_trainings('nope')), '0');
select public.submit_member_application('opentoken0000000000000001', 'Nieuw', 'Gezicht', 2015, 'New@Open.test', '0470', 'visit http://spam.test', 'dd400000-0000-0000-0000-000000000001', 'fr');
select pg_temp.expect('then it is full', (select count(*)::text from public.signup_trainings('opentoken0000000000000001')), '0');
select pg_temp.refused('a second one does not fit', $q$select public.submit_member_application('opentoken0000000000000001', 'Te', 'Laat', 2015, 'late@open.test', null, null, 'dd400000-0000-0000-0000-000000000001', 'nl')$q$, '22023');
select pg_temp.refused('a training too far away cannot be booked', $q$select public.submit_member_application('opentoken0000000000000001', 'Te', 'Ver', 2015, 'far@open.test', null, null, 'dd400000-0000-0000-0000-000000000002', 'nl')$q$, '22023');
select public.submit_member_application('opentoken0000000000000001', 'Zonder', 'Proef', 2015, 'plain@open.test', null, null);
select pg_temp.refused('a visitor does not see who comes', $q$select * from public.training_trials('dd400000-0000-0000-0000-000000000001')$q$, '42501');
reset role;
select pg_temp.expect('one mail, in French, to the newcomer', (select string_agg(to_email || ' ' || (subject like 'Votre entraînement%'), ',') from public.guest_mail where club_id = 'dd100000-0000-0000-0000-000000000001'), 'new@open.test true');
select pg_temp.expect('nothing the visitor typed is in the mail', (select count(*)::text from public.guest_mail where club_id = 'dd100000-0000-0000-0000-000000000001' and (body ~ 'spam|Gezicht' or subject ~ 'Gezicht')), '0');
select pg_temp.expect('the trainer is told', (select payload ->> 'player' from public.notification where kind = 'trial_booked' and user_id = 'dd000000-0000-0000-0000-000000000002'), 'Nieuw Gezicht');
select pg_temp.act_as('dd000000-0000-0000-0000-000000000003');
select pg_temp.expect('a member does not see the newcomers', (select count(*)::text from public.training_trials('dd400000-0000-0000-0000-000000000001')), '0');
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000002');
select pg_temp.expect('the trainer sees who comes', (select name || ' ' || birth_year from public.training_trials('dd400000-0000-0000-0000-000000000001')), 'Nieuw Gezicht 2015');
select public.set_trial_came((select id from public.training_trials('dd400000-0000-0000-0000-000000000001')), true);
select pg_temp.expect('and notes who was there', (select came::text from public.training_trials('dd400000-0000-0000-0000-000000000001')), 'true');
reset role;
update public.training set start_time = '18:00' where id = 'dd400000-0000-0000-0000-000000000001';
update public.training set status = 'cancelled' where id = 'dd400000-0000-0000-0000-000000000001';
select pg_temp.expect('moved and cancelled: two more mails', (select count(*) || ' ' || count(*) filter (where subject like '%déplacé%') || ' ' || count(*) filter (where subject like '%annulé%')
  from public.guest_mail where to_email = 'new@open.test'), '3 1 1');
delete from public.training where id = 'dd400000-0000-0000-0000-000000000001';
select pg_temp.expect('removed after it was cancelled: no mail again, the application stays', (select count(*)::text from public.guest_mail where to_email = 'new@open.test')
  || ' ' || (select count(*) from public.member_application where email = 'new@open.test' and trial_training_id is null), '3 1');

-- 2. Guests of a camp ----------------------------------------------------------------------------------
insert into public.camp (id, org_kind, org_id, title, starts_on, ends_on, price_cents, max_participants, public_token, created_by)
values ('dd500000-0000-0000-0000-000000000001', 'club', 'dd100000-0000-0000-0000-000000000001', 'Paasstage', public.brussels_today() + 20, public.brussels_today() + 22, 5000, 2, 'aaaaaaaaaaaaaaaaaaaaaaaa', 'dd000000-0000-0000-0000-000000000001');
insert into public.club_finance (club_id, iban, account_name) values ('dd100000-0000-0000-0000-000000000001', 'BE68539007547034', 'TTC Open')
  on conflict (club_id) do update set iban = excluded.iban, account_name = excluded.account_name;
insert into public.camp_participant (camp_id, player_id, status) values ('dd500000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000001', 'registered');
create temp table guest (n integer, token text);
grant all on guest to anon, authenticated;
select pg_temp.act_as(null);
select pg_temp.expect('a camp for members only has no public page', public.camp_public('aaaaaaaaaaaaaaaaaaaaaaaa')::text, null);
select pg_temp.refused('nor a registration', $q$select public.register_camp_guest('aaaaaaaaaaaaaaaaaaaaaaaa', 'Gast', 'Een', 2012, 'g@open.test', null, null, null, 'nl')$q$, 'P0002');
reset role;
update public.camp set open_to_public = true where id = 'dd500000-0000-0000-0000-000000000001';
select pg_temp.act_as(null);
select pg_temp.expect('opened: one place left', (select (x ->> 'free') || ' ' || (x ->> 'organiser') || ' ' || (x ->> 'closed') from public.camp_public('aaaaaaaaaaaaaaaaaaaaaaaa') x), '1 TTC Open false');
insert into guest select 1, public.register_camp_guest('aaaaaaaaaaaaaaaaaaaaaaaa', 'Gast', 'Een', 2012, 'g@open.test', null, 'TTC Elders', 'www.spam.test', 'nl');
insert into guest select 2, public.register_camp_guest('aaaaaaaaaaaaaaaaaaaaaaaa', 'Gast', 'Twee', 2012, 'g2@open.test', null, null, null, 'en');
select pg_temp.refused('the same person twice', $q$select public.register_camp_guest('aaaaaaaaaaaaaaaaaaaaaaaa', 'gast', 'een', 2012, 'G@open.test', null, null, null, 'nl')$q$, '23505');
select pg_temp.expect('the last place, then the waiting list', (select string_agg(public.camp_guest_info(token) ->> 'status', ',' order by n) from guest), 'registered,waitlist');
select pg_temp.expect('with what to pay and where', (select (i ->> 'open_cents') || ' ' || (i ->> 'iban') from guest, public.camp_guest_info(token) i where n = 1), '5000 BE68539007547034');
select pg_temp.refused('a visitor does not read the list', 'select * from public.camp_guest', '42501');
reset role;
select pg_temp.expect('nothing the visitor typed is in the mail', (select count(*) || ' ' || count(*) filter (where body ~ 'spam|Gast') from public.guest_mail where to_email like 'g%@open.test'), '2 0');
select pg_temp.expect('the organiser is told', (select count(*)::text from public.notification where kind = 'camp_guest' and user_id = 'dd000000-0000-0000-0000-000000000001'), '2');
select pg_temp.act_as('dd000000-0000-0000-0000-000000000003');
select pg_temp.expect('a member does not see the guests', (select count(*)::text from public.camp_guest), '0');
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000001');
select pg_temp.expect('the organiser does', (select count(*)::text from public.camp_guest), '2');
update public.camp_guest set paid_at = public.brussels_today() where first_name = 'Gast' and last_name = 'Een';
select pg_temp.expect('ticked as paid: all is paid', (select paid_cents::text from public.camp_guest where last_name = 'Een'), '5000');
update public.camp_guest set paid_at = null where first_name = 'Gast' and last_name = 'Een';
select pg_temp.expect('and back', (select paid_cents::text from public.camp_guest where last_name = 'Een'), '0');
reset role;
select set_config('test.ref', (select regexp_replace(reference, '\D', '', 'g') from public.camp_guest where last_name = 'Een'), false);
select pg_temp.act_as('dd000000-0000-0000-0000-000000000001');
select public.import_bank_lines('club', 'dd100000-0000-0000-0000-000000000001', jsonb_build_array(jsonb_build_object(
  'date', public.brussels_today(), 'amount_cents', 5000, 'name', 'Ouder Gast', 'message', '+++' || substr(current_setting('test.ref'), 1, 3) || '/' || substr(current_setting('test.ref'), 4, 4) || '/' || substr(current_setting('test.ref'), 8) || '+++')));
select pg_temp.expect('the bank statement finds the guest', (select paid_cents || ' ' || (paid_at is not null) from public.camp_guest where last_name = 'Een'), '5000 true');
reset role;
select pg_temp.act_as(null);
select public.cancel_camp_guest((select token from guest where n = 1));
select pg_temp.expect('a guest cancels', (select public.camp_guest_info(token) ->> 'status' from guest where n = 1), 'cancelled');
reset role;
select pg_temp.expect('the organiser hears of the free place', (select payload ->> 'number' from public.notification where kind = 'camp_spot' and user_id = 'dd000000-0000-0000-0000-000000000001'), '1');
select pg_temp.act_as('dd000000-0000-0000-0000-000000000001');
update public.camp_guest set status = 'registered' where last_name = 'Twee';
reset role;
select pg_temp.expect('who moves up gets a mail', (select count(*)::text from public.guest_mail where to_email = 'g2@open.test' and body like '%You are registered%' and body like '%50.00 euro%'), '1');
update public.camp set starts_on = public.brussels_today() - 401, ends_on = public.brussels_today() - 400 where id = 'dd500000-0000-0000-0000-000000000001';
select pg_temp.expect('a year later the guests are erased', public.purge_camp_guests()::text, '2');
select pg_temp.expect('what was paid stays in the journal', (select count(*)::text from public.fin_entry where org_id = 'dd100000-0000-0000-0000-000000000001' and amount_cents = 5000), '1');

-- 3. News with photos -------------------------------------------------------------------------------------
insert into public.club_public (club_id, enabled) values ('dd100000-0000-0000-0000-000000000001', true) on conflict (club_id) do update set enabled = true;
insert into public.club_news (id, club_id, title, body, public) values
  ('dd600000-0000-0000-0000-000000000001', 'dd100000-0000-0000-0000-000000000001', 'Voor iedereen', 'Tekst', true),
  ('dd600000-0000-0000-0000-000000000002', 'dd100000-0000-0000-0000-000000000001', 'Enkel leden', '', false);
select pg_temp.act_as('dd000000-0000-0000-0000-000000000003');
select pg_temp.refused('a member does not write news', $q$insert into public.club_news (club_id, title) values ('dd100000-0000-0000-0000-000000000001', 'x')$q$, '42501');
select pg_temp.expect('a member reads it', (select count(*)::text from public.club_news), '2');
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000005');
select pg_temp.expect('another club does not', (select count(*)::text from public.club_news), '0');
reset role;
select pg_temp.act_as(null);
select pg_temp.expect('the public page shows only the public one', (select string_agg(x ->> 'title', ',') from jsonb_array_elements(public.public_club_news('dd100000-0000-0000-0000-000000000001')) x), 'Voor iedereen');
select pg_temp.expect('and the link to become a member', public.public_club_links('dd100000-0000-0000-0000-000000000001') ->> 'signup', 'opentoken0000000000000001');
select pg_temp.expect('a club without a public page shows nothing', public.public_club_links('dd100000-0000-0000-0000-000000000002')::text, null);
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000001');
insert into public.club_news_photo (id, news_id, path) values ('dd700000-0000-0000-0000-000000000001', 'dd600000-0000-0000-0000-000000000001', 'dd100000-0000-0000-0000-000000000001/dd700000-0000-0000-0000-0000000000aa.jpg');
select pg_temp.refused('no file of another club', $q$insert into public.club_news_photo (news_id, path) values ('dd600000-0000-0000-0000-000000000001', 'dd100000-0000-0000-0000-000000000002/dd700000-0000-0000-0000-0000000000ab.jpg')$q$, '42501');
select pg_temp.refused('"checked" cannot be ticked by hand', $q$update public.club_news_photo set checked = true$q$, '42501');
select pg_temp.expect('the young ones of the club; nobody has a consent yet', (select string_agg(name || ' ' || allowed, ',') from public.club_photo_youth('dd100000-0000-0000-0000-000000000001')), 'Jong Onbekend false,Kind Drie false,Zus Vier false');
select pg_temp.refused('not on a photo without consent', $q$select public.check_club_photo('dd700000-0000-0000-0000-000000000001', array['dd200000-0000-0000-0000-000000000003']::uuid[])$q$, '22023');
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000003');
select pg_temp.expect('a new photo is hidden', (select count(*)::text from public.club_news_photo) || coalesce(public.club_photo_path('dd700000-0000-0000-0000-000000000001'), ' none'), '0 none');
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000004');
select public.set_consents('dd200000-0000-0000-0000-000000000003', '{"photos_and_media": true}');
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000001');
select public.check_club_photo('dd700000-0000-0000-0000-000000000001', array['dd200000-0000-0000-0000-000000000003']::uuid[]);
reset role;
select pg_temp.act_as(null);
select pg_temp.expect('with consent it is shown, also on the public page', (public.club_photo_path('dd700000-0000-0000-0000-000000000001') is not null)::text
  || ' ' || jsonb_array_length(public.public_club_news('dd100000-0000-0000-0000-000000000001') -> 0 -> 'photos'), 'true 1');
select pg_temp.expect('the file too', public.club_photo_file('dd100000-0000-0000-0000-000000000001/dd700000-0000-0000-0000-0000000000aa.jpg', false)::text, 'true');
select pg_temp.expect('not to write', public.club_photo_file('dd100000-0000-0000-0000-000000000001/dd700000-0000-0000-0000-0000000000aa.jpg', true)::text, 'false');
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000004');
select public.set_consents('dd200000-0000-0000-0000-000000000003', '{"photos_and_media": false}');
reset role;
select pg_temp.act_as(null);
select pg_temp.expect('consent taken back: gone at once', coalesce(public.club_photo_path('dd700000-0000-0000-0000-000000000001'), 'none')
  || ' ' || public.club_photo_file('dd100000-0000-0000-0000-000000000001/dd700000-0000-0000-0000-0000000000aa.jpg', false), 'none false');
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000001');
select public.announce_club_news('dd600000-0000-0000-0000-000000000002');
select pg_temp.expect('told only once', public.announce_club_news('dd600000-0000-0000-0000-000000000002')::text, '0');
reset role;
select pg_temp.expect('the members and the parents hear of it', (select count(distinct user_id)::text from public.notification where kind = 'club_news' and payload ->> 'news_id' = 'dd600000-0000-0000-0000-000000000002'
  and user_id in ('dd000000-0000-0000-0000-000000000003', 'dd000000-0000-0000-0000-000000000004', 'dd000000-0000-0000-0000-000000000005')), '2');

-- 4. The ladder ----------------------------------------------------------------------------------------------
create function pg_temp.standing() returns text language sql as $$
  select string_agg(split_part(p ->> 'name', ' ', 1), ',' order by (p ->> 'place')::int) from jsonb_array_elements(public.club_ladders('dd100000-0000-0000-0000-000000000001') -> 0 -> 'players') p
$$;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000003');
select pg_temp.refused('a member makes no ladder', $q$insert into public.ladder (club_id, name) values ('dd100000-0000-0000-0000-000000000001', 'x')$q$, '42501');
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000001');
insert into public.ladder (id, club_id, name, reach) values ('dd800000-0000-0000-0000-000000000001', 'dd100000-0000-0000-0000-000000000001', 'Ladder', 2);
select public.ladder_join('dd800000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000003');
select public.ladder_add('dd800000-0000-0000-0000-000000000001', array['dd200000-0000-0000-0000-000000000005', 'dd200000-0000-0000-0000-000000000002', 'dd200000-0000-0000-0000-000000000003', 'dd200000-0000-0000-0000-000000000007']::uuid[]);
select pg_temp.refused('nobody of another club', $q$select public.ladder_join('dd800000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000007')$q$, '42501');
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000003');
select public.ladder_join('dd800000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000001');
select public.ladder_join('dd800000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000001');
select pg_temp.refused('nor several at once', $q$select public.ladder_add('dd800000-0000-0000-0000-000000000001', array['dd200000-0000-0000-0000-000000000004']::uuid[])$q$, '42501');
select pg_temp.refused('not somebody else', $q$select public.ladder_join('dd800000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000004')$q$, '42501');
select pg_temp.expect('in order of joining, several at once by ranking, nobody of another club', pg_temp.standing(), 'Kind,Bob,Cas,Ann');
select pg_temp.refused('a member does not change the order', $q$select public.ladder_move('dd800000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000001', true)$q$, '42501');
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000001');
select public.ladder_by_ranking('dd800000-0000-0000-0000-000000000001');
select pg_temp.expect('by ranking the strongest is first', pg_temp.standing(), 'Bob,Cas,Ann,Kind');
select public.ladder_move('dd800000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000001', false);
select pg_temp.expect('one place down', pg_temp.standing(), 'Bob,Cas,Kind,Ann');
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000005');
select pg_temp.expect('another club does not see it', public.club_ladders('dd100000-0000-0000-0000-000000000001')::text, '[]');
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000003');
select pg_temp.refused('three places is too far', $q$select public.ladder_challenge('dd800000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000002')$q$, '22023');
select pg_temp.refused('not for somebody else', $q$select public.ladder_challenge('dd800000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000005', 'dd200000-0000-0000-0000-000000000002')$q$, '42501');
select public.ladder_challenge('dd800000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000003');
select pg_temp.refused('one challenge at a time', $q$select public.ladder_challenge('dd800000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000005')$q$, '23505');
select set_config('test.match', (public.club_ladders('dd100000-0000-0000-0000-000000000001') -> 0 -> 'matches' -> 0 ->> 'id'), false);
reset role;
select pg_temp.expect('the parent of the challenged child is told', (select payload ->> 'opponent' from public.notification where kind = 'ladder_challenge' and user_id = 'dd000000-0000-0000-0000-000000000004'), 'Ann Een');
select pg_temp.act_as('dd000000-0000-0000-0000-000000000006');
select pg_temp.refused('no result of a match of others', $q$select public.ladder_result(current_setting('test.match')::uuid, 3, 0)$q$, '42501');
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000003');
select pg_temp.refused('no draw', $q$select public.ladder_result(current_setting('test.match')::uuid, 2, 2)$q$, '23514');
select public.ladder_result(current_setting('test.match')::uuid, 3, 1);
select pg_temp.expect('who wins takes the place', pg_temp.standing(), 'Bob,Cas,Ann,Kind');
select pg_temp.refused('a result is given once', $q$select public.ladder_result(current_setting('test.match')::uuid, 3, 1)$q$, '23505');
select public.ladder_challenge('dd800000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000002');
select set_config('test.match', (select m ->> 'id' from jsonb_array_elements(public.club_ladders('dd100000-0000-0000-0000-000000000001') -> 0 -> 'matches') m where m ->> 'status' = 'open'), false);
reset role;
select pg_temp.act_as('dd000000-0000-0000-0000-000000000006');
select public.ladder_result(current_setting('test.match')::uuid, 0, 3);
select pg_temp.expect('who loses stays', pg_temp.standing(), 'Bob,Cas,Ann,Kind');
select public.ladder_leave('dd800000-0000-0000-0000-000000000001', 'dd200000-0000-0000-0000-000000000002');
select pg_temp.expect('who stops is gone', pg_temp.standing(), 'Cas,Ann,Kind');
reset role;
select pg_temp.expect('mails for what needs an answer, not for news', concat_ws(' ', public.default_email('trial_booked'), public.default_email('camp_guest'), public.default_email('ladder_challenge'), public.default_email('club_news'), public.default_email('ladder_result')), 't t t f f');
