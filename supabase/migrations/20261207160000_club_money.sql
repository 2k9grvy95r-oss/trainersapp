-- Club package 3 "Geld" (Nico, 2026-12-07: build what Ledenbeheer has): bank statements read from
-- a CSV export with automatic matching of structured messages (membership fees and meal orders),
-- sponsors with their deals, and an equipment list. For clubs and for wing/federation boards.

-- --- Bank statements -------------------------------------------------------------------------
create table public.bank_line (
  id uuid primary key default gen_random_uuid(),
  org_type text not null check (org_type in ('club', 'wing', 'federation')),
  org_id uuid not null,
  booked_on date not null,
  amount_cents integer not null check (amount_cents <> 0),
  counterparty text check (char_length(counterparty) <= 200),
  message text check (char_length(message) <= 500),
  hash text not null,
  status text not null default 'open' check (status in ('open', 'matched', 'booked', 'ignored')),
  member_fee_id uuid references public.member_fee (id) on delete set null,
  event_order_id uuid references public.event_order (id) on delete set null,
  fin_entry_id uuid references public.fin_entry (id) on delete set null,
  imported_by uuid references public.profile (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (org_type, org_id, hash)
);
create index bank_line_org_idx on public.bank_line (org_type, org_id, status, booked_on desc);
create index bank_line_fee_idx on public.bank_line (member_fee_id);
create index bank_line_order_idx on public.bank_line (event_order_id);
create index bank_line_entry_idx on public.bank_line (fin_entry_id);
alter table public.bank_line enable row level security;
create policy bank_line_read on public.bank_line for select to authenticated using (public.org_can_money(org_type, org_id));
grant select on public.bank_line to authenticated;

-- Digits of a Belgian structured message (+++123/4567/89012+++ -> 123456789012), or null.
create function public.structured_digits(p_text text) returns text
language sql immutable as $$
  select case when d ~ '^\d{12}$' and (case when left(d, 10)::bigint % 97 = 0 then 97 else left(d, 10)::bigint % 97 end) = right(d, 2)::int
              then d end
  from (select (regexp_match(coalesce(p_text, ''), '(\d{3})\D?(\d{4})\D?(\d{5})'))[1] ||
               (regexp_match(coalesce(p_text, ''), '(\d{3})\D?(\d{4})\D?(\d{5})'))[2] ||
               (regexp_match(coalesce(p_text, ''), '(\d{3})\D?(\d{4})\D?(\d{5})'))[3] d) x
$$;

-- Import lines ([{date, amount_cents, counterparty, message}]); known lines are skipped.
-- Incoming payments with the structured message of an unpaid fee or meal order are matched,
-- marked paid and booked in the journal.
create function public.import_bank_lines(p_type text, p_org uuid, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  l record;
  v_id uuid;
  v_new integer := 0;
  v_matched integer := 0;
  v_digits text;
  v_fee record;
  v_order record;
  v_entry uuid;
  v_cat uuid;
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
    continue when v_digits is null or l.a < 0 or p_type <> 'club';
    -- Membership fee?
    select m.id, m.amount_cents, p.first_name || ' ' || p.last_name who into v_fee
    from public.member_fee m join public.player p on p.id = m.player_id
    where m.club_id = p_org and m.paid_at is null and regexp_replace(m.reference, '\D', '', 'g') = v_digits;
    if found then
      update public.member_fee set paid_at = l.d where id = v_fee.id;
      select id into v_cat from public.fin_category
      where org_type = 'club' and org_id = p_org and kind = 'income' and name ilike 'lidgeld%' order by sort limit 1;
      insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents, category_id, account)
      values ('club', p_org, l.d, left('Lidgeld ' || v_fee.who, 300), 'income', l.a, v_cat, 'bank') returning id into v_entry;
      update public.bank_line set status = 'matched', member_fee_id = v_fee.id, fin_entry_id = v_entry where id = v_id;
      v_matched := v_matched + 1;
      continue;
    end if;
    -- Meal order of an event of this club?
    select o.id, o.name, ve.id ev, ve.title into v_order
    from public.event_order o join public.volunteer_event ve on ve.id = o.event_id
    where ve.club_id = p_org and o.paid_at is null and o.cancelled_at is null and regexp_replace(o.reference, '\D', '', 'g') = v_digits;
    if found then
      update public.event_order set paid_at = l.d::timestamptz where id = v_order.id;
      insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents, account, volunteer_event_id)
      values ('club', p_org, l.d, left('Bestelling ' || v_order.name || ' (' || v_order.title || ')', 300), 'income', l.a, 'bank', v_order.ev)
      returning id into v_entry;
      update public.bank_line set status = 'matched', event_order_id = v_order.id, fin_entry_id = v_entry where id = v_id;
      v_matched := v_matched + 1;
    end if;
  end loop;
  return jsonb_build_object('new', v_new, 'matched', v_matched);
end;
$$;

