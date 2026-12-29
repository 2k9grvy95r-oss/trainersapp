-- The link with the club's Nextcloud, part 4: bookkeeping and meal orders.
-- See 20261229130000_club_link.sql, ..._board.sql and ..._events.sql.
--
-- Members and membership fees are not linked (Nico, 29 Dec 2026). A booking of a fee, clothing or a camp is in
-- the journal, or the balance would be wrong, but without the name of who paid.
-- Bank statements, paying an expense note, counting the till and taking orders stay in this app.
-- New in the interface (only added, so v1 stays v1):
--   parts:   "keep" (a record with a true value in this field is not deleted from Nextcloud).
--   fields:  "unless" (the value does not change while this other field is true) and
--            "holds" (the record this one points to is not deleted while this one is there).

insert into public.link_part (part, sort, about, fields) values
  ('event_menu_item', 152, '{"label": "Menu", "parent": "volunteer_event", "nodelete": true}', '[
    {"name": "event", "type": "ref", "label": "Evenement", "part": "volunteer_event", "required": true},
    {"name": "name", "type": "text", "label": "Gerecht", "required": true, "max": 200},
    {"name": "price_cents", "type": "money", "label": "Prijs", "required": true, "min": 0, "max": 10000000},
    {"name": "sort", "type": "int", "label": "Volgorde", "required": true, "min": 0, "max": 100000, "default": 100},
    {"name": "active", "type": "bool", "label": "Te bestellen", "required": true, "default": true}]'),
  ('event_order_shift', 154, '{"label": "Maaltijdshiften", "parent": "volunteer_event", "nodelete": true}', '[
    {"name": "event", "type": "ref", "label": "Evenement", "part": "volunteer_event", "required": true},
    {"name": "label", "type": "text", "label": "Shift", "required": true, "max": 200},
    {"name": "sort", "type": "int", "label": "Volgorde", "required": true, "min": 0, "max": 100000, "default": 100}]'),
  ('fin_category', 160, '{"label": "Boekhouding"}', '[
    {"name": "name", "type": "text", "label": "Categorie", "required": true, "max": 80},
    {"name": "kind", "type": "choice", "label": "Soort", "required": true, "default": "expense", "options": [["income", "Inkomsten"], ["expense", "Uitgaven"]]},
    {"name": "sort", "type": "int", "label": "Volgorde", "required": true, "min": 0, "max": 100000, "default": 50}]'),
  ('fin_budget', 170, '{"label": "Begroting", "parent": "fin_category", "key": ["category", "year"]}', '[
    {"name": "category", "type": "ref", "label": "Categorie", "part": "fin_category", "required": true},
    {"name": "year", "type": "int", "label": "Boekjaar", "required": true, "min": 2000, "max": 2100},
    {"name": "amount_cents", "type": "money", "label": "Begroot", "required": true, "min": 0, "max": 2000000000}]'),
  ('fin_entry', 180, '{"label": "Boekingen", "parent": "fin_category", "keep": "auto"}', '[
    {"name": "description", "type": "text", "label": "Omschrijving", "required": true, "max": 300, "unless": "auto"},
    {"name": "entry_date", "type": "date", "label": "Datum", "required": true, "unless": "auto"},
    {"name": "kind", "type": "choice", "label": "Soort", "required": true, "default": "expense", "options": [["expense", "Uitgave"], ["income", "Inkomst"]], "unless": "auto"},
    {"name": "amount_cents", "type": "money", "label": "Bedrag", "required": true, "min": 1, "max": 100000000, "unless": "auto"},
    {"name": "account", "type": "choice", "label": "Rekening", "required": true, "default": "bank", "options": [["bank", "Bank"], ["cash", "Kas"]], "unless": "auto"},
    {"name": "category", "type": "ref", "label": "Categorie", "part": "fin_category", "holds": true},
    {"name": "event", "type": "ref", "label": "Evenement", "part": "volunteer_event"},
    {"name": "document_url", "type": "text", "label": "Link naar het bewijsstuk", "max": 2000, "format": "url"},
    {"name": "auto", "type": "bool", "label": "Automatisch geboekt", "readonly": true}]'),
  ('fin_setting', 190, '{"label": "Boekjaar en beginsaldo", "parent": "fin_category", "readonly": true}', '[
    {"name": "year_start_month", "type": "int", "label": "Eerste maand van het boekjaar"},
    {"name": "opening_bank_cents", "type": "money", "label": "Beginsaldo bank"},
    {"name": "opening_cash_cents", "type": "money", "label": "Beginsaldo kas"}]'),
  ('expense_claim', 200, '{"label": "Onkostennota''s", "parent": "fin_category", "readonly": true}', '[
    {"name": "description", "type": "text", "label": "Omschrijving"},
    {"name": "name", "type": "text", "label": "Van"},
    {"name": "claim_date", "type": "date", "label": "Datum"},
    {"name": "amount_cents", "type": "money", "label": "Bedrag"},
    {"name": "status", "type": "choice", "label": "Status", "options": [["submitted", "Ingediend"], ["approved", "Goedgekeurd"], ["rejected", "Geweigerd"], ["paid", "Betaald"]]},
    {"name": "document_url", "type": "text", "label": "Bewijsstuk", "format": "url"}]'),
  ('till_count', 210, '{"label": "Kassatellingen", "parent": "fin_category", "readonly": true}', '[
    {"name": "count_date", "type": "date", "label": "Datum"},
    {"name": "opening_cents", "type": "money", "label": "Vooraf in kas"},
    {"name": "counted_cents", "type": "money", "label": "Geteld"},
    {"name": "left_cents", "type": "money", "label": "Blijft in kas"},
    {"name": "note", "type": "text", "label": "Opmerking"}]'),
  ('event_order', 220, '{"label": "Bestellingen", "readonly": true}', '[
    {"name": "name", "type": "text", "label": "Naam"},
    {"name": "event", "type": "ref", "label": "Evenement", "part": "volunteer_event"},
    {"name": "event_title", "type": "text", "label": "Evenement"},
    {"name": "ordered_on", "type": "date", "label": "Besteld op"},
    {"name": "shift", "type": "text", "label": "Shift"},
    {"name": "items", "type": "text", "label": "Bestelling", "long": true},
    {"name": "total_cents", "type": "money", "label": "Totaal"},
    {"name": "paid_cents", "type": "money", "label": "Betaald"},
    {"name": "status", "type": "choice", "label": "Status", "options": [["open", "Te betalen"], ["part", "Deels betaald"], ["paid", "Betaald"], ["cancelled", "Geannuleerd"]]},
    {"name": "note", "type": "text", "label": "Opmerking", "long": true}]');

