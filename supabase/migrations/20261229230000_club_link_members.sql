-- The link with the club's Nextcloud, part 6: members, their parents and guardians, and the fees (Nico, 29 Dec 2026).
--
-- A club can manage them only in its Nextcloud ("lead" on the part "player"). The app then shows them; attendance,
-- sign-ups, consents and applications go on here, and the nightly import from the federation too.
-- Address, phone and the like stay in the Nextcloud and never come here.
-- "player" is linked only for clubs with a key: this table holds the players of all clubs.

insert into public.link_part (part, sort, about, fields) values
  ('player', 230, '{"label": "Leden", "lead": true, "forget": true}', '[
    {"name": "last_name", "type": "text", "label": "Naam", "required": true, "max": 100},
    {"name": "first_name", "type": "text", "label": "Voornaam", "required": true, "max": 100},
    {"name": "birth_date", "type": "date", "label": "Geboortedatum"},
    {"name": "member_number", "type": "text", "label": "Federatienummer", "max": 20},
    {"name": "ranking", "type": "text", "label": "Klassement", "max": 5},
    {"name": "member_status", "type": "choice", "label": "Statuut, gekozen door de club", "options": [["competition", "Competitiespeler"], ["leisure", "Vrijetijdsspeler"], ["reserve", "Recreant-reserve"], ["recreational", "Recreant"]]},
    {"name": "membership", "type": "choice", "label": "Statuut", "readonly": true, "options": [["competition", "Competitiespeler"], ["leisure", "Vrijetijdsspeler"], ["reserve", "Recreant-reserve"], ["recreational", "Recreant"]]},
    {"name": "login_email", "type": "text", "label": "E-mailadres om in te loggen in de app", "max": 200, "format": "email"},
    {"name": "active", "type": "bool", "label": "Actief lid", "default": true}]'),
  ('fee_plan', 232, '{"label": "Soorten lidgeld", "parent": "player"}', '[
    {"name": "season", "type": "text", "label": "Seizoen", "required": true, "max": 20},
    {"name": "name", "type": "text", "label": "Naam", "required": true, "max": 120},
    {"name": "amount_cents", "type": "money", "label": "Bedrag", "required": true, "min": 0, "max": 10000000},
    {"name": "due_date", "type": "date", "label": "Te betalen tegen"}]'),
  ('guardian', 234, '{"label": "Ouders en voogden", "parent": "player", "forget": true}', '[
    {"name": "player", "type": "ref", "label": "Lid", "part": "player", "required": true, "once": true},
    {"name": "last_name", "type": "text", "label": "Naam", "required": true, "max": 100},
    {"name": "first_name", "type": "text", "label": "Voornaam", "required": true, "max": 100},
    {"name": "relationship", "type": "choice", "label": "Wie", "required": true, "default": "other", "options": [["mother", "Moeder"], ["father", "Vader"], ["guardian", "Voogd"], ["other", "Andere"]]},
    {"name": "email", "type": "text", "label": "E-mailadres", "required": true, "max": 200, "format": "email"},
    {"name": "is_primary", "type": "bool", "label": "Eerste contact", "default": false}]'),
  ('member_fee', 236, '{"label": "Lidgelden", "parent": "player", "forget": true, "keep": "paid_on", "touches": "fin_entry"}', '[
    {"name": "player", "type": "ref", "label": "Lid", "part": "player", "required": true, "once": true},
    {"name": "plan", "type": "ref", "label": "Soort lidgeld", "part": "fee_plan", "required": true, "once": true, "holds": true},
    {"name": "amount_cents", "type": "money", "label": "Bedrag", "required": true, "min": 0, "max": 10000000},
    {"name": "state", "type": "choice", "label": "Status", "required": true, "default": "open", "options": [["open", "Te betalen"], ["paid", "Betaald"], ["booked", "Betaald, stond al in het dagboek"]]},
    {"name": "paid_on", "type": "date", "label": "Betaald op"},
    {"name": "paid_cents", "type": "money", "label": "Al betaald", "readonly": true},
    {"name": "reference", "type": "text", "label": "Mededeling", "readonly": true},
    {"name": "note", "type": "text", "label": "Opmerking", "max": 300}]');

