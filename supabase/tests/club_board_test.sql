-- Club section phases 2-4: interclub lineups, fees and bookkeeping, board (club and wing).
-- Runs after volunteers_test.sql. Fixtures from access_test.sql: club 1 with manager ...01,
-- trainer ...02, adult player ...99 (player ...99), parent ...06 (child player ...01), treasurer ...09;
-- club 2 with trainer ...03; admin ...0a; TD VTTL ...04.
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

-- ===== Phase 2: interclub =====================================================================
insert into public.event (id, club_id, kind, name, date, is_home, home_team, away_team, start_time)
values ('c0000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'interclub', 'TTC Test A - Ander B',
        current_date + 5, true, 'TTC Test A', 'TTC Ander B', '19:45');
-- A match already played (official TabT games) counts in the week overview.
insert into public.event (id, club_id, kind, name, date, is_home, home_team, away_team, start_time)
values ('c0000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-000000000001', 'interclub', 'TTC Test A - Derde C',
        current_date - 2, true, 'TTC Test A', 'TTC Derde C', '19:45');
insert into public.match (event_id, player_id, opponent_name, won) values
  ('c0000000-0000-0000-0000-000000000009', '20000000-0000-0000-0000-000000000099', 'X', true),
  ('c0000000-0000-0000-0000-000000000009', '20000000-0000-0000-0000-000000000099', 'Y', false);

-- A plain trainer is no interclubleider.
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  insert into public.interclub_team (club_id, name) values ('10000000-0000-0000-0000-000000000001', 'TTC Test A');
  raise exception 'FAILED: trainer made a team';
exception when insufficient_privilege then raise notice 'ok: trainer cannot make a team';
end $$;
do $$ begin
  perform public.set_interclub_lineup('c0000000-0000-0000-0000-000000000001', array['20000000-0000-0000-0000-000000000099']::uuid[], null);
  raise exception 'FAILED: trainer made a lineup';