-- --- Ids and changes ------------------------------------------------------------------------------------
alter table public.fin_budget add column id uuid generated always as (md5(category_id::text || '|' || year::text)::uuid) stored;
create unique index fin_budget_id_idx on public.fin_budget (id);
alter table public.fin_setting add column id uuid generated always as (md5(org_type || '|' || org_id::text)::uuid) stored;
create unique index fin_setting_id_idx on public.fin_setting (id);

create trigger event_menu_item_link after insert or update or delete on public.event_menu_item
  for each row execute function public.link_row_changed('event_menu_item', '', 'volunteer_event', 'event_id');
create trigger event_order_shift_link after insert or update or delete on public.event_order_shift
  for each row execute function public.link_row_changed('event_order_shift', '', 'volunteer_event', 'event_id');
create trigger fin_category_link after insert or update or delete on public.fin_category
  for each row execute function public.link_row_changed('fin_category', '');
create trigger fin_budget_link after insert or update or delete on public.fin_budget
  for each row execute function public.link_row_changed('fin_budget', '', 'fin_category', 'category_id');
create trigger fin_entry_link after insert or update or delete on public.fin_entry
  for each row execute function public.link_row_changed('fin_entry', 'created_by');
create trigger fin_setting_link after insert or update or delete on public.fin_setting
  for each row execute function public.link_row_changed('fin_setting', '');