-- Book an open line in the journal (with a category), or ignore it (e.g. an internal transfer).
create function public.book_bank_line(p_line uuid, p_category uuid, p_description text, p_ignore boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  b public.bank_line;
  v_entry uuid;
begin
  select * into b from public.bank_line where id = p_line;
  if not found or not public.org_can_money(b.org_type, b.org_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if b.status <> 'open' and not (p_ignore is false and b.status = 'ignored') then
    raise exception 'done' using errcode = '23505';
  end if;
  if p_ignore then
    update public.bank_line set status = 'ignored' where id = p_line;
    return;
  end if;
  if p_category is not null and not exists (select 1 from public.fin_category where id = p_category and org_type = b.org_type and org_id = b.org_id) then
    raise exception 'category' using errcode = '42501';
  end if;
  insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents, category_id, account)
  values (b.org_type, b.org_id, b.booked_on,
          left(coalesce(nullif(trim(p_description), ''), nullif(concat_ws(' - ', b.counterparty, b.message), ''), 'Bank'), 300),
          case when b.amount_cents > 0 then 'income' else 'expense' end, abs(b.amount_cents), p_category, 'bank')
  returning id into v_entry;
  update public.bank_line set status = 'booked', fin_entry_id = v_entry where id = p_line;
end;
$$;

-- --- Sponsors --------------------------------------------------------------------------------
create table public.sponsor (
  id uuid primary key default gen_random_uuid(),
  org_type text not null check (org_type in ('club', 'wing', 'federation')),
  org_id uuid not null,
  name text not null check (char_length(name) between 1 and 150),
  contact text check (char_length(contact) <= 150),
  email text check (char_length(email) <= 200),
  phone text check (char_length(phone) <= 40),
  website text check (website ~ '^https?://'),
  note text check (char_length(note) <= 1000),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index sponsor_org_idx on public.sponsor (org_type, org_id);
create table public.sponsor_deal (
  id uuid primary key default gen_random_uuid(),
  sponsor_id uuid not null references public.sponsor (id) on delete cascade,
  season text not null check (char_length(season) between 1 and 20),
  amount_cents integer not null default 0 check (amount_cents between 0 and 100000000),
  in_kind text check (char_length(in_kind) <= 300),          -- e.g. "10 dozen balls"
  return_service text check (char_length(return_service) <= 500),  -- e.g. "logo on shirts, banner in hall"
  status text not null default 'proposed' check (status in ('proposed', 'agreed', 'requested', 'paid', 'cancelled')),
  contract_url text check (contract_url ~ '^https?://'),
  created_at timestamptz not null default now()
);
create index sponsor_deal_sponsor_idx on public.sponsor_deal (sponsor_id);
alter table public.sponsor enable row level security;
alter table public.sponsor_deal enable row level security;
create policy sponsor_read on public.sponsor for select to authenticated using (public.org_is_board(org_type, org_id));
create policy sponsor_write on public.sponsor for all to authenticated
  using (public.org_can_money(org_type, org_id) or public.org_can_admin(org_type, org_id))
  with check (public.org_can_money(org_type, org_id) or public.org_can_admin(org_type, org_id));
create policy sponsor_deal_read on public.sponsor_deal for select to authenticated
  using (exists (select 1 from public.sponsor s where s.id = sponsor_id and public.org_is_board(s.org_type, s.org_id)));
create policy sponsor_deal_write on public.sponsor_deal for all to authenticated
  using (exists (select 1 from public.sponsor s where s.id = sponsor_id
                 and (public.org_can_money(s.org_type, s.org_id) or public.org_can_admin(s.org_type, s.org_id))))
  with check (exists (select 1 from public.sponsor s where s.id = sponsor_id
                      and (public.org_can_money(s.org_type, s.org_id) or public.org_can_admin(s.org_type, s.org_id))));
grant select, insert, update, delete on public.sponsor, public.sponsor_deal to authenticated;

-- --- Equipment list --------------------------------------------------------------------------
-- The board and the club's "materials" function keep it.
create function public.can_manage_material(p_type text, p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.org_is_board(p_type, p_org)
      or (p_type = 'club' and public.has_club_function(p_org, array['materials']))
$$;
revoke execute on function public.can_manage_material(text, uuid) from public, anon;
grant execute on function public.can_manage_material(text, uuid) to authenticated;

create table public.material (
  id uuid primary key default gen_random_uuid(),
  org_type text not null check (org_type in ('club', 'wing', 'federation')),
  org_id uuid not null,
  name text not null check (char_length(name) between 1 and 150),
  category text check (char_length(category) <= 60),     -- e.g. tafels, netten, robots, kledij
  quantity integer not null default 1 check (quantity between 0 and 100000),
  location text check (char_length(location) <= 150),
  bought_on date,
  value_cents integer check (value_cents between 0 and 100000000),
  condition text not null default 'good' check (condition in ('new', 'good', 'worn', 'broken')),
  note text check (char_length(note) <= 500),
  updated_at timestamptz not null default now()
);
create index material_org_idx on public.material (org_type, org_id);
alter table public.material enable row level security;
create policy material_all on public.material for all to authenticated
  using (public.can_manage_material(org_type, org_id)) with check (public.can_manage_material(org_type, org_id));
grant select, insert, update, delete on public.material to authenticated;

do $$
declare f text;
begin
  foreach f in array array['import_bank_lines(text, uuid, jsonb)', 'book_bank_line(uuid, uuid, text, boolean)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