exception when insufficient_privilege then raise notice 'ok: trainer cannot make a lineup';
end $$;
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select public.assign_club_function('10000000-0000-0000-0000-000000000001', 'trainer@test', 'interclub_manager');
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
insert into public.interclub_team (id, club_id, name, size)
values ('c1000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'TTC Test A', 3);
insert into public.interclub_team_player (team_id, player_id) values
  ('c1000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000099'),
  ('c1000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001');
select public.set_interclub_lineup('c0000000-0000-0000-0000-000000000001',
  array['20000000-0000-0000-0000-000000000099', '20000000-0000-0000-0000-000000000001']::uuid[], 'Samenkomst 19u15');
select pg_temp.expect('kinds of competition', (select string_agg(public.interclub_category(x), ',' order by n) from unnest(array[
  'Afdeling 2B - Prov. Limburg - Heren', 'Afdeling 1 - Prov. Limburg - Veteranen', 'Afdeling 1A - RegionIWB - Dames',
  'Afdeling 1 -12 NOORD - Prov. West-Vl. - Jeugd', 'Division 3A - Prov. Liège - Hommes', 'Division 1 - Prov. Namur - Vétérans', null,
  '9D Beker Limburg - Prov. Limburg - Heren', 'BEKER  V ANTW - Prov. Antwerpen - Heren', 'Lotto Cup Heren R2 - Prov. Vl.-Brabant - Heren',
  '6A Vrijetijd - Prov. Limburg - Heren']) with ordinality u(x, n)),
  'men,veterans,women,youth,men,veterans,men,cup,cup,cup,leisure');
select pg_temp.expect('season matches with complete lineup: 2 of 3 players',
  (select complete::text from public.interclub_season_matches('10000000-0000-0000-0000-000000000001') where event_id = 'c0000000-0000-0000-0000-000000000001'), 'false');
select pg_temp.expect('board shows the match and team',
  (select m ->> 'team_id' from jsonb_array_elements(public.interclub_board('10000000-0000-0000-0000-000000000001', current_date, current_date + 7) -> 'matches') m
   where m ->> 'id' = 'c0000000-0000-0000-0000-000000000001'),
  'c1000000-0000-0000-0000-000000000001');
do $$ begin
  perform public.set_interclub_lineup('c0000000-0000-0000-0000-000000000001',
    array['20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001']::uuid[], null);
  raise exception 'FAILED: same player twice';
exception when unique_violation then raise notice 'ok: same player twice refused';
end $$;
reset role;

-- Not published yet: the parent does not see it.
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('draft lineup hidden', (select count(*)::text from public.interclub_lineup), '0');
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('published to player and parents', public.publish_interclub_lineup('c0000000-0000-0000-0000-000000000001')::text, '3');
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent sees published lineup', (select count(*)::text from public.interclub_lineup), '2');
select pg_temp.expect('parent sees own child', (select count(*)::text from public.my_interclub_lineups()), '1');
do $$ begin
  perform public.answer_interclub_lineup('c0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000099', 'no');
  raise exception 'FAILED: parent answered for another player';
exception when insufficient_privilege then raise notice 'ok: parent cannot answer for another player';
end $$;
select public.answer_interclub_lineup('c0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'yes');
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000099');
select public.answer_interclub_lineup('c0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000099', 'no');
insert into public.player_weekday_rule (player_id, weekday, note) values ('20000000-0000-0000-0000-000000000099', 5, 'werk');
reset role;
select pg_temp.expect('interclubleider warned', (select count(*)::text from public.notification
  where kind = 'lineup_declined' and user_id = '00000000-0000-0000-0000-000000000002'), '1');

-- New lineup: the child stays (keeps "yes"), the adult player is swapped for another child.
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select public.set_interclub_lineup('c0000000-0000-0000-0000-000000000001',
  array['20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003']::uuid[], null);
select pg_temp.expect('answers kept on change',
  (select string_agg(position || ':' || status, ',' order by position) from public.interclub_lineup), '1:yes,2:pending');
-- An empty place (null) keeps the places after it.
select public.set_interclub_lineup('c0000000-0000-0000-0000-000000000001',
  array[null, '20000000-0000-0000-0000-000000000001']::uuid[], null);
select pg_temp.expect('empty first place',
  (select string_agg(position || ':' || status, ',' order by position) from public.interclub_lineup), '2:yes');
select pg_temp.expect('interclubleider sees weekday rule',
  (select (p -> 'weekdays')::text from jsonb_array_elements(public.interclub_board('10000000-0000-0000-0000-000000000001', current_date, current_date + 7) -> 'players') p
   where p ->> 'id' = '20000000-0000-0000-0000-000000000099'), '[5]');
select pg_temp.expect('played this season per team (one match, two games)',
  (select (p -> 'played')::text from jsonb_array_elements(public.interclub_board('10000000-0000-0000-0000-000000000001', current_date, current_date + 7) -> 'players') p
   where p ->> 'id' = '20000000-0000-0000-0000-000000000099'), '{"TTC Test A": 1}');
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
select pg_temp.expect('other club: no weekday rules', (select count(*)::text from public.player_weekday_rule), '0');
select pg_temp.expect('other club: no board', (public.interclub_board('10000000-0000-0000-0000-000000000001', current_date, current_date + 7) is null)::text, 'true');
reset role;

-- ===== Phase 3: fees and bookkeeping ==========================================================
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select public.assign_club_function('10000000-0000-0000-0000-000000000001', 'nieuw@test.be', 'treasurer');
reset role;

-- The interclubleider is not on the board: no books.
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents)
  values ('club', '10000000-0000-0000-0000-000000000001', current_date, 'x', 'income', 100);
  raise exception 'FAILED: non-treasurer booked';
exception when insufficient_privilege then raise notice 'ok: only the treasurer books';
end $$;
select pg_temp.expect('no overview for non-board', (public.fin_overview('club', '10000000-0000-0000-0000-000000000001', 2026) is null)::text, 'true');
-- But anybody of the club hands in an expense note.
insert into public.expense_claim (org_type, org_id, claim_date, description, amount_cents, iban)
values ('club', '10000000-0000-0000-0000-000000000001', current_date, 'Ballen', 4500, 'BE00');
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000009');
select pg_temp.expect('default categories', (public.fin_default_categories('club', '10000000-0000-0000-0000-000000000001') > 5)::text, 'true');
insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents, category_id)
select 'club', '10000000-0000-0000-0000-000000000001', make_date(2026, 9, 1), 'Lidgeld', 'income', 12000, id
from public.fin_category where org_id = '10000000-0000-0000-0000-000000000001' and name = 'Lidgelden';
insert into public.fin_budget (category_id, year, amount_cents)
select id, 2026, 500000 from public.fin_category where org_id = '10000000-0000-0000-0000-000000000001' and name = 'Lidgelden';
select pg_temp.expect('budget vs actual',
  (select c ->> 'budget' || '/' || (c ->> 'actual') from jsonb_array_elements(public.fin_overview('club', '10000000-0000-0000-0000-000000000001', 2026) -> 'categories') c
   where c ->> 'name' = 'Lidgelden'), '500000/12000');