create trigger expense_claim_link after insert or update or delete on public.expense_claim
  for each row execute function public.link_row_changed('expense_claim', 'iban,decided_by,decided_at,entry_id');
create trigger till_count_link after insert or update or delete on public.till_count
  for each row execute function public.link_row_changed('till_count', 'counts,created_by,entry_id');
create trigger event_order_link after insert or update or delete on public.event_order
  for each row execute function public.link_row_changed('event_order', 'email,phone,user_id,reference,paid_hand_cents', 'volunteer_event', 'event_id');

-- What an order shows of other tables: its lines, and the names of the dishes, the shift and the event.
create function public.link_order_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_orders uuid[];
begin
  if tg_table_name = 'event_order_line' then v_orders := array[(v_row ->> 'order_id')::uuid];
  elsif tg_table_name = 'event_menu_item' then select array_agg(l.order_id) into v_orders from public.event_order_line l where l.item_id = (v_row ->> 'id')::uuid;
  elsif tg_table_name = 'event_order_shift' then select array_agg(o.id) into v_orders from public.event_order o where o.shift_id = (v_row ->> 'id')::uuid;
  else select array_agg(o.id) into v_orders from public.event_order o where o.event_id = (v_row ->> 'id')::uuid; end if;
  perform public.link_touch('event_order', o.id, l.club_id, false)
  from public.event_order o join public.link_state l on l.part = 'event_order' and l.record_id = o.id where o.id = any (v_orders);
  return null;
end;
$$;
create trigger event_order_line_link after insert or update or delete on public.event_order_line
  for each row execute function public.link_order_changed();
create trigger event_menu_item_link_order after update on public.event_menu_item
  for each row when (old.name is distinct from new.name or old.sort is distinct from new.sort) execute function public.link_order_changed();
create trigger event_order_shift_link_order after update on public.event_order_shift
  for each row when (old.label is distinct from new.label) execute function public.link_order_changed();
create trigger volunteer_event_link_order after update on public.volunteer_event
  for each row when (old.title is distinct from new.title) execute function public.link_order_changed();

-- A booking this app made itself (a payment, a bank statement, an expense note, a till count) belongs to
-- something else: its date, amount and text stay as they are.
create function public.link_entry_auto(e public.fin_entry) returns boolean
language sql stable security definer set search_path = public as $$
  select e.member_fee_id is not null or e.event_order_id is not null or e.apparel_order_id is not null or e.camp_id is not null or e.camp_guest_id is not null
      or exists (select 1 from public.bank_line where fin_entry_id = e.id)
      or exists (select 1 from public.expense_claim where entry_id = e.id)
      or exists (select 1 from public.till_count where entry_id = e.id)
$$;
create index if not exists expense_claim_entry_idx on public.expense_claim (entry_id);
create function public.link_entry_source_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_old uuid := case when tg_op <> 'INSERT' then (to_jsonb(old) ->> tg_argv[0])::uuid end;
  v_new uuid := case when tg_op <> 'DELETE' then (to_jsonb(new) ->> tg_argv[0])::uuid end;
begin
  if v_old is distinct from v_new then
    perform public.link_touch('fin_entry', e.id, e.org_id, false) from public.fin_entry e where e.id in (v_old, v_new) and e.org_type = 'club';
  end if;
  return null;
end;
$$;
create trigger bank_line_link_entry after insert or update or delete on public.bank_line
  for each row execute function public.link_entry_source_changed('fin_entry_id');
create trigger expense_claim_link_entry after insert or update or delete on public.expense_claim
  for each row execute function public.link_entry_source_changed('entry_id');
