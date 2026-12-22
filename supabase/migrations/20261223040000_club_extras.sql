-- Package 4 of the review of 2026-12-22 (Nico: "los op"): reminders for board actions, "Lid geworden"
-- creates the member and mails a welcome, and part payments for meals, clothing and camps.

-- 1. Board actions: a real person as owner, and a reminder ------------------------------------------
alter table public.board_action
  add column owner_user_id uuid references public.profile (id) on delete set null,
  add column reminded_on date;
create index board_action_owner_idx on public.board_action (owner_user_id);
-- The owner is somebody of that board; the name goes along for the printed minutes.
create function public.board_action_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.owner_user_id is not null and (tg_op = 'INSERT' or new.owner_user_id is distinct from old.owner_user_id) then
    select b.name into new.owner from public.org_board_users(new.org_type, new.org_id) b where b.user_id = new.owner_user_id limit 1;
    if not found then
      raise exception 'not on this board' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.due_date is distinct from old.due_date then
    new.reminded_on := null;
  end if;
  return new;
end;
$$;
create trigger board_action_owner before insert or update on public.board_action
  for each row execute function public.board_action_owner();

-- Three days before the date, and once more when the date has passed.
create function public.queue_action_reminders() returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_today date := public.brussels_today();
  v_n integer;
begin
  with due as (
    update public.board_action a set reminded_on = v_today
    where a.status <> 'done' and a.owner_user_id is not null
      and ((a.due_date between v_today and v_today + 3 and a.reminded_on is null)
        or (a.due_date between v_today - 14 and v_today - 1 and (a.reminded_on is null or a.reminded_on <= a.due_date)))
    returning a.*)
  insert into public.notification (user_id, kind, payload)
  select d.owner_user_id, 'board_action',
         jsonb_build_object('org_type', d.org_type, 'org_id', d.org_id, 'event', d.title, 'date', d.due_date,
                            'club', public.org_name(d.org_type, d.org_id))
  from due d;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('board-action-reminders', '0 7 * * *', 'select public.queue_action_reminders()');
  end if;
end;
$$;
do $$
declare
  v_def text := pg_get_functiondef('public.default_email(text)'::regprocedure);
begin
  if v_def not like '%board_action%' then
    execute replace(v_def, 'p_kind in (', 'p_kind in (''board_action'', ');
  end if;
end;
$$;

-- 2. "Lid geworden": the member and the welcome mail -----------------------------------------------
alter table public.club_signup add column welcome text check (length(welcome) <= 4000);
alter table public.member_application add column player_id uuid references public.player (id) on delete set null;
create index member_application_player_idx on public.member_application (player_id);

-- p_parent_first/last: only when the address of the application is that of a parent.
create function public.accept_application(p_application uuid, p_birth_date date, p_parent_first text, p_parent_last text, p_mail boolean)
returns text
language plpgsql security definer set search_path = public as $$
declare
  a public.member_application;
  v_player uuid;
  v_new boolean := false;
  v_club text;
  v_site text := (select value from public.app_setting where key = 'site_url');
  v_parent boolean := nullif(trim(p_parent_first), '') is not null and nullif(trim(p_parent_last), '') is not null;