select public.decide_expense_claim(id, 'paid', null) from public.expense_claim where description = 'Ballen';
select pg_temp.expect('paid note booked', public.fin_overview('club', '10000000-0000-0000-0000-000000000001', 2026) -> 'balance' ->> 'bank', '7500');
insert into public.fee_plan (id, club_id, season, name, amount_cents, due_date)
values ('c2000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '2026-2027', 'Jeugd', 9000, current_date + 30);
select pg_temp.expect('fees added', public.add_member_fees('c2000000-0000-0000-0000-000000000001',
  array['20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000099']::uuid[])::text, '2');
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent sees own fee only', (select count(*)::text from public.my_fees()), '1');
select pg_temp.expect('fee has structured message', (select (reference ~ '^\+\+\+\d{3}/\d{4}/\d{5}\+\+\+$')::text from public.my_fees()), 'true');
select pg_temp.expect('parent sees no journal', (select count(*)::text from public.fin_entry), '0');
reset role;
select pg_temp.expect('note payer notified', (select count(*)::text from public.notification
  where kind = 'expense_claim' and user_id = '00000000-0000-0000-0000-000000000002'), '1');

-- ===== Phase 4: board ==========================================================================
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into public.board_meeting (id, org_type, org_id, title, meeting_date)
values ('c3000000-0000-0000-0000-000000000001', 'club', '10000000-0000-0000-0000-000000000001', 'Bestuur december', current_date + 3);
insert into public.board_agenda_item (meeting_id, sort, title) values ('c3000000-0000-0000-0000-000000000001', 1, 'Spaghettidag evaluatie');
select pg_temp.expect('invited board members', public.invite_board_meeting('c3000000-0000-0000-0000-000000000001')::text, '1');
insert into public.board_document (org_type, org_id, title, url, visibility)
values ('club', '10000000-0000-0000-0000-000000000001', 'Statuten', 'https://cloud.example/statuten', 'members');
reset role;

-- The treasurer sits on the board, ticks actions, but cannot change the meeting.
select pg_temp.act_as('00000000-0000-0000-0000-000000000009');
select pg_temp.expect('treasurer reads meeting', (select count(*)::text from public.board_meeting), '1');
insert into public.board_action (org_type, org_id, title, owner) values ('club', '10000000-0000-0000-0000-000000000001', 'Offerte zaal', 'Jan');
update public.board_meeting set title = 'x';
select pg_temp.expect('treasurer cannot change the meeting', (select title from public.board_meeting), 'Bestuur december');
reset role;

-- A parent is a member: sees member documents, not the meetings.
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('member sees no meetings', (select count(*)::text from public.board_meeting), '0');
select pg_temp.expect('member sees member documents', (select count(*)::text from public.board_document), '1');
reset role;

-- Wing board: the admin gives the TD a secretary function; regulations for everybody.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.assign_org_function('wing', (select id from public.wing where code = 'VTTL'), 'td-vttl@test', 'secretary');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000004');
select pg_temp.expect('TD sees wing in my orgs', (select string_agg(org_type || ':' || admin, ',') from public.my_orgs() where org_type = 'wing'), 'wing:true');
insert into public.board_document (org_type, org_id, title, url, category, visibility)
select 'wing', id, 'Sportreglement', 'https://example.org/reglement.pdf', 'regulation', 'everyone' from public.wing where code = 'VTTL';
insert into public.board_meeting (org_type, org_id, title, meeting_date)
select 'wing', id, 'Raad van bestuur', current_date + 10 from public.wing where code = 'VTTL';
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
select pg_temp.expect('regulations for everybody', (select count(*)::text from public.public_documents()), '1');
select pg_temp.expect('wing meeting hidden', (select count(*)::text from public.board_meeting), '0');
reset role;

-- Uploaded files: only who may read the document opens the file.
select pg_temp.expect('bucket is private', (select public::text from storage.buckets where id = 'regulations'), 'false');
grant usage on schema storage to anon, authenticated;
grant select on storage.objects to anon, authenticated;
insert into storage.objects (bucket_id, name)
select 'regulations', 'wing/' || w.id || '/' || f from public.wing w, unnest(array['board.pdf', 'all.pdf', 'loose.pdf']) f where w.code = 'VTTL';
insert into public.board_document (org_type, org_id, title, storage_path, visibility)
select 'wing', w.id, 'Bestand ' || v, 'wing/' || w.id || '/' || f, v
from public.wing w, (values ('board.pdf', 'board'), ('all.pdf', 'everyone')) x(f, v) where w.code = 'VTTL';
create function pg_temp.files() returns text language sql as $$
  select coalesce(string_agg(split_part(name, '/', 3), ',' order by name), '') from storage.objects where bucket_id = 'regulations'
$$;
select pg_temp.act_as('00000000-0000-0000-0000-000000000004');
select pg_temp.expect('secretary opens all files', pg_temp.files(), 'all.pdf,board.pdf,loose.pdf');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
select pg_temp.expect('others open only the shared file', pg_temp.files(), 'all.pdf');
reset role;
select pg_temp.act_as(null);
select pg_temp.expect('without login no file', pg_temp.files(), '');
reset role;
delete from public.board_document where storage_path is not null;

-- ===== Package 1 "Competitie": drives, digest, wishes =========================================
select pg_temp.act_as('00000000-0000-0000-0000-000000000099');
select public.add_interclub_drive('c0000000-0000-0000-0000-000000000009', '20000000-0000-0000-0000-000000000099', null, 42, null);
select pg_temp.expect('player registers own drive with own name',
  (select driver_name || ':' || km from public.interclub_drive), (select first_name || ' ' || last_name || ':42.0' from public.player where id = '20000000-0000-0000-0000-000000000099'));
do $$ begin
  perform public.add_interclub_drive('c0000000-0000-0000-0000-000000000009', '20000000-0000-0000-0000-000000000001', null, 10, null);
  raise exception 'FAILED: drive for another player';
exception when insufficient_privilege then raise notice 'ok: no drive for another player';
end $$;
do $$ begin
  perform public.decide_interclub_drive((select id from public.interclub_drive limit 1), 'confirm');
  raise exception 'FAILED: player confirmed own drive';
exception when insufficient_privilege then raise notice 'ok: player cannot confirm';
end $$;
select pg_temp.expect('member reads the digest',
  (select m -> 'players' -> 0 ->> 'won' || '/' || (m -> 'players' -> 0 ->> 'played')
   from jsonb_array_elements(public.interclub_digest('10000000-0000-0000-0000-000000000001', current_date - 7, current_date)) m
   where m ->> 'id' = 'c0000000-0000-0000-0000-000000000009'), '1/2');
do $$ begin
  perform public.save_interclub_preference('20000000-0000-0000-0000-000000000099', 'yes', null, 2, false, null);
  raise exception 'FAILED: wishes while closed';
exception when invalid_parameter_value then raise notice 'ok: wishes closed by default';
end $$;
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
select pg_temp.expect('other club: no digest', (public.interclub_digest('10000000-0000-0000-0000-000000000001', current_date - 7, current_date) is null)::text, 'true');
select pg_temp.expect('other club: no drives', (select count(*)::text from public.interclub_drive), '0');
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select public.decide_interclub_drive((select id from public.interclub_drive limit 1), 'confirm');
select pg_temp.expect('interclubleider confirms', (select (confirmed_at is not null)::text from public.interclub_drive), 'true');
insert into public.interclub_setting (club_id, prefs_open, prefs_season) values ('10000000-0000-0000-0000-000000000001', true, '2027-2028');
select pg_temp.expect('digest sent to members', (public.send_interclub_digest('10000000-0000-0000-0000-000000000001', current_date - 7, current_date) > 0)::text, 'true');
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000099');
select public.save_interclub_preference('20000000-0000-0000-0000-000000000099', 'maybe', 'B', 2, true, 'liefst zaterdag');
select pg_temp.expect('wish saved', (select wants || ':' || season from public.interclub_preference), 'maybe:2027-2028');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('interclubleider sees wishes', (select count(*)::text from public.interclub_preference), '1');
reset role;

-- ===== Package 2 "Leden": playtimes, sign-up, tags, mailings ===================================
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into public.club_playtime (id, club_id, name, weekday, start_time, end_time, capacity)
values ('c5000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Vrij spelen',
        extract(isodow from current_date + 1)::smallint, '19:00', '21:00', 1);
insert into public.club_signup (club_id, token, open) values ('10000000-0000-0000-0000-000000000001', 'aaaaaaaaaaaaaaaaaaaaaaaa', true);
insert into public.club_tag (id, club_id, name) values ('c6000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Jeugd');
insert into public.player_tag (tag_id, player_id) values ('c6000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001');
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  insert into public.club_tag (club_id, name) values ('10000000-0000-0000-0000-000000000001', 'x');
  raise exception 'FAILED: trainer made a tag';
exception when insufficient_privilege then raise notice 'ok: trainer cannot make tags';
end $$;
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000099');
select public.playtime_sign_up('c5000000-0000-0000-0000-000000000001', current_date + 1, '20000000-0000-0000-0000-000000000099', true);
select pg_temp.expect('member signed up', (select count(*)::text from public.playtime_attendance where signed_up), '1');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
do $$ begin
  perform public.playtime_sign_up('c5000000-0000-0000-0000-000000000001', current_date + 1, '20000000-0000-0000-0000-000000000001', true);
  raise exception 'FAILED: over capacity';
exception when exclusion_violation then raise notice 'ok: playtime full';
end $$;
reset role;

-- Anyone with the link can apply; the club manager is notified.
select pg_temp.act_as(null);
select public.submit_member_application('aaaaaaaaaaaaaaaaaaaaaaaa', 'Nieuw', 'Lid', 2012, 'Nieuw@Voorbeeld.be', null, 'jeugdtraining');
do $$ begin
  perform public.submit_member_application('bbbbbbbbbbbbbbbbbbbbbbbb', 'X', 'Y', null, 'x@y.be', null, null);
  raise exception 'FAILED: unknown link accepted';
exception when no_data_found then raise notice 'ok: unknown sign-up link refused';
end $$;
reset role;
select pg_temp.expect('manager notified of application',
  (select count(*)::text from public.notification where kind = 'member_application' and user_id = '00000000-0000-0000-0000-000000000001'), '1');
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('trainer cannot read applications', (select count(*)::text from public.member_application), '0');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('manager reads application', (select email from public.member_application), 'nieuw@voorbeeld.be');
insert into public.club_mailing (id, club_id, subject, body, tag_ids, with_parents)
values ('c7000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Jeugdkamp', 'Inschrijven kan nu.',
        array['c6000000-0000-0000-0000-000000000001']::uuid[], true);
select pg_temp.expect('mailing to tag Jeugd with parents', public.send_club_mailing('c7000000-0000-0000-0000-000000000001')::text,
  (select count(distinct u)::text from (select user_id u from public.player where id = '20000000-0000-0000-0000-000000000001' and user_id is not null
                                        union select parent_id from public.parent_child where player_id = '20000000-0000-0000-0000-000000000001') x));
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent reads the mailing', (select subject from public.club_mailing), 'Jeugdkamp');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000099');
select pg_temp.expect('player without tag does not get it', (select count(*)::text from public.club_mailing), '0');
reset role;

