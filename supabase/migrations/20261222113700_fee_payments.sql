-- Three mistakes in the club money (Nico, 2026-12-22):
-- 1. a meal order paid through the bank import counted twice in the settlement of the event;
-- 2. a fee ticked as paid by hand could be booked again from the bank statement, and unticking
--    it left the booking in the journal;
-- 3. a fee counted as fully paid whatever the amount that came in.
-- A journal entry now knows which fee or order it pays; what is paid of a fee is the sum of its entries.

alter table public.fin_entry
  add column member_fee_id uuid references public.member_fee (id) on delete set null,
  add column event_order_id uuid references public.event_order (id) on delete set null;
create index fin_entry_fee_idx on public.fin_entry (member_fee_id);
create index fin_entry_order_idx on public.fin_entry (event_order_id);
alter table public.member_fee add column paid_cents integer not null default 0 check (paid_cents >= 0);
-- Fees paid before today without a journal entry stay paid.
update public.member_fee set paid_cents = amount_cents where paid_at is not null;

-- --- An entry of a fee keeps the fee up to date ------------------------------------------------
create function public.fee_from_entries(p_fee uuid) returns void
language sql security definer set search_path = public as $$
  update public.member_fee m
  set paid_cents = s.total, paid_at = case when s.total > 0 and s.total >= m.amount_cents then s.last end
  from (select coalesce(sum(amount_cents), 0)::int total, max(entry_date) last
        from public.fin_entry where member_fee_id = p_fee) s
  where m.id = p_fee
$$;
revoke execute on function public.fee_from_entries(uuid) from public, anon, authenticated;

-- An entry can only pay a fee or an order of its own club.
create function public.fin_entry_check_link() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.member_fee_id is not null and (new.org_type <> 'club' or new.kind <> 'income' or not exists (
       select 1 from public.member_fee where id = new.member_fee_id and club_id = new.org_id)) then
    raise exception 'fee of another club' using errcode = '42501';
  end if;
  if new.event_order_id is not null and (new.org_type <> 'club' or new.kind <> 'income' or not exists (
       select 1 from public.event_order o join public.volunteer_event e on e.id = o.event_id
       where o.id = new.event_order_id and e.club_id = new.org_id)) then
    raise exception 'order of another club' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger fin_entry_check_link before insert or update on public.fin_entry
  for each row execute function public.fin_entry_check_link();

create function public.fin_entry_fee_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op <> 'INSERT' and old.member_fee_id is not null then
    perform public.fee_from_entries(old.member_fee_id);
  end if;
  if tg_op <> 'DELETE' and new.member_fee_id is not null then
    perform public.fee_from_entries(new.member_fee_id);
  end if;
  return null;
end;
$$;
create trigger fin_entry_fee_changed after insert or update or delete on public.fin_entry
  for each row execute function public.fin_entry_fee_changed();

-- The money of a removed fee booking is still on the bank: that line is "to book" again.
create function public.fin_entry_reopen_line() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.member_fee_id is not null then
    update public.bank_line set status = 'open', member_fee_id = null where fin_entry_id = old.id;
  end if;
  return old;
end;
$$;
create trigger fin_entry_reopen_line before delete on public.fin_entry
  for each row execute function public.fin_entry_reopen_line();
revoke execute on function public.fin_entry_check_link() from public, anon, authenticated;
revoke execute on function public.fin_entry_fee_changed() from public, anon, authenticated;
revoke execute on function public.fin_entry_reopen_line() from public, anon, authenticated;

-- --- One bank line that pays a fee -------------------------------------------------------------
-- When the treasurer already ticked the fee as paid by hand, the line takes over that booking
-- (with the real date and amount) instead of adding a second one.
create function public.book_fee_line(p_line uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  b public.bank_line;
  v_fee record;
  v_entry uuid;
begin
  select * into b from public.bank_line where id = p_line;
  if b.org_type <> 'club' or b.amount_cents <= 0 then
    return false;
  end if;
  select m.id, p.first_name || ' ' || p.last_name who into v_fee
  from public.member_fee m join public.player p on p.id = m.player_id
  where m.club_id = b.org_id and regexp_replace(m.reference, '\D', '', 'g') = public.structured_digits(b.message);
  if not found then
    return false;
  end if;
  select e.id into v_entry from public.fin_entry e
  where e.member_fee_id = v_fee.id and e.account = 'bank'
    and not exists (select 1 from public.bank_line x where x.fin_entry_id = e.id)
  order by e.amount_cents = b.amount_cents desc, e.created_at limit 1;
  if v_entry is not null then
    update public.fin_entry set entry_date = b.booked_on, amount_cents = b.amount_cents where id = v_entry;
  else
    insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents, category_id, account, member_fee_id)
    values ('club', b.org_id, b.booked_on, left('Lidgeld ' || v_fee.who, 300), 'income', b.amount_cents,
            (select id from public.fin_category where org_type = 'club' and org_id = b.org_id and kind = 'income'
               and name ilike 'lidgeld%' order by sort limit 1), 'bank', v_fee.id)
    returning id into v_entry;
  end if;
  update public.bank_line set status = 'matched', member_fee_id = v_fee.id, fin_entry_id = v_entry where id = b.id;
  return true;