create trigger till_count_link_entry after insert or update or delete on public.till_count
  for each row execute function public.link_entry_source_changed('entry_id');

-- As before; a new name now also changes on the expense notes.
create or replace function public.link_name_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'volunteer_guest' then
    perform public.link_touch('volunteer_signup', s.id, l.club_id, false)
    from public.volunteer_signup s join public.link_state l on l.part = 'volunteer_signup' and l.record_id = s.id where s.guest_id = new.id;
  else
    perform public.link_touch('volunteer_signup', s.id, l.club_id, false)
    from public.volunteer_signup s join public.link_state l on l.part = 'volunteer_signup' and l.record_id = s.id where s.user_id = new.id;
    perform public.link_touch('volunteer_event', e.id, e.club_id, false) from public.volunteer_event e where e.manager_id = new.id;
    perform public.link_touch('expense_claim', c.id, c.org_id, false) from public.expense_claim c where c.user_id = new.id and c.org_type = 'club';
  end if;
  return null;
end;
$$;
create index if not exists expense_claim_user_idx on public.expense_claim (user_id);

select public.link_touch('event_menu_item', x.id, e.club_id, false) from public.event_menu_item x join public.volunteer_event e on e.id = x.event_id;
select public.link_touch('event_order_shift', x.id, e.club_id, false) from public.event_order_shift x join public.volunteer_event e on e.id = x.event_id;
select public.link_touch('fin_category', id, org_id, false) from public.fin_category where org_type = 'club';
select public.link_touch('fin_budget', b.id, c.org_id, false) from public.fin_budget b join public.fin_category c on c.id = b.category_id where c.org_type = 'club';
select public.link_touch('fin_entry', id, org_id, false) from public.fin_entry where org_type = 'club';
select public.link_touch('fin_setting', id, org_id, false) from public.fin_setting where org_type = 'club';
select public.link_touch('expense_claim', id, org_id, false) from public.expense_claim where org_type = 'club';
select public.link_touch('till_count', id, org_id, false) from public.till_count where org_type = 'club';
select public.link_touch('event_order', o.id, e.club_id, false) from public.event_order o join public.volunteer_event e on e.id = o.event_id;

-- --- Part: event_menu_item -----------------------------------------------------------------------------------
create function public.link_v1_event_menu_item_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('event', i.event_id, 'name', i.name, 'price_cents', i.price_cents, 'sort', i.sort, 'active', i.active)
  from public.event_menu_item i join public.volunteer_event e on e.id = i.event_id where i.id = p_id and e.club_id = p_club
$$;
create function public.link_v1_event_menu_item_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if (f ->> 'price_cents')::integer < 0 then raise exception 'price' using errcode = '22023'; end if;
  update public.event_menu_item i set
    name = case when f ? 'name' then f ->> 'name' else i.name end,
    price_cents = case when f ? 'price_cents' then (f ->> 'price_cents')::integer else i.price_cents end,
    sort = case when f ? 'sort' then coalesce((f ->> 'sort')::integer, 0) else i.sort end,
    active = case when f ? 'active' then coalesce((f ->> 'active')::boolean, false) else i.active end
  where i.id = p_id and exists (select 1 from public.volunteer_event e where e.id = i.event_id and e.club_id = p_club);
  if found then return; end if;
  perform public.link_check_parent('volunteer_event', (f ->> 'event')::uuid, p_club);
  insert into public.event_menu_item (id, event_id, name, price_cents, sort, active)
  values (p_id, (f ->> 'event')::uuid, f ->> 'name', (f ->> 'price_cents')::integer, coalesce((f ->> 'sort')::integer, 100), coalesce((f ->> 'active')::boolean, true));
end;
$$;
create function public.link_v1_event_menu_item_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.event_menu_item where id = p_id for update $$;
create function public.link_v1_event_menu_item_delete(p_id uuid, p_club uuid) returns void
language plpgsql security definer set search_path = public as $$
begin raise exception 'delete a dish in the app' using errcode = '22023'; end;
$$;