-- --- What changed --------------------------------------------------------------------------------------------
-- A player who goes to another club: gone for the old one. (link_state only knows the club of today.)
create table public.link_left (
  club_id uuid not null,
  part text not null,
  record_id uuid not null,
  seq bigint not null,
  xid xid8 not null,
  changed_at timestamptz not null,
  primary key (club_id, part, record_id)
);
alter table public.link_left enable row level security;
revoke all on public.link_left from anon, authenticated;

do $$
declare
  v_def text := pg_get_functiondef('public.link_v1_pull(text,text,text,integer)'::regprocedure);
  v_from text := 'from public.link_state s';
begin
  if position(v_from in v_def) = 0 then raise exception 'pull has changed'; end if;
  execute replace(v_def, v_from, 'from (select x.club_id, x.part, x.record_id, x.seq, x.xid, x.changed_at, x.deleted from public.link_state x where x.club_id = v_club and x.part = p_part
          union all select l.club_id, l.part, l.record_id, l.seq, l.xid, l.changed_at, true from public.link_left l where l.club_id = v_club and l.part = p_part) s');
end $$;

create function public.link_leave(p_part text, p_id uuid, p_club uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.link_state where part = p_part and record_id = p_id and club_id = p_club;
  insert into public.link_left (club_id, part, record_id, seq, xid, changed_at)
  values (p_club, p_part, p_id, nextval('public.link_seq'), pg_current_xact_id(), clock_timestamp())
  on conflict (club_id, part, record_id) do update set seq = excluded.seq, xid = excluded.xid, changed_at = excluded.changed_at;
$$;
create function public.club_linked(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.club_link where club_id = p_club and revoked_at is null)
$$;
-- The parents and the fees of a player, as they are for this club now.
create function public.link_touch_family(p_player uuid, p_club uuid, p_gone boolean) returns void
language sql security definer set search_path = public as $$
  select public.link_touch('guardian', id, p_club, p_gone) from public.guardian where player_id = p_player;
  select public.link_touch('member_fee', id, p_club, p_gone) from public.member_fee where player_id = p_player and club_id = p_club;
$$;
create function public.link_player_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_was uuid;
  v_moved boolean;
begin
  select club_id into v_was from public.link_state where part = 'player' and record_id = coalesce(new.id, old.id);
  if tg_op = 'DELETE' then
    if v_was is not null then perform public.link_touch('player', old.id, v_was, true); end if;
    return null;
  end if;
  v_moved := v_was is distinct from new.club_id;
  if v_was is not null and v_moved then
    perform public.link_leave('player', new.id, v_was);
    perform public.link_leave('guardian', id, v_was) from public.guardian where player_id = new.id;
    perform public.link_touch('member_fee', id, v_was, true) from public.member_fee where player_id = new.id and club_id = v_was;
  end if;
  if not public.club_linked(new.club_id) then return null; end if;
  if v_moved then
    delete from public.link_left l where l.club_id = new.club_id and (l.part = 'player' and l.record_id = new.id
      or l.part = 'guardian' and l.record_id in (select id from public.guardian where player_id = new.id));
  end if;
  if v_moved or (old.last_name, old.first_name, old.birth_date, old.member_number, old.ranking, old.member_status, old.tabt_status, old.login_email, old.active, old.deleted_at)
     is distinct from (new.last_name, new.first_name, new.birth_date, new.member_number, new.ranking, new.member_status, new.tabt_status, new.login_email, new.active, new.deleted_at) then
    perform public.link_touch('player', new.id, new.club_id, new.deleted_at is not null);
  end if;
  if v_moved or (old.deleted_at is null) <> (new.deleted_at is null) then
    perform public.link_touch_family(new.id, new.club_id, new.deleted_at is not null);
  end if;
  return null;
end;
$$;
create trigger player_link after insert or update or delete on public.player for each row execute function public.link_player_changed();

create function public.link_family_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_club uuid;
  p record;
begin
  if tg_op = 'DELETE' then
    select club_id into v_club from public.link_state where part = tg_table_name and record_id = old.id;
    if found then perform public.link_touch(tg_table_name, old.id, v_club, true); end if;
    return null;
  end if;
  if tg_op = 'UPDATE' and to_jsonb(new) - '{user_id,updated_at,created_by,reminded_at}'::text[] = to_jsonb(old) - '{user_id,updated_at,created_by,reminded_at}'::text[] then return null; end if;
  select club_id, deleted_at into p from public.player where id = new.player_id;
  v_club := case tg_table_name when 'member_fee' then (to_jsonb(new) ->> 'club_id')::uuid else p.club_id end;
  if public.club_linked(v_club) then perform public.link_touch(tg_table_name, new.id, v_club, p.deleted_at is not null or p.club_id <> v_club); end if;
  return null;
end;
$$;
create trigger guardian_link after insert or update or delete on public.guardian for each row execute function public.link_family_changed();
create trigger member_fee_link after insert or update or delete on public.member_fee for each row execute function public.link_family_changed();
create trigger fee_plan_link after insert or update or delete on public.fee_plan for each row execute function public.link_row_changed('fee_plan', '');

-- A club that gets its key: from now on its members are followed. Without a key nothing was noted.
create function public.link_members_start(p_club uuid) returns void
language sql security definer set search_path = public as $$
  select public.link_touch('player', id, p_club, deleted_at is not null) from public.player where club_id = p_club;
  select public.link_touch('fee_plan', id, p_club, false) from public.fee_plan where club_id = p_club;
  select public.link_touch('guardian', g.id, p_club, p.deleted_at is not null) from public.guardian g join public.player p on p.id = g.player_id where p.club_id = p_club;
  select public.link_touch('member_fee', m.id, p_club, p.deleted_at is not null or p.club_id <> p_club) from public.member_fee m join public.player p on p.id = m.player_id where m.club_id = p_club;
$$;
create or replace function public.link_club_setting() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.fin_setting (org_type, org_id) values ('club', new.club_id) on conflict do nothing;
  if not exists (select 1 from public.club_link where club_id = new.club_id and revoked_at is null and id <> new.id) then
    -- What was deleted or left while there was no key.
    perform public.link_touch(s.part, s.record_id, new.club_id, true) from public.link_state s
    where s.club_id = new.club_id and s.part in ('player', 'guardian', 'member_fee', 'fee_plan') and not s.deleted;
    perform public.link_members_start(new.club_id);
  end if;
  return null;
end;
$$;
select public.link_members_start(club_id) from (select distinct club_id from public.club_link where revoked_at is null) c;

-- --- This app changes nothing in members that are led by Nextcloud ---------------------------------------------
create function public.player_led(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select public.link_led('player', 'club', club_id) from public.player where id = p_player), false)
$$;
create policy player_led_insert on public.player as restrictive for insert to authenticated with check (not public.link_led('player', 'club', club_id));
create policy player_led_update on public.player as restrictive for update to authenticated
  using (not public.link_led('player', 'club', club_id)) with check (not public.link_led('player', 'club', club_id));