-- ===== Package 3 "Geld": bank lines, sponsors, equipment =======================================
select pg_temp.act_as('00000000-0000-0000-0000-000000000009');
select pg_temp.expect('bank import matches the structured message',
  public.import_bank_lines('club', '10000000-0000-0000-0000-000000000001', jsonb_build_array(
    jsonb_build_object('date', current_date, 'amount_cents', 9000, 'counterparty', 'Ouder',
                       'message', (select reference from public.member_fee where paid_at is null order by reference limit 1)),
    jsonb_build_object('date', current_date, 'amount_cents', -4500, 'counterparty', 'Sporthal', 'message', 'huur december')))::text,
  '{"new": 2, "matched": 1}');
select pg_temp.expect('same lines skipped next time',
  (public.import_bank_lines('club', '10000000-0000-0000-0000-000000000001', jsonb_build_array(
    jsonb_build_object('date', current_date, 'amount_cents', -4500, 'counterparty', 'Sporthal', 'message', 'huur december'))) ->> 'new'), '0');
select public.book_bank_line(id, null, null, false) from public.bank_line where status = 'open';
select pg_temp.expect('open line booked as expense', (select kind || ':' || amount_cents from public.fin_entry where description like 'Sporthal%'), 'expense:4500');

-- Fees: ticked by hand and then on the bank statement = one booking; part payments; unticking.
insert into public.fee_plan (id, club_id, season, name, amount_cents)
values ('c2000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '2026-2027', 'Extra', 12000);
select public.add_member_fees('c2000000-0000-0000-0000-000000000002', array['20000000-0000-0000-0000-000000000001']::uuid[]);
create temp table fee2 as select id, reference from public.member_fee where plan_id = 'c2000000-0000-0000-0000-000000000002';
create function pg_temp.fee2_state() returns text language sql as $$
  select m.paid_cents || '/' || (m.paid_at is not null) || '/' || (select count(*) || ':' || coalesce(sum(amount_cents), 0) from public.fin_entry e where e.member_fee_id = m.id)
  from public.member_fee m where m.id = (select id from fee2) $$;
create function pg_temp.pay(amount integer, days integer) returns text language sql as $$
  select public.import_bank_lines('club', '10000000-0000-0000-0000-000000000001', jsonb_build_array(
    jsonb_build_object('date', current_date - days, 'amount_cents', amount, 'counterparty', 'Ouder', 'message', (select reference from fee2)))) ->> 'matched' $$;
select public.set_fee_paid(id, true) from fee2;
select pg_temp.expect('ticked by hand: booked once', pg_temp.fee2_state(), '12000/true/1:12000');
select pg_temp.expect('bank line of a ticked fee is matched', pg_temp.pay(12000, 3), '1');
select pg_temp.expect('and not booked twice', pg_temp.fee2_state(), '12000/true/1:12000');
select public.set_fee_paid(id, false) from fee2;
select pg_temp.expect('unticked: booking gone', pg_temp.fee2_state(), '0/false/0:0');
select pg_temp.expect('the bank line is to book again', (select count(*)::text from public.bank_line where status = 'open'), '1');
select public.set_fee_paid(id, true) from fee2;
select pg_temp.expect('ticked again: uses the waiting bank line',
  pg_temp.fee2_state() || ' ' || (select count(*) from public.bank_line where status = 'open'), '12000/true/1:12000 0');
select public.set_fee_paid(id, false) from fee2;
select public.book_bank_line(id, null, null, true) from public.bank_line where status = 'open';
select pg_temp.pay(5000, 2);
select pg_temp.expect('part payment: not fully paid', pg_temp.fee2_state(), '5000/false/1:5000');
select pg_temp.pay(7000, 1);
select pg_temp.expect('the rest came in: paid', pg_temp.fee2_state(), '12000/true/2:12000');
delete from public.fin_entry where member_fee_id = (select id from fee2) and amount_cents = 7000;
select pg_temp.expect('booking removed in the journal: open again', pg_temp.fee2_state(), '5000/false/1:5000');
do $$ begin
  insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents, member_fee_id)
  select 'club', '10000000-0000-0000-0000-000000000001', current_date, 'x', 'income', 100, gen_random_uuid();
  raise exception 'FAILED: entry on an unknown fee';