begin
  select * into a from public.member_application where id = p_application for update;
  if not found or not public.club_admin(a.club_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if a.player_id is not null then
    return 'exists';
  end if;
  if p_birth_date is not null and (p_birth_date > public.brussels_today() or p_birth_date < date '1900-01-01') then
    raise exception 'bad date' using errcode = '22023';
  end if;
  -- Somebody of this name may be in the club already (added by hand or from TabT): then only link.
  select p.id into v_player from public.player p
  where p.club_id = a.club_id and p.deleted_at is null and lower(p.first_name) = lower(a.first_name) and lower(p.last_name) = lower(a.last_name)
    and (p.birth_date is null or a.birth_year is null or extract(year from p.birth_date) = a.birth_year)
  order by p.active desc limit 1;
  if v_player is null then
    insert into public.player (club_id, first_name, last_name, birth_date, login_email)
    values (a.club_id, a.first_name, a.last_name, p_birth_date, case when not v_parent then a.email end) returning id into v_player;
    v_new := true;
  else
    update public.player set active = true, birth_date = coalesce(birth_date, p_birth_date),
      login_email = coalesce(login_email, case when not v_parent then a.email end)
    where id = v_player;
  end if;
  if v_parent and not exists (select 1 from public.guardian g where g.player_id = v_player and lower(g.email) = lower(a.email)) then
    insert into public.guardian (player_id, first_name, last_name, email, created_by, is_primary)
    values (v_player, trim(p_parent_first), trim(p_parent_last), a.email, auth.uid(),
            not exists (select 1 from public.guardian g where g.player_id = v_player));
  end if;
  update public.member_application set status = 'accepted', player_id = v_player, updated_at = now() where id = a.id;
  if p_mail then
    select name into v_club from public.club where id = a.club_id;
    insert into public.guest_mail (club_id, to_email, subject, body)
    values (a.club_id, a.email, 'Welkom bij ' || v_club,
      'Dag ' || case when v_parent then trim(p_parent_first) else a.first_name end || E',\n\n'
      || coalesce((select nullif(trim(s.welcome), '') from public.club_signup s where s.club_id = a.club_id),
                  a.first_name || ' ' || a.last_name || ' is nu lid van ' || v_club || '. Welkom!')
      || case when v_site is not null then E'\n\nIn de Tafeltennis App zie je de trainingen, wedstrijden en berichten van de club. '
              || 'Maak een account met dit e-mailadres (' || a.email || E'):\n' || v_site || '/login' else '' end
      || E'\n\nSportieve groeten,\n' || v_club);
  end if;
  return case when v_new then 'created' else 'linked' end;
end;
$$;

-- 3. Part payments ---------------------------------------------------------------------------------
-- What is paid = what came in through the journal (bank import) + what the organiser ticked by hand.
-- "paid_at" is only filled in once everything is paid.
alter table public.event_order      add column paid_cents integer not null default 0, add column paid_hand_cents integer not null default 0 check (paid_hand_cents >= 0);
alter table public.apparel_order    add column paid_cents integer not null default 0, add column paid_hand_cents integer not null default 0 check (paid_hand_cents >= 0);
alter table public.camp_participant add column paid_cents integer not null default 0, add column paid_hand_cents integer not null default 0 check (paid_hand_cents >= 0);
alter table public.fin_entry
  add column apparel_order_id uuid references public.apparel_order (id) on delete set null,
  add column camp_id uuid,
  add column camp_player_id uuid,
  add constraint fin_entry_camp_fk foreign key (camp_id, camp_player_id) references public.camp_participant (camp_id, player_id) on delete set null;
create index fin_entry_apparel_idx on public.fin_entry (apparel_order_id);
create index fin_entry_camp_idx on public.fin_entry (camp_id, camp_player_id);

-- Bookings the bank import made for clothing and camps are recognised by the payment reference.
update public.fin_entry e set apparel_order_id = o.id
from public.bank_line b, public.apparel_order o join public.apparel_project pr on pr.id = o.project_id
where b.fin_entry_id = e.id and e.org_type = 'club' and pr.club_id = e.org_id and e.kind = 'income' and e.member_fee_id is null and e.event_order_id is null
  and public.structured_digits(b.message) = regexp_replace(o.reference, '\D', '', 'g');
update public.fin_entry e set camp_id = cp.camp_id, camp_player_id = cp.player_id
from public.bank_line b, public.camp_participant cp join public.camp c on c.id = cp.camp_id
where b.fin_entry_id = e.id and c.org_kind = e.org_type and c.org_id = e.org_id and e.kind = 'income' and e.member_fee_id is null and e.event_order_id is null
  and public.structured_digits(b.message) = regexp_replace(cp.reference, '\D', '', 'g');

-- An entry pays something of its own organisation (same rule as for fees and meal orders).
create function public.fin_entry_check_work() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.apparel_order_id is not null and (new.org_type <> 'club' or new.kind <> 'income' or not exists (
       select 1 from public.apparel_order o join public.apparel_project p on p.id = o.project_id
       where o.id = new.apparel_order_id and p.club_id = new.org_id)) then
    raise exception 'order of another club' using errcode = '42501';
  end if;
  if new.camp_id is not null and (new.kind <> 'income' or not exists (
       select 1 from public.camp c where c.id = new.camp_id and c.org_kind = new.org_type and c.org_id = new.org_id)) then
    raise exception 'camp of another organiser' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger fin_entry_check_work before insert or update on public.fin_entry
  for each row execute function public.fin_entry_check_work();

-- Keeps paid_cents and paid_at right, whatever changes: the total, a tick, a part paid by hand or a booking.
create function public.work_paid_sync() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_total integer;
  v_booked integer;
  v_last date;
begin
  if tg_table_name = 'camp_participant' then
    select price_cents into v_total from public.camp where id = new.camp_id;
    select coalesce(sum(amount_cents), 0), max(entry_date) into v_booked, v_last from public.fin_entry where camp_id = new.camp_id and camp_player_id = new.player_id;
  elsif tg_table_name = 'apparel_order' then
    v_total := new.total_cents;
    select coalesce(sum(amount_cents), 0), max(entry_date) into v_booked, v_last from public.fin_entry where apparel_order_id = new.id;
  else
    v_total := new.total_cents;
    select coalesce(sum(amount_cents), 0), max(entry_date) into v_booked, v_last from public.fin_entry where event_order_id = new.id;
  end if;
  v_total := coalesce(v_total, 0);
  -- The tick "paid" or "not paid": by hand is what the journal does not have.
  if new.paid_at is distinct from old.paid_at and new.paid_hand_cents = old.paid_hand_cents then
    new.paid_hand_cents := case when new.paid_at is null then 0 else greatest(v_total - v_booked, 0) end;
  end if;
  -- Money that comes in for something ticked by hand replaces the tick.
  new.paid_hand_cents := least(new.paid_hand_cents, greatest(v_total - v_booked, 0));
  new.paid_cents := v_booked + new.paid_hand_cents;
  if v_total > 0 and new.paid_cents < v_total then
    new.paid_at := null;
  elsif new.paid_cents > 0 then
    new.paid_at := coalesce(new.paid_at, v_last, public.brussels_today());
  end if;
  return new;
end;
$$;
-- What was paid stays paid, also when less came in than asked: nothing changes for old orders.
update public.event_order o set paid_hand_cents = greatest(o.total_cents - x.booked, 0), paid_cents = greatest(o.total_cents, x.booked)
from (select q.id, coalesce((select sum(e.amount_cents) from public.fin_entry e where e.event_order_id = q.id), 0)::int booked from public.event_order q) x
where x.id = o.id and o.paid_at is not null;
update public.apparel_order o set paid_hand_cents = greatest(o.total_cents - x.booked, 0), paid_cents = greatest(o.total_cents, x.booked)
from (select q.id, coalesce((select sum(e.amount_cents) from public.fin_entry e where e.apparel_order_id = q.id), 0)::int booked from public.apparel_order q) x
where x.id = o.id and o.paid_at is not null;
update public.camp_participant p set paid_hand_cents = greatest(c.price_cents - x.booked, 0), paid_cents = greatest(c.price_cents, x.booked)
from public.camp c, (select q.camp_id, q.player_id, coalesce((select sum(e.amount_cents) from public.fin_entry e where e.camp_id = q.camp_id and e.camp_player_id = q.player_id), 0)::int booked
                     from public.camp_participant q) x
where c.id = p.camp_id and x.camp_id = p.camp_id and x.player_id = p.player_id and p.paid_at is not null;
create trigger work_paid_sync before update on public.event_order for each row execute function public.work_paid_sync();
create trigger work_paid_sync before update on public.apparel_order for each row execute function public.work_paid_sync();
create trigger work_paid_sync before update on public.camp_participant for each row execute function public.work_paid_sync();

-- A booking or a new camp price: look again at what is paid.
create function public.fin_entry_work_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op <> 'INSERT' then
    update public.event_order set id = id where id = old.event_order_id;
    update public.apparel_order set id = id where id = old.apparel_order_id;
    update public.camp_participant set camp_id = camp_id where camp_id = old.camp_id and player_id = old.camp_player_id;
  end if;
  if tg_op <> 'DELETE' then
    update public.event_order set id = id where id = new.event_order_id;
    update public.apparel_order set id = id where id = new.apparel_order_id;
    update public.camp_participant set camp_id = camp_id where camp_id = new.camp_id and player_id = new.camp_player_id;
  end if;
  return null;
end;
$$;
create trigger fin_entry_work_changed after insert or update or delete on public.fin_entry
  for each row execute function public.fin_entry_work_changed();
create function public.camp_price_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.camp_participant set camp_id = camp_id where camp_id = new.id;
  return null;
end;
$$;
create trigger camp_price_changed after update of price_cents on public.camp
  for each row when (new.price_cents is distinct from old.price_cents) execute function public.camp_price_changed();

-- The money of a removed booking is still on the bank: that line is "to book" again.
create or replace function public.fin_entry_reopen_line() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.member_fee_id is not null or old.event_order_id is not null or old.apparel_order_id is not null or old.camp_id is not null then
    update public.bank_line set status = 'open', member_fee_id = null, event_order_id = null where fin_entry_id = old.id;
  end if;
  return old;
end;
$$;

-- Import: a line pays an order or camp as long as the journal does not have the whole amount yet.
create or replace function public.import_bank_lines(p_type text, p_org uuid, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  l record;
  v_id uuid;
  v_new integer := 0;
  v_matched integer := 0;
  v_digits text;
  v_order record;
  v_entry uuid;
begin
  if not public.org_can_money(p_type, p_org) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_array_length(p_lines) > 2000 then
    raise exception 'too many' using errcode = '54000';
  end if;
  for l in select (x ->> 'date')::date d, (x ->> 'amount_cents')::int a, left(x ->> 'counterparty', 200) c, left(x ->> 'message', 500) m
           from jsonb_array_elements(p_lines) x loop
    continue when l.d is null or l.a is null or l.a = 0;
    v_id := null;
    insert into public.bank_line (org_type, org_id, booked_on, amount_cents, counterparty, message, hash)
    values (p_type, p_org, l.d, l.a, nullif(trim(l.c), ''), nullif(trim(l.m), ''),
            md5(l.d::text || '|' || l.a || '|' || coalesce(l.c, '') || '|' || coalesce(l.m, '')))
    on conflict (org_type, org_id, hash) do nothing
    returning id into v_id;
    continue when v_id is null;
    v_new := v_new + 1;
    v_digits := public.structured_digits(l.m);
    continue when v_digits is null or l.a < 0;
    if p_type = 'club' then
      if public.book_fee_line(v_id) then
        v_matched := v_matched + 1;
        continue;
      end if;
      select o.id, o.name, ve.id ev, ve.title into v_order
      from public.event_order o join public.volunteer_event ve on ve.id = o.event_id
      where ve.club_id = p_org and o.cancelled_at is null and o.paid_cents - o.paid_hand_cents < o.total_cents
        and regexp_replace(o.reference, '\D', '', 'g') = v_digits;
      if found then
        insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents, account, volunteer_event_id, event_order_id)
        values ('club', p_org, l.d, left('Bestelling ' || v_order.name || ' (' || v_order.title || ')', 300), 'income', l.a, 'bank', v_order.ev, v_order.id)
        returning id into v_entry;
        update public.bank_line set status = 'matched', event_order_id = v_order.id, fin_entry_id = v_entry where id = v_id;
        v_matched := v_matched + 1;
        continue;
      end if;
      select o.id, p.first_name || ' ' || p.last_name who, pr.title into v_order
      from public.apparel_order o join public.apparel_project pr on pr.id = o.project_id join public.player p on p.id = o.player_id
      where pr.club_id = p_org and o.paid_cents - o.paid_hand_cents < o.total_cents and regexp_replace(o.reference, '\D', '', 'g') = v_digits;
      if found then
        insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents, account, apparel_order_id)
        values ('club', p_org, l.d, left('Kledij ' || v_order.who || ' (' || v_order.title || ')', 300), 'income', l.a, 'bank', v_order.id)
        returning id into v_entry;
        update public.bank_line set status = 'matched', fin_entry_id = v_entry where id = v_id;
        v_matched := v_matched + 1;
        continue;
      end if;
    end if;
    -- Camp fee of a camp of this club or wing.
    select cp.camp_id, cp.player_id, p.first_name || ' ' || p.last_name who, c.title into v_order
    from public.camp_participant cp join public.camp c on c.id = cp.camp_id join public.player p on p.id = cp.player_id
    where c.org_kind = p_type and c.org_id = p_org and cp.paid_cents - cp.paid_hand_cents < c.price_cents
      and regexp_replace(cp.reference, '\D', '', 'g') = v_digits;
    if found then
      insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents, account, camp_id, camp_player_id)
      values (p_type, p_org, l.d, left('Stage ' || v_order.who || ' (' || v_order.title || ')', 300), 'income', l.a, 'bank', v_order.camp_id, v_order.player_id)
      returning id into v_entry;
      update public.bank_line set status = 'matched', fin_entry_id = v_entry where id = v_id;
      v_matched := v_matched + 1;
    end if;
  end loop;
  return jsonb_build_object('new', v_new, 'matched', v_matched);