end;
$$;
revoke execute on function public.book_fee_line(uuid) from public, anon, authenticated;

-- Tick a fee as paid (books what is still open) or not paid (takes its bookings out again).
create function public.set_fee_paid(p_fee uuid, p_paid boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  m record;
  l record;
begin
  select f.*, p.first_name || ' ' || p.last_name who into m
  from public.member_fee f join public.player p on p.id = f.player_id where f.id = p_fee for update of f;
  if not found or not public.can_manage_club_money(m.club_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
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
    values ('club', m.club_id, public.brussels_today(), left('Lidgeld ' || m.who || ' ' || m.reference, 300), 'income',
            m.amount_cents - m.paid_cents,
            (select id from public.fin_category where org_type = 'club' and org_id = m.club_id and kind = 'income'
               and name ilike 'lidgeld%' order by sort limit 1), 'bank', p_fee);
  elsif m.amount_cents = 0 then
    update public.member_fee set paid_at = public.brussels_today() where id = p_fee;
  end if;
end;
$$;
revoke execute on function public.set_fee_paid(uuid, boolean) from public, anon;
grant execute on function public.set_fee_paid(uuid, boolean) to authenticated;

-- --- Import: same as before, fees through book_fee_line, orders linked to their entry ------------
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
      where ve.club_id = p_org and o.paid_at is null and o.cancelled_at is null and regexp_replace(o.reference, '\D', '', 'g') = v_digits;
      if found then
        update public.event_order set paid_at = l.d::timestamptz where id = v_order.id;
        insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents, account, volunteer_event_id, event_order_id)
        values ('club', p_org, l.d, left('Bestelling ' || v_order.name || ' (' || v_order.title || ')', 300), 'income', l.a, 'bank', v_order.ev, v_order.id)
        returning id into v_entry;
        update public.bank_line set status = 'matched', event_order_id = v_order.id, fin_entry_id = v_entry where id = v_id;
        v_matched := v_matched + 1;
        continue;
      end if;
      select o.id, p.first_name || ' ' || p.last_name who, pr.title into v_order
      from public.apparel_order o join public.apparel_project pr on pr.id = o.project_id join public.player p on p.id = o.player_id
      where pr.club_id = p_org and o.paid_at is null and regexp_replace(o.reference, '\D', '', 'g') = v_digits;
      if found then
        update public.apparel_order set paid_at = l.d where id = v_order.id;
        insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents, account)
        values ('club', p_org, l.d, left('Kledij ' || v_order.who || ' (' || v_order.title || ')', 300), 'income', l.a, 'bank')
        returning id into v_entry;
        update public.bank_line set status = 'matched', fin_entry_id = v_entry where id = v_id;
        v_matched := v_matched + 1;
        continue;
      end if;
    end if;
    -- Camp fee of a camp of this club or wing.
    select cp.camp_id, cp.player_id, p.first_name || ' ' || p.last_name who, c.title into v_order
    from public.camp_participant cp join public.camp c on c.id = cp.camp_id join public.player p on p.id = cp.player_id
    where c.org_kind = p_type and c.org_id = p_org and cp.paid_at is null and regexp_replace(cp.reference, '\D', '', 'g') = v_digits;
    if found then
      update public.camp_participant set paid_at = l.d, updated_at = now() where camp_id = v_order.camp_id and player_id = v_order.player_id;
      insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents, account)
      values (p_type, p_org, l.d, left('Stage ' || v_order.who || ' (' || v_order.title || ')', 300), 'income', l.a, 'bank')
      returning id into v_entry;
      update public.bank_line set status = 'matched', fin_entry_id = v_entry where id = v_id;
      v_matched := v_matched + 1;
    end if;
  end loop;
  return jsonb_build_object('new', v_new, 'matched', v_matched);