exception when insufficient_privilege then raise notice 'ok: entry only on a fee of the own club';
end $$;
select public.book_bank_line(id, null, null, true) from public.bank_line where status = 'open';
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  perform public.set_fee_paid((select id from public.member_fee limit 1), true);
  raise exception 'FAILED: trainer ticked a fee';
exception when insufficient_privilege then raise notice 'ok: only the treasurer ticks fees';
end $$;
reset role;

-- A meal order paid through the bank counts once in the settlement, for what came in.
insert into public.volunteer_event (id, club_id, title, starts_on, ends_on)
values ('cb000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Eetdag', current_date, current_date);
insert into public.event_order (id, event_id, name, total_cents) values
  ('cb000000-0000-0000-0000-000000000011', 'cb000000-0000-0000-0000-000000000001', 'An', 3000),
  ('cb000000-0000-0000-0000-000000000012', 'cb000000-0000-0000-0000-000000000001', 'Bo', 2000);
create temp table order_ref as select reference from public.event_order where id = 'cb000000-0000-0000-0000-000000000011';
grant select on order_ref to authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-000000000009');
select public.import_bank_lines('club', '10000000-0000-0000-0000-000000000001', jsonb_build_array(
  jsonb_build_object('date', current_date, 'amount_cents', 3000, 'counterparty', 'An', 'message', (select reference from order_ref))));
insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents, volunteer_event_id) values
  ('club', '10000000-0000-0000-0000-000000000001', current_date, 'Bar', 'income', 1500, 'cb000000-0000-0000-0000-000000000001'),
  ('club', '10000000-0000-0000-0000-000000000001', current_date, 'Inkoop', 'expense', 1000, 'cb000000-0000-0000-0000-000000000001');
select pg_temp.expect('settlement counts the order once',
  (select concat_ws('/', s ->> 'orders_paid', s ->> 'orders_open', s ->> 'income', s ->> 'expense', jsonb_array_length(s -> 'entries'))
   from public.event_settlement('cb000000-0000-0000-0000-000000000001') s), '3000/2000/1500/1000/2');