end;
$$;

-- Settlement of an event: a part payment counts for what came in, the rest is still open.
create or replace function public.counted_order(p_order uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.event_order where id = p_order and cancelled_at is null)
$$;
create or replace function public.event_settlement(p_event uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  e public.volunteer_event;
begin
  select * into e from public.volunteer_event where id = p_event;
  if not found or not (public.org_is_board('club', e.club_id) or public.can_manage_volunteer_event(p_event)) then
    return null;
  end if;
  return jsonb_build_object(
    'orders_paid', coalesce((select sum(paid_cents) from public.event_order where event_id = p_event and cancelled_at is null), 0),
    'orders_open', coalesce((select sum(greatest(total_cents - paid_cents, 0)) from public.event_order where event_id = p_event and cancelled_at is null and paid_at is null), 0),
    'orders', (select count(*) from public.event_order where event_id = p_event and cancelled_at is null),
    'income', coalesce((select sum(amount_cents) from public.fin_entry where volunteer_event_id = p_event and kind = 'income' and not public.counted_order(event_order_id)), 0),
    'expense', coalesce((select sum(amount_cents) from public.fin_entry where volunteer_event_id = p_event and kind = 'expense'), 0),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('date', entry_date, 'description', description, 'kind', kind, 'amount', amount_cents)
                                          order by entry_date) from public.fin_entry where volunteer_event_id = p_event and not public.counted_order(event_order_id)), '[]'));