end;
$$;

-- --- Settlement: an order counts once, for what really came in --------------------------------
-- (Money of an order that was cancelled afterwards stays visible as other income.)
create function public.counted_order(p_order uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.event_order where id = p_order and cancelled_at is null and paid_at is not null)
$$;
revoke execute on function public.counted_order(uuid) from public, anon, authenticated;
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
    'orders_paid', coalesce((select sum(coalesce((select sum(f.amount_cents) from public.fin_entry f where f.event_order_id = o.id), o.total_cents))
                             from public.event_order o where o.event_id = p_event and o.cancelled_at is null and o.paid_at is not null), 0),
    'orders_open', coalesce((select sum(total_cents) from public.event_order where event_id = p_event and cancelled_at is null and paid_at is null), 0),
    'orders', (select count(*) from public.event_order where event_id = p_event and cancelled_at is null),
    'income', coalesce((select sum(amount_cents) from public.fin_entry where volunteer_event_id = p_event and kind = 'income' and not public.counted_order(event_order_id)), 0),
    'expense', coalesce((select sum(amount_cents) from public.fin_entry where volunteer_event_id = p_event and kind = 'expense'), 0),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('date', entry_date, 'description', description, 'kind', kind, 'amount', amount_cents)
                                          order by entry_date) from public.fin_entry where volunteer_event_id = p_event and not public.counted_order(event_order_id)), '[]'));
end;
$$;

-- Members see what they already paid of a fee.
drop function public.my_fees();
create function public.my_fees()
returns table (id uuid, club text, player text, plan text, season text, amount_cents integer, reference text,
               due_date date, paid_at date, iban text, account_name text, paid_cents integer)
language sql stable security definer set search_path = public as $$
  select m.id, c.name, p.first_name || ' ' || p.last_name, f.name, f.season, m.amount_cents, m.reference,
         f.due_date, m.paid_at, fi.iban, coalesce(fi.account_name, c.name), m.paid_cents
  from public.member_fee m
  join public.fee_plan f on f.id = m.plan_id
  join public.player p on p.id = m.player_id
  join public.club c on c.id = m.club_id
  left join public.club_finance fi on fi.club_id = m.club_id
  where public.is_my_player(m.player_id)
  order by m.paid_at is not null, f.due_date nulls last, p.first_name
$$;
revoke execute on function public.my_fees() from public, anon;
grant execute on function public.my_fees() to authenticated;

-- --- What is already in the database ----------------------------------------------------------
-- Nothing is removed: existing bookings are only linked to the fee or order they paid.
update public.fin_entry e set event_order_id = b.event_order_id
from public.bank_line b where b.fin_entry_id = e.id and b.event_order_id is not null;
update public.fin_entry e set member_fee_id = b.member_fee_id
from public.bank_line b where b.fin_entry_id = e.id and b.member_fee_id is not null;
update public.fin_entry e set member_fee_id = x.fee
from (select distinct on (m.id) m.id fee, f.id entry
      from public.member_fee m
      join public.fin_entry f on f.org_type = 'club' and f.org_id = m.club_id and f.kind = 'income' and f.member_fee_id is null
        and f.description like 'Lidgeld %' and right(f.description, length(m.reference)) = m.reference
      where m.paid_at is not null and not exists (select 1 from public.fin_entry l where l.member_fee_id = m.id)
      order by m.id, f.created_at desc) x
where x.entry = e.id;
-- Payments still "to book" for a fee that was ticked by hand for the same amount.
do $$
declare
  l record;
begin
  for l in select b.id, m.id fee, b.amount_cents
           from public.bank_line b join public.member_fee m on m.club_id = b.org_id
             and regexp_replace(m.reference, '\D', '', 'g') = public.structured_digits(b.message)
           where b.org_type = 'club' and b.status = 'open' and b.amount_cents > 0 loop
    if exists (select 1 from public.fin_entry e where e.member_fee_id = l.fee and e.account = 'bank' and e.amount_cents = l.amount_cents
                 and not exists (select 1 from public.bank_line x where x.fin_entry_id = e.id)) then
      perform public.book_fee_line(l.id);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