create policy guardian_led_insert on public.guardian as restrictive for insert to authenticated with check (not public.player_led(player_id));
create policy guardian_led_update on public.guardian as restrictive for update to authenticated using (not public.player_led(player_id)) with check (not public.player_led(player_id));
create policy guardian_led_delete on public.guardian as restrictive for delete to authenticated using (not public.player_led(player_id));
create policy fee_plan_led_insert on public.fee_plan as restrictive for insert to authenticated with check (not public.link_led('player', 'club', club_id));
create policy fee_plan_led_update on public.fee_plan as restrictive for update to authenticated
  using (not public.link_led('player', 'club', club_id)) with check (not public.link_led('player', 'club', club_id));
create policy fee_plan_led_delete on public.fee_plan as restrictive for delete to authenticated using (not public.link_led('player', 'club', club_id));
create policy member_fee_led_update on public.member_fee as restrictive for update to authenticated
  using (not public.link_led('player', 'club', club_id)) with check (not public.link_led('player', 'club', club_id));
create policy member_fee_led_delete on public.member_fee as restrictive for delete to authenticated using (not public.link_led('player', 'club', club_id));

do $$
declare
  v_def text;
  v_name text;
  v_old text;
  v_new text;
begin
  for v_name, v_old, v_new in values
    ('add_member_fees(uuid,uuid[])', 'not public.can_manage_club_money(f.club_id)', 'not public.can_manage_club_money(f.club_id) or public.link_led(''player'', ''club'', f.club_id)'),
    ('set_member_statuses(uuid,jsonb)', 'not public.club_admin(p_club)', 'not public.club_admin(p_club) or public.link_led(''player'', ''club'', p_club)'),
    -- Left-handed is for the trainers; the birth date belongs to the member list.
    ('set_player_details(uuid,date,boolean)', 'coalesce(public.player_access(p_player), '''') <> ''staff''',
     'coalesce(public.player_access(p_player), '''') <> ''staff'' or public.player_led(p_player) and exists (select 1 from public.player where id = p_player and birth_date is distinct from p_birth_date)')
  loop
    v_def := pg_get_functiondef(('public.' || v_name)::regprocedure);
    if position(v_old in v_def) = 0 then raise exception 'check not found in %', v_name; end if;
    execute replace(v_def, v_old, v_new);
  end loop;
end $$;

-- As set_fee_paid was, without the question who may and with the day it was paid.
create function public.set_fee_paid_do(p_fee uuid, p_paid boolean, p_day date) returns void
language plpgsql security definer set search_path = public as $$
declare
  m record;
  l record;
begin
  select f.*, p.first_name || ' ' || p.last_name who into m
  from public.member_fee f join public.player p on p.id = f.player_id where f.id = p_fee for update of f;
  if not p_paid then
    delete from public.fin_entry where member_fee_id = p_fee;
    update public.member_fee set paid_cents = 0, paid_at = null where id = p_fee;
    return;
  end if;
  if m.paid_at is not null then
    return;
  end if;
  -- Money of this fee that waits in the bank statements goes first.
  for l in select id from public.bank_line where org_type = 'club' and org_id = m.club_id and status = 'open' and amount_cents > 0
             and public.structured_digits(message) = regexp_replace(m.reference, '\D', '', 'g') loop
    perform public.book_fee_line(l.id);
  end loop;
  select amount_cents, paid_cents into m.amount_cents, m.paid_cents from public.member_fee where id = p_fee;
  if m.amount_cents > m.paid_cents then
    insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents, category_id, account, member_fee_id)
    values ('club', m.club_id, coalesce(p_day, public.brussels_today()), left('Lidgeld ' || m.who || ' ' || m.reference, 300), 'income',
            m.amount_cents - m.paid_cents,
            (select id from public.fin_category where org_type = 'club' and org_id = m.club_id and kind = 'income'
               and name ilike 'lidgeld%' order by sort limit 1), 'bank', p_fee);
  elsif m.amount_cents = 0 then
    update public.member_fee set paid_at = coalesce(p_day, public.brussels_today()) where id = p_fee;
  end if;
end;
$$;
create or replace function public.set_fee_paid(p_fee uuid, p_paid boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_club uuid := (select club_id from public.member_fee where id = p_fee);
begin
  if v_club is null or not coalesce(public.can_manage_club_money(v_club), false) or public.link_led('player', 'club', v_club) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform public.set_fee_paid_do(p_fee, p_paid, null);
end;
$$;

-- --- Part: player --------------------------------------------------------------------------------------------
create function public.link_v1_player_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('last_name', p.last_name, 'first_name', p.first_name, 'birth_date', p.birth_date, 'member_number', p.member_number, 'ranking', p.ranking,
                            'member_status', p.member_status, 'membership', p.membership, 'login_email', p.login_email, 'active', p.active)
  from public.player p where p.id = p_id and p.club_id = p_club and p.deleted_at is null
$$;
create function public.link_v1_player_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  p public.player;
  v_number text := nullif(trim(f ->> 'member_number'), '');
  v_birth date := (f ->> 'birth_date')::date;
begin
  if f ->> 'membership' is not null then raise exception 'het statuut volgt uit de keuze van de club en de federatie' using errcode = '22023'; end if;
  if v_birth > public.brussels_today() or v_birth < date '1900-01-01' then raise exception 'de geboortedatum klopt niet' using errcode = '22023'; end if;
  if f ? 'last_name' and coalesce(trim(f ->> 'last_name'), '') = '' or f ? 'first_name' and coalesce(trim(f ->> 'first_name'), '') = '' then
    raise exception 'vul naam en voornaam in' using errcode = '22023';
  end if;
  if v_number is not null and exists (select 1 from public.player where member_number = v_number and id <> p_id) then
    raise exception '%', case when exists (select 1 from public.player where member_number = v_number and club_id = p_club and deleted_at is null) then 'een ander lid heeft dit federatienummer al'
      else 'dit federatienummer staat in de app nog bij een andere club' end using errcode = '22023';
  end if;
  select * into p from public.player where id = p_id;
  if found then
    if p.club_id <> p_club or p.deleted_at is not null then raise exception 'dit lid is weg in de app' using errcode = '22023'; end if;
    if f ? 'birth_date' and p.birth_date is distinct from v_birth then
      perform public.write_audit('UPDATE_BIRTH_DATE', p_id, jsonb_build_object('set', v_birth is not null, 'nextcloud', true));
    end if;
    update public.player x set
      last_name = case when f ? 'last_name' then trim(f ->> 'last_name') else x.last_name end,
      first_name = case when f ? 'first_name' then trim(f ->> 'first_name') else x.first_name end,
      birth_date = case when f ? 'birth_date' then v_birth else x.birth_date end,
      member_number = case when f ? 'member_number' then v_number else x.member_number end,
      ranking = case when f ? 'ranking' then nullif(upper(trim(f ->> 'ranking')), '') else x.ranking end,
      member_status = case when f ? 'member_status' then f ->> 'member_status' else x.member_status end,
      active = case when f ? 'active' then coalesce((f ->> 'active')::boolean, false) else x.active end
    where x.id = p_id;
    -- Apart: this column looks for the account that goes with it.
    if f ? 'login_email' then update public.player set login_email = nullif(lower(trim(f ->> 'login_email')), '') where id = p_id; end if;
    return;
  end if;
  insert into public.player (id, club_id, last_name, first_name, birth_date, member_number, ranking, member_status, login_email, active)
  values (p_id, p_club, trim(f ->> 'last_name'), trim(f ->> 'first_name'), v_birth, v_number, nullif(upper(trim(f ->> 'ranking')), ''), f ->> 'member_status',
          nullif(lower(trim(f ->> 'login_email')), ''), coalesce((f ->> 'active')::boolean, true));
end;
$$;
create function public.link_v1_player_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.player where id = p_id for update $$;
-- As when the club confirms a request in the app: hidden at once, really gone after 30 days, and until then it can be cancelled there.
create function public.link_v1_player_delete(p_id uuid, p_club uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_request uuid;
begin
  if not exists (select 1 from public.player where id = p_id and club_id = p_club and deleted_at is null) then return; end if;
  update public.erasure_request set confirmed_at = now(), purge_after = now() + interval '30 days'
  where player_id = p_id and cancelled_at is null and done_at is null returning id into v_request;
  if v_request is null then
    insert into public.erasure_request (player_id, player_label, club_id, confirmed_at, purge_after)
    select id, first_name || ' ' || last_name, club_id, now(), now() + interval '30 days' from public.player where id = p_id returning id into v_request;
  end if;
  update public.player set deleted_at = now(), active = false where id = p_id;
  perform public.write_audit('ERASURE_CONFIRMED', p_id, jsonb_build_object('request_id', v_request, 'nextcloud', true));
end;
$$;

-- --- Part: guardian ------------------------------------------------------------------------------------------
create function public.link_v1_guardian_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('player', g.player_id, 'last_name', g.last_name, 'first_name', g.first_name, 'relationship', g.relationship, 'email', g.email, 'is_primary', g.is_primary)
  from public.guardian g join public.player p on p.id = g.player_id where g.id = p_id and p.club_id = p_club and p.deleted_at is null
$$;
create function public.link_v1_guardian_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare g public.guardian;
begin
  if f ->> 'relationship' not in ('mother', 'father', 'guardian', 'other') then raise exception 'kies wie dit is' using errcode = '22023'; end if;
  select * into g from public.guardian where id = p_id;
  if not found then
    perform public.link_check_parent('player', (f ->> 'player')::uuid, p_club);
    insert into public.guardian (id, player_id, last_name, first_name, relationship, email, is_primary)
    values (p_id, (f ->> 'player')::uuid, f ->> 'last_name', f ->> 'first_name', coalesce(f ->> 'relationship', 'other')::public.guardian_relationship, lower(f ->> 'email'),
            coalesce((f ->> 'is_primary')::boolean, false));
    return;
  end if;
  perform public.link_check_parent('player', g.player_id, p_club);
  if f ? 'player' and (f ->> 'player')::uuid is distinct from g.player_id then raise exception 'een ouder of voogd blijft bij hetzelfde lid' using errcode = '22023'; end if;
  update public.guardian x set
    last_name = case when f ? 'last_name' then f ->> 'last_name' else x.last_name end,
    first_name = case when f ? 'first_name' then f ->> 'first_name' else x.first_name end,
    relationship = case when f ? 'relationship' then (f ->> 'relationship')::public.guardian_relationship else x.relationship end,
    is_primary = case when f ? 'is_primary' then coalesce((f ->> 'is_primary')::boolean, false) else x.is_primary end
  where x.id = p_id;
  if f ? 'email' and lower(f ->> 'email') is distinct from lower(g.email) then
    -- Another address may be another person: the account of the old one no longer sees this player.
    delete from public.parent_child where parent_id = g.user_id and player_id = g.player_id
      and not exists (select 1 from public.guardian o where o.player_id = g.player_id and o.user_id = g.user_id and o.id <> g.id);
    update public.guardian set user_id = null where id = p_id;
    update public.guardian set email = lower(f ->> 'email') where id = p_id;
  end if;
end;
$$;
create function public.link_v1_guardian_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.guardian where id = p_id for update $$;
create function public.link_v1_guardian_delete(p_id uuid, p_club uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.guardian g using public.player p where g.id = p_id and p.id = g.player_id and p.club_id = p_club;
end;
$$;

-- --- Part: fee_plan ------------------------------------------------------------------------------------------
create function public.link_v1_fee_plan_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('season', season, 'name', name, 'amount_cents', amount_cents, 'due_date', due_date) from public.fee_plan where id = p_id and club_id = p_club
$$;
create function public.link_v1_fee_plan_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.fee_plan x set
    season = case when f ? 'season' then f ->> 'season' else x.season end,
    name = case when f ? 'name' then f ->> 'name' else x.name end,
    amount_cents = case when f ? 'amount_cents' then (f ->> 'amount_cents')::integer else x.amount_cents end,
    due_date = case when f ? 'due_date' then (f ->> 'due_date')::date else x.due_date end
  where x.id = p_id and x.club_id = p_club;
  if found then return; end if;
  insert into public.fee_plan (id, club_id, season, name, amount_cents, due_date)
  values (p_id, p_club, f ->> 'season', f ->> 'name', (f ->> 'amount_cents')::integer, (f ->> 'due_date')::date);
end;
$$;
create function public.link_v1_fee_plan_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.fee_plan where id = p_id for update $$;
create function public.link_v1_fee_plan_delete(p_id uuid, p_club uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.link_check_children('member_fee', 'plan_id', p_id);
  delete from public.fee_plan where id = p_id and club_id = p_club;
end;
$$;

-- --- Part: member_fee ----------------------------------------------------------------------------------------
-- "booked": paid, but its booking is in the journal without a link to this fee (an earlier bookkeeping).
create function public.link_v1_member_fee_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('player', m.player_id, 'plan', m.plan_id, 'amount_cents', m.amount_cents, 'paid_on', m.paid_at, 'paid_cents', m.paid_cents, 'reference', m.reference, 'note', m.note,
    'state', case when m.paid_at is null then 'open' when exists (select 1 from public.fin_entry e where e.member_fee_id = m.id) then 'paid' else 'booked' end)
  from public.member_fee m join public.player p on p.id = m.player_id
  where m.id = p_id and m.club_id = p_club and p.club_id = p_club and p.deleted_at is null
$$;
create function public.link_v1_member_fee_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  m public.member_fee;
  v_now text;
  v_new text;
  v_day date := (f ->> 'paid_on')::date;
begin
  if f ->> 'paid_cents' is not null or f ->> 'reference' is not null then raise exception 'dat vult de app zelf in' using errcode = '22023'; end if;
  if v_day > public.brussels_today() then raise exception 'de betaaldatum ligt in de toekomst' using errcode = '22023'; end if;
  select * into m from public.member_fee where id = p_id;
  if not found then
    perform public.link_check_parent('player', (f ->> 'player')::uuid, p_club);
    perform public.link_check_parent('fee_plan', (f ->> 'plan')::uuid, p_club);
    if exists (select 1 from public.member_fee where plan_id = (f ->> 'plan')::uuid and player_id = (f ->> 'player')::uuid) then
      raise exception 'dit lid heeft dit lidgeld al' using errcode = '22023';
    end if;
    insert into public.member_fee (id, club_id, plan_id, player_id, amount_cents, note)
    values (p_id, p_club, (f ->> 'plan')::uuid, (f ->> 'player')::uuid, (f ->> 'amount_cents')::integer, nullif(trim(f ->> 'note'), ''));
  else
    if m.club_id <> p_club then raise exception 'dit lidgeld is van een andere club' using errcode = '22023'; end if;
    if f ? 'player' and (f ->> 'player')::uuid is distinct from m.player_id or f ? 'plan' and (f ->> 'plan')::uuid is distinct from m.plan_id then
      raise exception 'een lidgeld blijft bij hetzelfde lid' using errcode = '22023';
    end if;
    update public.member_fee x set
      amount_cents = case when f ? 'amount_cents' then (f ->> 'amount_cents')::integer else x.amount_cents end,
      note = case when f ? 'note' then nullif(trim(f ->> 'note'), '') else x.note end
    where x.id = p_id;
    if f ? 'amount_cents' then
      if exists (select 1 from public.fin_entry where member_fee_id = p_id) then perform public.fee_from_entries(p_id);
      elsif m.paid_at is not null then update public.member_fee set paid_cents = amount_cents where id = p_id; end if;
    end if;
  end if;
  v_now := public.link_v1_member_fee_out(p_id, p_club) ->> 'state';
  v_new := coalesce(f ->> 'state', v_now);
  if v_new <> v_now then
    if v_new not in ('open', 'paid', 'booked') then raise exception 'kies een status' using errcode = '22023'; end if;
    if v_now <> 'open' and v_new <> 'open' then raise exception 'zet dit lidgeld eerst terug op te betalen' using errcode = '22023'; end if;
    if v_new = 'booked' then
      if exists (select 1 from public.fin_entry where member_fee_id = p_id) then raise exception 'van dit lidgeld staat al een deel in het dagboek' using errcode = '22023'; end if;
      update public.member_fee set paid_at = coalesce(v_day, public.brussels_today()), paid_cents = amount_cents where id = p_id;
    else
      perform public.set_fee_paid_do(p_id, v_new = 'paid', v_day);
    end if;
  elsif v_day is not null and v_day is distinct from (select paid_at from public.member_fee where id = p_id) then
    if v_now <> 'booked' then raise exception 'de betaaldatum volgt de boeking' using errcode = '22023'; end if;
    update public.member_fee set paid_at = v_day where id = p_id;
  end if;
end;
$$;
create function public.link_v1_member_fee_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.member_fee where id = p_id for update $$;
create function public.link_v1_member_fee_delete(p_id uuid, p_club uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.member_fee where id = p_id and club_id = p_club and paid_cents > 0) then raise exception 'dit lidgeld is al (deels) betaald' using errcode = '22023'; end if;
  delete from public.member_fee where id = p_id and club_id = p_club;
end;
$$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
             and (p.proname ~ '^link_v1_(player|guardian|fee_plan|member_fee)_(out|in|lock|delete)$' or p.proname in ('link_leave', 'club_linked', 'link_touch_family', 'link_player_changed',
                  'link_family_changed', 'link_members_start', 'player_led', 'set_fee_paid_do')) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
grant execute on function public.player_led(uuid) to authenticated; -- the rules of the tables ask it

notify pgrst, 'reload schema';
