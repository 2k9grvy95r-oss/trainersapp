-- The link with the club's Nextcloud, part 5: the club keeps its books only in Nextcloud (Nico, 29 Dec 2026).
--
-- A part with "lead" can be led by Nextcloud, per club: this app then only refers to it, and the database refuses
-- changes made in this app. What this app books itself (a paid fee or order) goes on, and nothing is deleted.
-- Without a working key nobody can lead: the app takes over again by itself.
-- New in the interface (only added, so v1 stays v1):
--   action   "lead" and "bank" (reading a bank statement).
--   parts    "lead"/"led", "nocreate", "forget" (deleted here: gone there, without the bin) and
--            "touches" (a change of this part also changes that one).
--   fields   "once" (stays as it was made) and the format "month".

create table public.link_lead (
  club_id uuid not null references public.club (id) on delete cascade,
  part text not null references public.link_part (part) on delete cascade,
  url text not null check (url ~ '^https?://\S+$' and char_length(url) <= 500),
  changed_at timestamptz not null default now(),
  primary key (club_id, part)
);
create index link_lead_part_idx on public.link_lead (part);
alter table public.link_lead enable row level security;
revoke all on public.link_lead from anon, authenticated;

create function public.link_led(p_part text, p_type text, p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_type = 'club' and exists (select 1 from public.link_lead d where d.club_id = p_org and d.part = p_part
                                     and exists (select 1 from public.club_link l where l.club_id = p_org and l.revoked_at is null))
$$;
-- Where the club keeps this part, for its members; null = in this app.
create function public.link_lead_url(p_part text, p_type text, p_org uuid) returns text
language sql stable security definer set search_path = public as $$
  select d.url from public.link_lead d
  where d.club_id = p_org and d.part = p_part and public.link_led(p_part, p_type, p_org) and (public.org_is_member(p_type, p_org) or public.org_is_board(p_type, p_org))
$$;
create function public.link_v1_lead(p_key text, p_part text, p_url text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_club uuid := public.link_club(p_key);
begin
  perform public.link_check_part(p_part);
  if not coalesce((select (about ->> 'lead')::boolean from public.link_part where part = p_part), false) then
    raise exception 'this part has no lead' using errcode = '22023';
  end if;
  if p_url is null then
    delete from public.link_lead where club_id = v_club and part = p_part;
  else
    insert into public.link_lead (club_id, part, url) values (v_club, p_part, p_url)
    on conflict (club_id, part) do update set url = excluded.url, changed_at = now();
  end if;
  return jsonb_build_object('led', p_url);
end;
$$;

create or replace function public.link_v1_describe(p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_club uuid := public.link_club(p_key);
begin
  return jsonb_build_object(
    'interface', 1,
    'club', (select jsonb_build_object('id', id, 'name', name) from public.club where id = v_club),
    'parts', (select jsonb_agg(p || jsonb_build_object('fields', public.link_v1_fields_of(p ->> 'part', v_club),
                                 'count', (select count(*) from public.link_state s where s.part = p ->> 'part' and s.club_id = v_club and not s.deleted))
                               || case when p ? 'lead' then jsonb_build_object('led', (select d.url from public.link_lead d where d.club_id = v_club and d.part = p ->> 'part')) else '{}' end order by n)
              from jsonb_array_elements(public.link_v1_parts()) with ordinality x (p, n)));
end;
$$;

-- --- This app changes nothing in books that are led by Nextcloud ------------------------------------------
do $$
declare
  t text;
  v_free text;
begin
  foreach t in array array['fin_category', 'fin_entry', 'fin_setting', 'fin_budget', 'till_count', 'expense_claim'] loop
    v_free := case t when 'fin_budget' then 'not exists (select 1 from public.fin_category c where c.id = category_id and public.link_led(''fin_category'', c.org_type, c.org_id))'
                     when 'expense_claim' then 'user_id = auth.uid() or not public.link_led(''fin_category'', org_type, org_id)'
                     else 'not public.link_led(''fin_category'', org_type, org_id)' end;
    execute format('create policy %I on public.%I as restrictive for delete to authenticated using (%s)', t || '_led_delete', t, v_free);
    continue when t in ('till_count', 'expense_claim'); -- handing in a note goes on
    execute format('create policy %I on public.%I as restrictive for insert to authenticated with check (%s)', t || '_led_insert', t, v_free);
    execute format('create policy %I on public.%I as restrictive for update to authenticated using (%s) with check (%s)', t || '_led_update', t, v_free, v_free);
  end loop;
end $$;

-- The work itself, without the question who may: for this app and for the link.
do $$
declare
  v_def text;
  v_old text;
  v_name text;
  v_check text;
begin
  for v_name, v_old, v_check in values
    ('import_bank_lines(text,uuid,jsonb)', 'import_bank_lines',
     E'  if not public.org_can_money(p_type, p_org) then\n    raise exception ''not allowed'' using errcode = ''42501'';\n  end if;\n'),
    ('book_bank_line(uuid,uuid,text,boolean)', 'book_bank_line',
     ' or not public.org_can_money(b.org_type, b.org_id)'),
    ('decide_expense_claim(uuid,text,uuid)', 'decide_expense_claim',
     ' or not public.org_can_money(c.org_type, c.org_id)')
  loop
    v_def := pg_get_functiondef(('public.' || v_name)::regprocedure);
    if position(v_check in v_def) = 0 then raise exception 'check not found in %', v_name; end if;
    execute replace(replace(v_def, v_check, ''), 'FUNCTION public.' || v_old, 'FUNCTION public.' || v_old || '_do');
    execute format('revoke execute on function public.%s from public, anon, authenticated', replace(v_name, '(', '_do('));
  end loop;
  v_def := pg_get_functiondef('public.fin_default_categories(text,uuid)'::regprocedure);
  if position('not public.org_can_money(p_type, p_org)' in v_def) = 0 then raise exception 'check not found in fin_default_categories'; end if;
  execute replace(v_def, 'not public.org_can_money(p_type, p_org)', 'not public.org_can_money(p_type, p_org) or public.link_led(''fin_category'', p_type, p_org)');
end $$;

create function public.books_check(p_type text, p_org uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if p_org is null or not coalesce(public.org_can_money(p_type, p_org), false) or public.link_led('fin_category', p_type, p_org) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
end;
$$;
create or replace function public.import_bank_lines(p_type text, p_org uuid, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public.books_check(p_type, p_org);
  return public.import_bank_lines_do(p_type, p_org, p_lines);
end;
$$;
create or replace function public.book_bank_line(p_line uuid, p_category uuid, p_description text, p_ignore boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.books_check((select org_type from public.bank_line where id = p_line), (select org_id from public.bank_line where id = p_line));
  perform public.book_bank_line_do(p_line, p_category, p_description, p_ignore);
end;
$$;
create or replace function public.decide_expense_claim(p_claim uuid, p_status text, p_category uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.books_check((select org_type from public.expense_claim where id = p_claim), (select org_id from public.expense_claim where id = p_claim));
  perform public.decide_expense_claim_do(p_claim, p_status, p_category);
end;
$$;

-- As before, now also with a given id.
create function public.add_till_count_do(p_id uuid, p_type text, p_org uuid, p_date date, p_counts jsonb, p_opening integer, p_left integer,
                                         p_description text, p_note text, p_category uuid, p_event uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_counted integer;
  v_takings integer;
  v_kind text;
  v_entry uuid;
begin
  if exists (select 1 from jsonb_each_text(p_counts) c
             where c.key not in ('5', '10', '20', '50', '100', '200', '500', '1000', '2000', '5000', '10000', '20000') or c.value !~ '^\d{1,5}$') then
    raise exception 'unknown coin or number' using errcode = '22023';
  end if;
  select coalesce(sum(c.key::int * c.value::int), 0) into v_counted from jsonb_each_text(p_counts) c;
  v_takings := v_counted - p_opening;
  v_kind := case when v_takings < 0 then 'expense' else 'income' end;
  if v_takings <> 0 then
    insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents, account, category_id, volunteer_event_id)
    values (p_type, p_org, p_date, p_description, v_kind, abs(v_takings), 'cash',
            (select id from public.fin_category where id = p_category and org_type = p_type and org_id = p_org and kind = v_kind),
            (select id from public.volunteer_event where id = p_event and p_type = 'club' and club_id = p_org))
    returning id into v_entry;
  end if;
  insert into public.till_count (id, org_type, org_id, count_date, counts, opening_cents, counted_cents, left_cents, note, entry_id)
  values (p_id, p_type, p_org, p_date, p_counts, p_opening, v_counted, least(coalesce(p_left, p_opening), v_counted), nullif(trim(p_note), ''), v_entry);
  return p_id;
end;
$$;
create or replace function public.add_till_count(p_type text, p_org uuid, p_date date, p_counts jsonb, p_opening integer, p_left integer,
                                                 p_description text, p_note text default null, p_category uuid default null, p_event uuid default null)
returns uuid
language plpgsql security definer set search_path = public as $$
begin
  perform public.books_check(p_type, p_org);
  return public.add_till_count_do(gen_random_uuid(), p_type, p_org, p_date, p_counts, p_opening, p_left, p_description, p_note, p_category, p_event);
end;
$$;

-- --- What Nextcloud may now do itself ----------------------------------------------------------------------
update public.link_part set about = about || '{"lead": true}' where part = 'fin_category';
update public.link_part set about = '{"label": "Boekjaar en beginsaldo", "parent": "fin_category", "nodelete": true, "nocreate": true}', fields = '[
    {"name": "year_start_month", "type": "int", "label": "Eerste maand van het boekjaar", "required": true, "min": 1, "max": 12, "format": "month"},
    {"name": "opening_bank_cents", "type": "money", "label": "Beginsaldo bank", "required": true, "min": -2000000000, "max": 2000000000},
    {"name": "opening_cash_cents", "type": "money", "label": "Beginsaldo kas", "required": true, "min": -2000000000, "max": 2000000000}]'
where part = 'fin_setting';
update public.link_part set about = '{"label": "Onkostennota''s", "parent": "fin_category", "nodelete": true, "nocreate": true, "forget": true, "touches": "fin_entry"}', fields = '[
    {"name": "description", "type": "text", "label": "Omschrijving", "readonly": true},
    {"name": "name", "type": "text", "label": "Van", "readonly": true},
    {"name": "claim_date", "type": "date", "label": "Datum", "readonly": true},
    {"name": "amount_cents", "type": "money", "label": "Bedrag", "readonly": true},
    {"name": "status", "type": "choice", "label": "Status", "required": true, "options": [["submitted", "Ingediend"], ["approved", "Goedgekeurd"], ["rejected", "Geweigerd"], ["paid", "Betaald"]]},
    {"name": "document_url", "type": "text", "label": "Bewijsstuk", "format": "url", "readonly": true},
    {"name": "iban", "type": "text", "label": "Rekeningnummer", "readonly": true},
    {"name": "category", "type": "ref", "label": "Categorie", "part": "fin_category"}]'
where part = 'expense_claim';
update public.link_part set about = '{"label": "Kassatellingen", "parent": "fin_category", "touches": "fin_entry"}', fields = '[
    {"name": "count_date", "type": "date", "label": "Datum", "required": true, "once": true},
    {"name": "counts", "type": "text", "label": "Munten en briefjes", "required": true, "max": 200, "once": true},
    {"name": "opening_cents", "type": "money", "label": "Vooraf in kas", "required": true, "min": 0, "max": 100000000, "default": 0, "once": true},
    {"name": "counted_cents", "type": "money", "label": "Geteld", "readonly": true},
    {"name": "left_cents", "type": "money", "label": "Blijft in kas", "min": 0, "max": 100000000, "once": true},
    {"name": "note", "type": "text", "label": "Opmerking", "max": 200, "once": true},
    {"name": "category", "type": "ref", "label": "Categorie", "part": "fin_category", "once": true},
    {"name": "event", "type": "ref", "label": "Evenement", "part": "volunteer_event", "once": true}]'
where part = 'till_count';
insert into public.link_part (part, sort, about, fields) values
  ('bank_line', 215, '{"label": "Bankafschriften", "parent": "fin_category", "nodelete": true, "nocreate": true, "forget": true, "touches": "fin_entry"}', '[
    {"name": "counterparty", "type": "text", "label": "Tegenpartij", "readonly": true},
    {"name": "booked_on", "type": "date", "label": "Datum", "readonly": true},
    {"name": "amount_cents", "type": "money", "label": "Bedrag", "readonly": true},
    {"name": "message", "type": "text", "label": "Mededeling", "readonly": true},
    {"name": "status", "type": "choice", "label": "Status", "required": true, "options": [["open", "Te boeken"], ["matched", "Automatisch geboekt"], ["booked", "Geboekt"], ["ignored", "Niet boeken"]]},
    {"name": "category", "type": "ref", "label": "Categorie", "part": "fin_category"},
    {"name": "description", "type": "text", "label": "Omschrijving in het dagboek", "max": 300}]');

-- A linked club always has its book year, so Nextcloud only has to change it.
create function public.link_club_setting() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.fin_setting (org_type, org_id) values ('club', new.club_id) on conflict do nothing;
  return null;
end;
$$;
create trigger club_link_setting after insert on public.club_link for each row execute function public.link_club_setting();
insert into public.fin_setting (org_type, org_id) select distinct 'club', club_id from public.club_link where revoked_at is null on conflict do nothing;

create trigger bank_line_link after insert or update or delete on public.bank_line
  for each row execute function public.link_row_changed('bank_line', 'member_fee_id,event_order_id,hash,imported_by,fin_entry_id');
-- The category (and text) of a statement line, a note or a till count stands on its booking.
create function public.link_entry_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.link_touch('bank_line', id, org_id, false) from public.bank_line where fin_entry_id = new.id and org_type = 'club';
  perform public.link_touch('expense_claim', id, org_id, false) from public.expense_claim where entry_id = new.id and org_type = 'club';
  perform public.link_touch('till_count', id, org_id, false) from public.till_count where entry_id = new.id and org_type = 'club';
  return null;
end;
$$;
create trigger fin_entry_link_source after update on public.fin_entry
  for each row when (old.category_id is distinct from new.category_id or old.description is distinct from new.description or old.volunteer_event_id is distinct from new.volunteer_event_id)
  execute function public.link_entry_changed();
select public.link_touch('bank_line', id, org_id, false) from public.bank_line where org_type = 'club';
select public.link_touch(part, record_id, club_id, false) from public.link_state where part in ('expense_claim', 'till_count') and not deleted; -- new fields

-- --- Part: fin_setting ---------------------------------------------------------------------------------------
create or replace function public.link_v1_fin_setting_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_id is distinct from public.link_key_id('club', p_club::text) then raise exception 'not the id of this club' using errcode = '22023'; end if;
  insert into public.fin_setting (org_type, org_id) values ('club', p_club) on conflict do nothing;
  update public.fin_setting s set
    year_start_month = case when f ? 'year_start_month' then (f ->> 'year_start_month')::smallint else s.year_start_month end,
    opening_bank_cents = case when f ? 'opening_bank_cents' then (f ->> 'opening_bank_cents')::integer else s.opening_bank_cents end,
    opening_cash_cents = case when f ? 'opening_cash_cents' then (f ->> 'opening_cash_cents')::integer else s.opening_cash_cents end
  where s.id = p_id;
end;
$$;
create or replace function public.link_v1_fin_setting_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.fin_setting where id = p_id for update $$;

-- --- Part: expense_claim -------------------------------------------------------------------------------------
-- The account number is there for who pays the note, until it is paid.
create or replace function public.link_v1_expense_claim_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('description', c.description, 'name', coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)), 'claim_date', c.claim_date,
                            'amount_cents', c.amount_cents, 'status', c.status, 'document_url', c.document_url,
                            'iban', case when c.status in ('submitted', 'approved') then c.iban end,
                            'category', (select e.category_id from public.fin_entry e where e.id = c.entry_id))
  from public.expense_claim c join public.profile p on p.id = c.user_id where c.id = p_id and c.org_type = 'club' and c.org_id = p_club
$$;
create or replace function public.link_v1_expense_claim_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  c public.expense_claim;
  v_category uuid := (f ->> 'category')::uuid;
begin
  select * into c from public.expense_claim where id = p_id and org_type = 'club' and org_id = p_club;
  if not found then raise exception 'deze nota is weg in de app' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_object_keys(f) k where k not in ('status', 'category')) then raise exception 'een nota wijzigt alleen wie ze indiende' using errcode = '22023'; end if;
  if v_category is not null then perform public.link_check_parent('fin_category', v_category, p_club); end if;
  if c.entry_id is not null then
    if coalesce(f ->> 'status', c.status) <> c.status then raise exception 'deze nota is al betaald en geboekt' using errcode = '22023'; end if;
    if f ? 'category' then update public.fin_entry set category_id = v_category where id = c.entry_id; end if;
  elsif coalesce(f ->> 'status', c.status) <> c.status then
    if f ->> 'status' not in ('approved', 'rejected', 'paid') then raise exception 'kies goedgekeurd, geweigerd of betaald' using errcode = '22023'; end if;
    perform public.decide_expense_claim_do(p_id, f ->> 'status', v_category);
  end if;
end;
$$;
create or replace function public.link_v1_expense_claim_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.expense_claim where id = p_id for update $$;

-- --- Part: till_count ----------------------------------------------------------------------------------------
-- counts: "1000x3 50x4" = three notes of 10 euro and four coins of 50 cent.
create or replace function public.link_v1_till_count_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('count_date', t.count_date, 'opening_cents', t.opening_cents, 'counted_cents', t.counted_cents, 'left_cents', t.left_cents, 'note', t.note,
    'counts', (select string_agg(c.key || 'x' || c.value, ' ' order by c.key::int desc) from jsonb_each_text(t.counts) c where c.value <> '0'),
    'category', e.category_id, 'event', v.id)
  from public.till_count t left join public.fin_entry e on e.id = t.entry_id left join public.volunteer_event v on v.id = e.volunteer_event_id and v.club_id = p_club
  where t.id = p_id and t.org_type = 'club' and t.org_id = p_club
$$;
create or replace function public.link_v1_till_count_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_now jsonb := public.link_v1_till_count_out(p_id, p_club);
  v_category uuid := (f ->> 'category')::uuid;
  v_event uuid := (f ->> 'event')::uuid;
begin
  if v_now is not null then
    if exists (select 1 from jsonb_each(f) x where x.value is distinct from v_now -> x.key) then raise exception 'een telling wijzigt niet: wis ze en tel opnieuw' using errcode = '22023'; end if;
    return;
  end if;
  if coalesce(f ->> 'counts', '') !~ '^\d+x\d+( \d+x\d+)*$' then raise exception 'geen telling' using errcode = '22023'; end if;
  if v_category is not null then perform public.link_check_parent('fin_category', v_category, p_club); end if;
  if v_event is not null then perform public.link_check_parent('volunteer_event', v_event, p_club); end if;
  perform public.add_till_count_do(p_id, 'club', p_club, (f ->> 'count_date')::date,
    (select jsonb_object_agg(split_part(x, 'x', 1), split_part(x, 'x', 2)::int) from unnest(string_to_array(f ->> 'counts', ' ')) x),
    coalesce((f ->> 'opening_cents')::integer, 0), (f ->> 'left_cents')::integer,
    left(concat_ws(': ', 'Kassatelling', nullif(trim(f ->> 'note'), '')), 300), f ->> 'note', v_category, v_event);
end;
$$;
create or replace function public.link_v1_till_count_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.till_count where id = p_id for update $$;
create or replace function public.link_v1_till_count_delete(p_id uuid, p_club uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_entry uuid;
begin
  delete from public.till_count where id = p_id and org_type = 'club' and org_id = p_club returning entry_id into v_entry;
  delete from public.fin_entry where id = v_entry;
end;
$$;

-- --- Part: bank_line -----------------------------------------------------------------------------------------
-- What was matched with a fee, clothing, a camp or an order shows that, not who paid.
create function public.link_v1_bank_line_out(p_id uuid, p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('booked_on', b.booked_on, 'amount_cents', b.amount_cents, 'status', b.status,
    'counterparty', case when b.status = 'matched' then coalesce(public.link_v1_fin_entry_out(e.id, p_club) ->> 'description', 'Betaling') else b.counterparty end,
    'message', case when b.status <> 'matched' then b.message end,
    'category', e.category_id, 'description', case when b.status = 'booked' then e.description end)
  from public.bank_line b left join public.fin_entry e on e.id = b.fin_entry_id
  where b.id = p_id and b.org_type = 'club' and b.org_id = p_club
$$;
create function public.link_v1_bank_line_in(p_id uuid, p_club uuid, f jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  b public.bank_line;
  v_status text;
  v_category uuid := (f ->> 'category')::uuid;
begin
  select * into b from public.bank_line where id = p_id and org_type = 'club' and org_id = p_club;
  if not found then raise exception 'deze regel is weg in de app' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_object_keys(f) k where k not in ('status', 'category', 'description')) then raise exception 'een afschrift wijzigt niet' using errcode = '22023'; end if;
  if v_category is not null then perform public.link_check_parent('fin_category', v_category, p_club); end if;
  v_status := coalesce(f ->> 'status', b.status);
  if v_status <> b.status then
    if v_status not in ('open', 'booked', 'ignored') then raise exception 'dat gebeurt alleen vanzelf' using errcode = '22023'; end if;
    -- First back to "to book": its booking goes, and what it paid is open again.
    if b.fin_entry_id is not null then delete from public.fin_entry where id = b.fin_entry_id; end if;
    update public.bank_line set status = 'open', member_fee_id = null, event_order_id = null, fin_entry_id = null where id = p_id;
    if v_status <> 'open' then perform public.book_bank_line_do(p_id, v_category, f ->> 'description', v_status = 'ignored'); end if;
  elsif b.fin_entry_id is not null then
    update public.fin_entry e set
      category_id = case when f ? 'category' then v_category else e.category_id end,
      description = case when b.status = 'booked' and nullif(trim(f ->> 'description'), '') is not null then left(trim(f ->> 'description'), 300) else e.description end
    where e.id = b.fin_entry_id;
  end if;
end;
$$;
create function public.link_v1_bank_line_lock(p_id uuid) returns void language sql security definer set search_path = public as $$
  select from public.bank_line where id = p_id for update $$;
create function public.link_v1_bank_line_delete(p_id uuid, p_club uuid) returns void
language plpgsql security definer set search_path = public as $$
begin raise exception 'a bank statement stays' using errcode = '22023'; end;
$$;

-- Lines of a statement ([{date, amount_cents, counterparty, message}]); payments of fees and orders find their way.
create function public.link_v1_bank(p_key text, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_club uuid := public.link_club(p_key);
begin
  if jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'bad request' using errcode = '22023'; end if;
  return public.import_bank_lines_do('club', v_club, p_lines);
end;
$$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
             and (p.proname ~ '^link_v1_.+_(out|in|lock|delete)$' or p.proname in ('import_bank_lines_do', 'book_bank_line_do', 'decide_expense_claim_do', 'add_till_count_do',
                  'books_check', 'link_entry_changed', 'link_club_setting', 'link_led', 'link_lead_url', 'link_v1_lead', 'link_v1_bank')) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
-- The rules of the tables ask link_led.
grant execute on function public.link_led(text, text, uuid), public.link_lead_url(text, text, uuid) to authenticated;
grant execute on function public.link_v1_lead(text, text, text), public.link_v1_bank(text, jsonb) to anon, authenticated;

notify pgrst, 'reload schema';