insert into public.sponsor (id, org_type, org_id, name) values ('c8000000-0000-0000-0000-000000000001', 'club', '10000000-0000-0000-0000-000000000001', 'Bakkerij');
insert into public.sponsor_deal (sponsor_id, season, amount_cents, status) values ('c8000000-0000-0000-0000-000000000001', '2026-2027', 25000, 'agreed');
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('trainer sees no bank lines', (select count(*)::text from public.bank_line), '0');
select pg_temp.expect('trainer sees no sponsors', (select count(*)::text from public.sponsor), '0');
do $$ begin
  insert into public.material (org_type, org_id, name) values ('club', '10000000-0000-0000-0000-000000000001', 'Tafel');
  raise exception 'FAILED: trainer added material';
exception when insufficient_privilege then raise notice 'ok: trainer cannot keep the equipment list';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select public.assign_club_function('10000000-0000-0000-0000-000000000001', 'trainer@test', 'materials');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
insert into public.material (org_type, org_id, name, quantity) values ('club', '10000000-0000-0000-0000-000000000001', 'Tafel', 8);
select pg_temp.expect('materials function keeps the list', (select quantity::text from public.material), '8');
reset role;


-- ===== Package 4a "Werking": camps, certificates, surveys, clothing ============================
select pg_temp.act_as('00000000-0000-0000-0000-000000000012');
insert into public.camp (id, org_kind, org_id, title, starts_on, ends_on, price_cents, max_participants)
select 'c9000000-0000-0000-0000-000000000001'::uuid, 'province', g.province_id, 'Paasstage', current_date + 100, current_date + 103, 15000, 1
from public.training_group g where g.id = '30000000-0000-0000-0000-000000000011';
select pg_temp.expect('province invites its selection group',
  public.invite_to_camp('c9000000-0000-0000-0000-000000000001', array['30000000-0000-0000-0000-000000000011']::uuid[], null)::text,
  (select count(*)::text from public.group_member where group_id = '30000000-0000-0000-0000-000000000011'));
select pg_temp.expect('province cannot invite a club group',
  public.invite_to_camp('c9000000-0000-0000-0000-000000000001', array['30000000-0000-0000-0000-000000000001']::uuid[], null)::text, '0');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  insert into public.camp (org_kind, org_id, title, starts_on, ends_on) values ('club', '10000000-0000-0000-0000-000000000001', 'X', current_date, current_date);
  raise exception 'FAILED: trainer created a club camp';
exception when insufficient_privilege then raise notice 'ok: trainer cannot organise a club camp';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into public.camp (id, org_kind, org_id, title, starts_on, ends_on, price_cents, max_participants)
values ('c9000000-0000-0000-0000-000000000002', 'club', '10000000-0000-0000-0000-000000000001', 'Zomerkamp', current_date + 200, current_date + 204, 9000, 1);
select pg_temp.expect('club invites single players',
  public.invite_to_camp('c9000000-0000-0000-0000-000000000002', null,
    array['20000000-0000-0000-0000-000000000099', '20000000-0000-0000-0000-000000000001']::uuid[])::text, '2');
reset role;
select pg_temp.expect('invite notifies player and parent',
  (select (count(*) filter (where user_id in ('00000000-0000-0000-0000-000000000099', '00000000-0000-0000-0000-000000000006')))::text
   from public.notification where kind = 'camp_invite' and payload ->> 'camp_id' = 'c9000000-0000-0000-0000-000000000002'), '2');
select pg_temp.act_as('00000000-0000-0000-0000-000000000099');
select pg_temp.expect('player registers', public.answer_camp('c9000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000099', true, null), 'registered');
select pg_temp.expect('player sees own camp', (select string_agg(title, ',') from public.my_camps() where player_id = '20000000-0000-0000-0000-000000000099' and title = 'Zomerkamp'), 'Zomerkamp');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('full camp: waiting list', public.answer_camp('c9000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', true, 'eet geen vis'), 'waitlist');
do $$ begin
  perform public.answer_camp('c9000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000099', false, null);
  raise exception 'FAILED: parent answered for another player';
exception when insufficient_privilege then raise notice 'ok: parent cannot answer for another player';
end $$;
reset role;
create temp table camp_ref as select reference from public.camp_participant
  where camp_id = 'c9000000-0000-0000-0000-000000000002' and player_id = '20000000-0000-0000-0000-000000000099';
grant select on camp_ref to authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-000000000009');
select pg_temp.expect('camp fee matched by the bank import',
  (public.import_bank_lines('club', '10000000-0000-0000-0000-000000000001', jsonb_build_array(
    jsonb_build_object('date', current_date, 'amount_cents', 9000, 'counterparty', 'Speler',
                       'message', (select reference from camp_ref)))) ->> 'matched'), '1');
reset role;
select pg_temp.expect('camp fee marked paid',
  (select (paid_at is not null)::text from public.camp_participant where camp_id = 'c9000000-0000-0000-0000-000000000002' and player_id = '20000000-0000-0000-0000-000000000099'), 'true');

select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into public.trainer_certificate (club_id, user_id, issued_on) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', current_date - 1200);
select pg_temp.expect('staff list shows the last extract',
  (select last_issued::text from public.club_staff('10000000-0000-0000-0000-000000000001') where user_id = '00000000-0000-0000-0000-000000000002'), (current_date - 1200)::text);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000009');