-- --- Part: event_order_shift ---------------------------------------------------------------------------------
create function public.link_v1_event_order_shift_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('event', s.event_id, 'label', s.label, 'sort', s.sort)
  from public.event_order_shift s join public.volunteer_event e on e.id = s.event_id where s.id = p_id and e.club_id = p_club
$$;
create function public.link_v1_event_order_shift_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.event_order_shift s set
    label = case when f ? 'label' then f ->> 'label' else s.label end,
    sort = case when f ? 'sort' then coalesce((f ->> 'sort')::integer, 0) else s.sort end
  where s.id = p_id and exists (select 1 from public.volunteer_event e where e.id = s.event_id and e.club_id = p_club);
  if found then return; end if;
  perform public.link_check_parent('volunteer_event', (f ->> 'event')::uuid, p_club);
  insert into public.event_order_shift (id, event_id, label, sort) values (p_id, (f ->> 'event')::uuid, f ->> 'label', coalesce((f ->> 'sort')::integer, 100));
end;
$$;
create function public.link_v1_event_order_shift_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.event_order_shift where id = p_id for update $$;
create function public.link_v1_event_order_shift_delete(p_id uuid, p_club uuid) returns void
language plpgsql security definer set search_path = public as $$
begin raise exception 'delete a shift in the app' using errcode = '22023'; end;
$$;

-- --- Part: fin_category --------------------------------------------------------------------------------------
create function public.link_v1_fin_category_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', c.name, 'kind', c.kind, 'sort', c.sort)
  from public.fin_category c where c.id = p_id and c.org_type = 'club' and c.org_id = p_club
$$;
create function public.link_v1_fin_category_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.fin_category c left join public.fin_category me on me.id = p_id
             where c.org_type = 'club' and c.org_id = p_club and c.id <> p_id and c.name = coalesce(f ->> 'name', me.name) and c.kind = coalesce(f ->> 'kind', me.kind)) then
    raise exception 'deze categorie bestaat al' using errcode = '22023';
  end if;
  update public.fin_category c set
    name = case when f ? 'name' then f ->> 'name' else c.name end,
    kind = case when f ? 'kind' then f ->> 'kind' else c.kind end,
    sort = case when f ? 'sort' then coalesce((f ->> 'sort')::integer, 0) else c.sort end
  where c.id = p_id and c.org_type = 'club' and c.org_id = p_club;
  if found then return; end if;
  insert into public.fin_category (id, org_type, org_id, name, kind, sort)
  values (p_id, 'club', p_club, f ->> 'name', f ->> 'kind', coalesce((f ->> 'sort')::integer, 50));