end;
$$;

-- The amount paid so far on the screens.
do $$
declare
  v_def text := pg_get_functiondef('public.event_orders(uuid)'::regprocedure);
begin
  execute replace(v_def, '''paid'', o.paid_at is not null,', '''paid'', o.paid_at is not null, ''paid_cents'', o.paid_cents,');
  v_def := pg_get_functiondef('public.place_apparel_order(uuid,uuid,jsonb)'::regprocedure);
  -- An order that is partly paid may change, but not disappear.
  execute replace(v_def, '    delete from public.apparel_order where id = v_id;',
    '    if exists (select 1 from public.apparel_order where id = v_id and paid_cents > 0) then
      raise exception ''paid'' using errcode = ''23505'';
    end if;
    delete from public.apparel_order where id = v_id;');
end;
$$;
drop function public.my_camps();
create function public.my_camps()
returns table (camp_id uuid, title text, details text, starts_on date, ends_on date, location text, price_cents integer,
               deadline date, organiser text, player_id uuid, player text, status text, reference text, paid_at date,
               iban text, account_name text, paid_cents integer)
language sql stable security definer set search_path = public as $$
  with mine as (
    select p.id, p.first_name || ' ' || p.last_name name, p.club_id from public.player p
    where p.active and p.deleted_at is null and public.speaks_for_player(p.id)
  )
  select c.id, c.title, c.details, c.starts_on, c.ends_on, c.location, c.price_cents, c.deadline,
         case c.org_kind when 'club' then (select name from public.club where id = c.org_id)
                         when 'province' then (select name from public.province where id = c.org_id)
                         else (select name from public.wing where id = c.org_id) end,
         m.id, m.name, coalesce(cp.status, 'open'), cp.reference, cp.paid_at,
         coalesce(c.iban, fi.iban), coalesce(c.account_name, fi.account_name), coalesce(cp.paid_cents, 0)
  from public.camp c
  left join public.club_finance fi on c.org_kind = 'club' and fi.club_id = c.org_id
  join mine m on exists (select 1 from public.camp_participant x where x.camp_id = c.id and x.player_id = m.id)
              or (c.org_kind = 'club' and c.open_to_club and c.org_id = m.club_id)
  left join public.camp_participant cp on cp.camp_id = c.id and cp.player_id = m.id
  where c.ends_on >= (now() at time zone 'Europe/Brussels')::date - 30
  order by c.starts_on, m.name
$$;
drop function public.camp_participants(uuid);
create function public.camp_participants(p_camp uuid)
returns table (player_id uuid, name text, club text, ranking text, status text, note text, reference text, paid_at date, updated_at timestamptz, paid_cents integer)
language sql stable security definer set search_path = public as $$
  select cp.player_id, p.first_name || ' ' || p.last_name, cl.name, p.ranking, cp.status, cp.note, cp.reference, cp.paid_at, cp.updated_at, cp.paid_cents
  from public.camp_participant cp join public.player p on p.id = cp.player_id left join public.club cl on cl.id = p.club_id
  where cp.camp_id = p_camp and public.camp_manager(p_camp)
  order by array_position(array['registered', 'waitlist', 'invited', 'declined', 'cancelled'], cp.status),
           case when cp.status = 'waitlist' then cp.updated_at end, p.last_name, p.first_name
$$;

revoke execute on function public.board_action_owner(), public.queue_action_reminders(), public.accept_application(uuid, date, text, text, boolean),
  public.fin_entry_check_work(), public.work_paid_sync(), public.fin_entry_work_changed(), public.camp_price_changed(),
  public.counted_order(uuid), public.my_camps(), public.camp_participants(uuid) from public, anon, authenticated;
grant execute on function public.accept_application(uuid, date, text, text, boolean), public.my_camps(), public.camp_participants(uuid) to authenticated;
notify pgrst, 'reload schema';