select pg_temp.expect('other trainer sees no extracts', (select count(*)::text from public.trainer_certificate), '0');
select pg_temp.expect('other trainer gets no staff list', (select count(*)::text from public.club_staff('10000000-0000-0000-0000-000000000001')), '0');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect('trainer sees own extract', (select count(*)::text from public.trainer_certificate), '1');
reset role;

select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into public.survey (id, club_id, title, questions, anonymous)
values ('ca000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Motivatie',
        '[{"q": "Hoe tevreden ben je?", "type": "scale"}]', true);
select pg_temp.expect('survey sent to players and parents', (public.send_survey('ca000000-0000-0000-0000-000000000001') > 0)::text, 'true');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000099');
select public.answer_survey('ca000000-0000-0000-0000-000000000001', '[5]');
do $$ begin
  perform public.answer_survey('ca000000-0000-0000-0000-000000000001', '[1]');
  raise exception 'FAILED: answered twice';
exception when insufficient_privilege then raise notice 'ok: one answer per person';
end $$;
select pg_temp.expect('player cannot read answers', (select count(*)::text from public.survey_answer), '0');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('anonymous answer without user', (select coalesce(user_id::text, 'anon') || ':' || answers::text from public.survey_answer), 'anon:[5]');
insert into public.apparel_project (id, club_id, title) values ('cb000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Clubshirts');
insert into public.apparel_item (id, project_id, name, price_cents, sizes)
values ('cb100000-0000-0000-0000-000000000001', 'cb000000-0000-0000-0000-000000000001', 'Shirt', 2500, array['S', 'M']);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select public.place_apparel_order('cb000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
  '[{"item": "cb100000-0000-0000-0000-000000000001", "size": "S", "quantity": 2, "print": "LOTTE"}]');
select pg_temp.expect('order total', (select total_cents::text from public.apparel_order), '5000');
do $$ begin
  perform public.place_apparel_order('cb000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000099',
    '[{"item": "cb100000-0000-0000-0000-000000000001", "size": "M", "quantity": 1}]');
  raise exception 'FAILED: ordered for another player';
exception when insufficient_privilege then raise notice 'ok: parent cannot order for another player';
end $$;
reset role;


-- ===== Package 4b: recurring activities, birthdays, public team page ==========================
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into public.club_activity (club_id, title, starts_on, every_weeks, start_time, skip_dates, public)
values ('10000000-0000-0000-0000-000000000001', 'Clubavond', current_date, 2, '20:00', array[current_date + 14], true);
insert into public.club_activity (club_id, title, starts_on) values ('10000000-0000-0000-0000-000000000001', 'Etentje', current_date + 3);
select pg_temp.expect('every 2 weeks minus a skipped day',
  (select string_agg((day - current_date)::text, ',' order by day) from public.club_activity_dates('10000000-0000-0000-0000-000000000001', current_date, current_date + 42) where title = 'Clubavond'),
  '0,28,42');
select pg_temp.expect('one-off activity once',
  (select count(*)::text from public.club_activity_dates('10000000-0000-0000-0000-000000000001', current_date, current_date + 42) where title = 'Etentje'), '1');
update public.player set birth_date = (current_date + 3) - interval '12 years' where id = '20000000-0000-0000-0000-000000000001';
reset role;
update public.player set birth_date = (current_date + 3) - interval '12 years' where id = '20000000-0000-0000-0000-000000000001';
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('birthday in 3 days, turns 12',
  (select age::text from public.club_birthdays('10000000-0000-0000-0000-000000000001', 7) where player_id = '20000000-0000-0000-0000-000000000001'), '12');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000099');
select pg_temp.expect('player sees no birthdays', (select count(*)::text from public.club_birthdays('10000000-0000-0000-0000-000000000001', 7)), '0');
select pg_temp.expect('member sees the club evening',
  (select count(*)::text from public.club_activity_dates('10000000-0000-0000-0000-000000000001', current_date, current_date + 42) where title = 'Clubavond'), '3');
reset role;
select pg_temp.act_as(null);
select pg_temp.expect('public page off by default', (public.public_club_page('10000000-0000-0000-0000-000000000001'))::text, null);
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into public.club_public (club_id, enabled) values ('10000000-0000-0000-0000-000000000001', true);
reset role;
select pg_temp.act_as(null);
select pg_temp.expect('public page lists the public activity',
  (select string_agg(x ->> 'title', ',') from jsonb_array_elements(public.public_club_page('10000000-0000-0000-0000-000000000001') -> 'activities') x), 'Clubavond,Clubavond');
select pg_temp.expect('public page has no player names', (public.public_club_page('10000000-0000-0000-0000-000000000001')::text like '%first_name%')::text, 'false');
reset role;

-- ===== Club activities and free play in the member's own agenda =================================
insert into public.club_tag (id, club_id, name) values ('cc000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Agendatest');
insert into public.club_activity (club_id, title, starts_on, tag_ids)
values ('10000000-0000-0000-0000-000000000001', 'Enkel met tag', current_date + 4, array['cc000000-0000-0000-0000-000000000001'::uuid]);
insert into public.club_playtime (id, club_id, name, weekday, start_time, end_time)
values ('cd000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Agenda vrij spelen', extract(isodow from current_date + 2)::int, '19:00', '21:00');
insert into public.playtime_attendance (playtime_id, date, player_id) values
  ('cd000000-0000-0000-0000-000000000001', current_date + 2, '20000000-0000-0000-0000-000000000001');