end;
$$;
create function public.link_v1_fin_category_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.fin_category where id = p_id for update $$;
create function public.link_v1_fin_category_delete(p_id uuid, p_club uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.link_check_children('fin_entry', 'category_id', p_id);
  perform public.link_check_children('fin_budget', 'category_id', p_id);
  delete from public.fin_category where id = p_id and org_type = 'club' and org_id = p_club;
end;
$$;

-- --- Part: fin_budget ----------------------------------------------------------------------------------------
create function public.link_v1_fin_budget_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('category', b.category_id, 'year', b.year, 'amount_cents', b.amount_cents)
  from public.fin_budget b join public.fin_category c on c.id = b.category_id where b.id = p_id and c.org_type = 'club' and c.org_id = p_club
$$;
create function public.link_v1_fin_budget_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.fin_budget b set amount_cents = case when f ? 'amount_cents' then (f ->> 'amount_cents')::integer else b.amount_cents end
  where b.id = p_id and exists (select 1 from public.fin_category c where c.id = b.category_id and c.org_type = 'club' and c.org_id = p_club);
  if found then return; end if;
  perform public.link_check_parent('fin_category', (f ->> 'category')::uuid, p_club);
  if p_id is distinct from public.link_key_id(f ->> 'category', f ->> 'year') then raise exception 'not the id of this budget' using errcode = '22023'; end if;
  insert into public.fin_budget (category_id, year, amount_cents) values ((f ->> 'category')::uuid, (f ->> 'year')::integer, (f ->> 'amount_cents')::integer);
end;
$$;
create function public.link_v1_fin_budget_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.fin_budget where id = p_id for update $$;
create function public.link_v1_fin_budget_delete(p_id uuid, p_club uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.fin_budget b using public.fin_category c where b.id = p_id and c.id = b.category_id and c.org_type = 'club' and c.org_id = p_club
$$;

-- --- Part: fin_entry -----------------------------------------------------------------------------------------
create function public.link_v1_fin_entry_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('entry_date', e.entry_date, 'kind', e.kind, 'amount_cents', e.amount_cents, 'account', e.account,
    'description', case when e.member_fee_id is not null then 'Lidgeld'
                        when e.apparel_order_id is not null then 'Clubkledij'
                        when e.camp_id is not null or e.camp_guest_id is not null then 'Kamp'
                        when e.event_order_id is not null then 'Bestelling' || coalesce(' ' || v.title, '')
                        else e.description end,
    'category', e.category_id, 'event', v.id, 'document_url', e.document_url, 'auto', public.link_entry_auto(e))
  from public.fin_entry e left join public.volunteer_event v on v.id = e.volunteer_event_id and v.club_id = p_club
  where e.id = p_id and e.org_type = 'club' and e.org_id = p_club
$$;
create function public.link_v1_fin_entry_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_now jsonb := public.link_v1_fin_entry_out(p_id, p_club);
  v_category uuid := (f ->> 'category')::uuid;
  v_event uuid := (f ->> 'event')::uuid;
begin
  -- Deleted here: the booking stays, without it.
  if v_category is not null then
    if exists (select 1 from public.link_state where part = 'fin_category' and record_id = v_category and club_id = p_club and deleted) then v_category := null;
    else perform public.link_check_parent('fin_category', v_category, p_club); end if;
  end if;
  if v_event is not null then
    if exists (select 1 from public.link_state where part = 'volunteer_event' and record_id = v_event and club_id = p_club and deleted) then v_event := null;
    else perform public.link_check_parent('volunteer_event', v_event, p_club); end if;
  end if;
  if v_now is null then
    -- A payment whose booking was taken away here does not come back as a loose amount.
    if (f ->> 'auto')::boolean then raise exception 'in de app gewist, wis dit hier ook' using errcode = '22023'; end if;
    insert into public.fin_entry (id, org_type, org_id, entry_date, description, kind, amount_cents, account, category_id, volunteer_event_id, document_url)
    values (p_id, 'club', p_club, (f ->> 'entry_date')::date, f ->> 'description', f ->> 'kind', (f ->> 'amount_cents')::integer, coalesce(f ->> 'account', 'bank'),
            v_category, v_event, nullif(f ->> 'document_url', ''));
    return;
  end if;
  if (v_now ->> 'auto')::boolean then
    if exists (select 1 from jsonb_each(f) x where x.key in ('entry_date', 'description', 'kind', 'amount_cents', 'account') and x.value is distinct from v_now -> x.key) then
      raise exception 'automatisch geboekt, wijzig dit in de app' using errcode = '22023';
    end if;
    f := f - array['entry_date', 'description', 'kind', 'amount_cents', 'account'];
  end if;
  update public.fin_entry e set
    entry_date = case when f ? 'entry_date' then (f ->> 'entry_date')::date else e.entry_date end,
    description = case when f ? 'description' then f ->> 'description' else e.description end,
    kind = case when f ? 'kind' then f ->> 'kind' else e.kind end,
    amount_cents = case when f ? 'amount_cents' then (f ->> 'amount_cents')::integer else e.amount_cents end,
    account = case when f ? 'account' then f ->> 'account' else e.account end,
    category_id = case when f ? 'category' then v_category else e.category_id end,
    volunteer_event_id = case when f ? 'event' then v_event else e.volunteer_event_id end,
    document_url = case when f ? 'document_url' then nullif(f ->> 'document_url', '') else e.document_url end
  where e.id = p_id;
end;
$$;
create function public.link_v1_fin_entry_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.fin_entry where id = p_id for update $$;
create function public.link_v1_fin_entry_delete(p_id uuid, p_club uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if (public.link_v1_fin_entry_out(p_id, p_club) ->> 'auto')::boolean then raise exception 'automatisch geboekt, wis dit in de app' using errcode = '22023'; end if;
  delete from public.fin_entry where id = p_id and org_type = 'club' and org_id = p_club;
end;
$$;

-- --- Parts that Nextcloud only shows ---------------------------------------------------------------------------
create function public.link_v1_fin_setting_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('year_start_month', s.year_start_month, 'opening_bank_cents', s.opening_bank_cents, 'opening_cash_cents', s.opening_cash_cents)
  from public.fin_setting s where s.id = p_id and s.org_type = 'club' and s.org_id = p_club
$$;
-- No account number: that is only for who pays the note, in this app.
create function public.link_v1_expense_claim_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('description', c.description, 'name', coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)), 'claim_date', c.claim_date,
                            'amount_cents', c.amount_cents, 'status', c.status, 'document_url', c.document_url)
  from public.expense_claim c join public.profile p on p.id = c.user_id where c.id = p_id and c.org_type = 'club' and c.org_id = p_club
$$;
create function public.link_v1_till_count_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('count_date', t.count_date, 'opening_cents', t.opening_cents, 'counted_cents', t.counted_cents, 'left_cents', t.left_cents, 'note', t.note)
  from public.till_count t where t.id = p_id and t.org_type = 'club' and t.org_id = p_club
$$;
-- A name, no e-mail address or phone number.
create function public.link_v1_event_order_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', o.name, 'event', e.id, 'event_title', e.title, 'ordered_on', (o.created_at at time zone 'Europe/Brussels')::date, 'shift', s.label,
    'items', (select string_agg(l.quantity || ' x ' || i.name, E'\n' order by i.sort, i.name collate "C") from public.event_order_line l join public.event_menu_item i on i.id = l.item_id where l.order_id = o.id),
    'total_cents', o.total_cents, 'paid_cents', o.paid_cents, 'note', o.note,
    'status', case when o.cancelled_at is not null then 'cancelled' when o.paid_at is not null then 'paid' when o.paid_cents > 0 then 'part' else 'open' end)
  from public.event_order o join public.volunteer_event e on e.id = o.event_id left join public.event_order_shift s on s.id = o.shift_id
  where o.id = p_id and e.club_id = p_club
$$;
do $$
declare v_part text;
begin
  foreach v_part in array array['fin_setting', 'expense_claim', 'till_count', 'event_order'] loop
    execute format($f$create function public.%I(p_id uuid, p_club uuid, f jsonb) returns void language plpgsql security definer set search_path = public as
      'begin raise exception ''read only'' using errcode = ''22023''; end;'$f$, 'link_v1_' || v_part || '_in');
    execute format($f$create function public.%I(p_id uuid, p_club uuid) returns void language plpgsql security definer set search_path = public as
      'begin raise exception ''read only'' using errcode = ''22023''; end;'$f$, 'link_v1_' || v_part || '_delete');
    execute format($f$create function public.%I(p_id uuid) returns void language sql security definer set search_path = public as 'select'$f$, 'link_v1_' || v_part || '_lock');
  end loop;
end $$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
             and (p.proname ~ '^link_v1_.+_(out|in|lock|delete)$' or p.proname in ('link_name_changed', 'link_order_changed', 'link_entry_auto', 'link_entry_source_changed')) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