insert into public.calendar_token (user_id, token) values ('00000000-0000-0000-0000-000000000006', repeat('a', 40))
on conflict (user_id) do update set token = excluded.token;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('parent: agenda of the child', (select string_agg(distinct title, ',' order by title)
  from public.player_club_agenda('20000000-0000-0000-0000-000000000001') where title in ('Clubavond', 'Etentje', 'Enkel met tag', 'Agenda vrij spelen')),
  'Agenda vrij spelen,Clubavond,Etentje');
select pg_temp.expect('agenda leaves out the skipped day', (select count(*)::text
  from public.player_club_agenda('20000000-0000-0000-0000-000000000001') where title = 'Clubavond' and day = current_date + 14), '0');
do $$ begin
  perform * from public.player_club_days('20000000-0000-0000-0000-000000000001', current_date, current_date + 7);
  raise exception 'FAILED: internal function is open';
exception when insufficient_privilege then raise notice 'ok: internal function closed';
end $$;
reset role;
insert into public.player_tag (tag_id, player_id) values ('cc000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001');
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect('with the tag the activity shows', (select count(*)::text
  from public.player_club_agenda('20000000-0000-0000-0000-000000000001') where title = 'Enkel met tag'), '1');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000099');
select pg_temp.expect('someone else sees nothing', (select count(*)::text
  from public.player_club_agenda('20000000-0000-0000-0000-000000000001')), '0');
reset role;
select pg_temp.act_as(null);
select pg_temp.expect('iCal feed has activity and free play', (select string_agg(distinct kind, ',' order by kind)
  from public.calendar_feed(repeat('a', 40)) where kind in ('activity', 'playtime')), 'activity,playtime');
select pg_temp.expect('iCal feed: every uid once', (select (count(*) - count(distinct uid))::text from public.calendar_feed(repeat('a', 40))), '0');
reset role;


-- ===== Notifications: waiting list, clothing order, extracts (2026-12-22) =====================
select pg_temp.act_as('00000000-0000-0000-0000-000000000099');
select pg_temp.expect('player gives up the place', public.answer_camp('c9000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000099', false, null), 'declined');
reset role;
select pg_temp.expect('organiser hears of the free place',
  (select string_agg(user_id::text || ':' || (payload ->> 'number'), ',') from public.notification where kind = 'camp_spot'),
  '00000000-0000-0000-0000-000000000001:1');
select pg_temp.act_as('00000000-0000-0000-0000-000000000099');
select pg_temp.expect('free place, but the waiting list goes first', public.answer_camp('c9000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000099', true, null), 'waitlist');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('waiting list in order of joining',
  (select (array_agg(player_id::text))[1] from public.camp_participants('c9000000-0000-0000-0000-000000000002') where status = 'waitlist'),
  '20000000-0000-0000-0000-000000000001');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
update public.camp_participant set status = 'registered'
where camp_id = 'c9000000-0000-0000-0000-000000000002' and player_id = '20000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.expect('parent hears of the place',
  (select count(*)::text from public.notification where kind = 'camp_place' and user_id = '00000000-0000-0000-0000-000000000006'), '1');
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
delete from public.camp where id = 'c9000000-0000-0000-0000-000000000002';
reset role;
select pg_temp.expect('deleting a camp notifies nobody', (select count(*)::text from public.notification where kind = 'camp_spot'), '1');

select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
do $$ begin
  perform public.announce_apparel('cb000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: parent announced a clothing order';
exception when insufficient_privilege then raise notice 'ok: only the club announces a clothing order';
end $$;
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect('clothing order announced', (public.announce_apparel('cb000000-0000-0000-0000-000000000001') > 0)::text, 'true');
do $$ begin
  perform public.announce_apparel('cb000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: announced twice';
exception when unique_violation then raise notice 'ok: announced once';
end $$;
reset role;
select pg_temp.expect('parent hears of the clothing order',
  (select count(*)::text from public.notification where kind = 'apparel_open' and user_id = '00000000-0000-0000-0000-000000000006'), '1');

select pg_temp.expect('expired extract is reported', public.queue_certificate_reminders()::text, '1');
select pg_temp.expect('and only once', public.queue_certificate_reminders()::text, '0');
select pg_temp.expect('trainer is asked for a new extract',
  (select string_agg(user_id::text || ':' || (payload ->> 'status'), ',') from public.notification where kind = 'certificate_renew'),
  '00000000-0000-0000-0000-000000000002:expired');
select pg_temp.expect('club hears of the extract', (select (count(*) > 0)::text from public.notification where kind = 'certificate_expiring'), 'true');
insert into public.trainer_certificate (club_id, user_id, issued_on)
values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', (current_date - interval '3 years' + interval '30 days')::date);
select pg_temp.expect('extract that expires soon', public.queue_certificate_reminders()::text, '1');
insert into public.trainer_certificate (club_id, user_id, issued_on)
values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', current_date - 10);
select pg_temp.expect('new extract: no reminder', public.queue_certificate_reminders()::text, '0');
select pg_temp.expect('mail by default', public.default_email('camp_place')::text || public.default_email('survey')::text || public.default_email('chat_message')::text, 'truetruefalse');

\echo 'Club board tests passed.'
