-- Club section, phase 3: membership fees and bookkeeping.
-- Nico: lidgeld + dagboek + onkostennota's + begroting + afrekening per activiteit; no invoices,
-- no VAT; payment by bank transfer with a structured message, the app only tracks it.
-- Bookkeeping and (phase 4) the board work for a club AND for the VTTL/AFTT wings and the
-- KBTTB federation: every row names its organisation as (org_type, org_id).

-- ---------------------------------------------------------------------------
-- 1. Organisations and their board functions
-- ---------------------------------------------------------------------------
-- Board functions in a wing or the federation (clubs use club_function). Given by an admin
-- or by the chair/secretary of that board.
create table public.org_function (
  id uuid primary key default gen_random_uuid(),
  org_type text not null check (org_type in ('wing', 'federation')),
  org_id uuid not null,
  user_id uuid not null references public.profile (id) on delete cascade,
  function text not null check (function in ('chair', 'secretary', 'treasurer', 'board_member')),
  valid_from date not null default current_date,
  valid_to date,
  created_at timestamptz not null default now(),
  unique (org_type, org_id, user_id, function)
);
create index on public.org_function (user_id);

create function public.org_has_function(p_type text, p_org uuid, p_functions text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select case when p_type = 'club' then public.has_club_function(p_org, p_functions)
    else public.ctx_free() and exists (
      select 1 from public.org_function f
      where f.org_type = p_type and f.org_id = p_org and f.user_id = (select auth.uid())
        and f.function = any (p_functions) and public.in_range(f.valid_from, f.valid_to)) end
$$;

-- Runs the board: agenda, minutes, actions, documents, functions.
create function public.org_can_admin(p_type text, p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case when p_type = 'club'
    then public.can_manage_club_functions(p_org) or public.has_club_function(p_org, array['chair', 'secretary'])
    else public.is_admin() or public.org_has_function(p_type, p_org, array['chair', 'secretary']) end
$$;

-- Keeps the books.
create function public.org_can_money(p_type text, p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case when p_type = 'club' then public.can_manage_club_money(p_org)
    else public.is_admin() or public.org_has_function(p_type, p_org, array['chair', 'treasurer']) end
$$;

-- Sits on the board: reads everything of the board and the books.
create function public.org_is_board(p_type text, p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.org_can_admin(p_type, p_org) or public.org_can_money(p_type, p_org)
      or public.org_has_function(p_type, p_org, array['chair', 'secretary', 'treasurer', 'board_member'])
$$;

-- Member of the organisation (may hand in an expense note, sees member documents).
create function public.org_is_member(p_type text, p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case when p_type = 'club' then public.in_club(p_org) else public.org_is_board(p_type, p_org) end
$$;

create function public.org_name(p_type text, p_org uuid) returns text
language sql stable security definer set search_path = public as $$
  select case p_type when 'club' then (select name from public.club where id = p_org)
                     when 'wing' then (select name from public.wing where id = p_org)
                     when 'federation' then (select name from public.federation where id = p_org) end
$$;

revoke execute on function public.org_has_function(text, uuid, text[]) from public, anon;
revoke execute on function public.org_can_admin(text, uuid) from public, anon;
revoke execute on function public.org_can_money(text, uuid) from public, anon;
revoke execute on function public.org_is_board(text, uuid) from public, anon;
revoke execute on function public.org_is_member(text, uuid) from public, anon;
revoke execute on function public.org_name(text, uuid) from public, anon;
grant execute on function public.org_has_function(text, uuid, text[]) to authenticated;
grant execute on function public.org_can_admin(text, uuid) to authenticated;
grant execute on function public.org_can_money(text, uuid) to authenticated;
grant execute on function public.org_is_board(text, uuid) to authenticated;
grant execute on function public.org_is_member(text, uuid) to authenticated;
grant execute on function public.org_name(text, uuid) to authenticated;

alter table public.org_function enable row level security;
create policy org_function_read on public.org_function for select to authenticated
  using (user_id = auth.uid() or public.org_is_board(org_type, org_id));
create policy org_function_write on public.org_function for all to authenticated
  using (public.org_can_admin(org_type, org_id)) with check (public.org_can_admin(org_type, org_id));
grant select, insert, update, delete on public.org_function to authenticated;

-- Give a wing/federation board function by e-mail (the person must have logged in once).
create function public.assign_org_function(p_type text, p_org uuid, p_email text, p_function text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid;
  v_id uuid;
begin
  if p_type not in ('wing', 'federation') or not public.org_can_admin(p_type, p_org) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select id into v_user from public.profile where lower(email) = lower(trim(p_email));
  if v_user is null then
    raise exception 'unknown user' using errcode = 'P0002';
  end if;
  insert into public.org_function (org_type, org_id, user_id, function) values (p_type, p_org, v_user, p_function)
  on conflict (org_type, org_id, user_id, function) do update set valid_to = null
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.assign_org_function(text, uuid, text, text) from public, anon;
grant execute on function public.assign_org_function(text, uuid, text, text) to authenticated;

create function public.org_functions(p_type text, p_org uuid)
returns table (id uuid, user_id uuid, function text, name text, email text)
language sql stable security definer set search_path = public as $$
  select f.id, f.user_id, f.function, coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)),
         case when public.org_can_admin(p_type, p_org) then p.email end
  from public.org_function f join public.profile p on p.id = f.user_id
  where f.org_type = p_type and f.org_id = p_org and public.in_range(f.valid_from, f.valid_to)
    and public.org_is_board(p_type, p_org)
  union all
  select c.id, c.user_id, c.function, c.name, c.email
  from public.club_functions(p_org) c
  where p_type = 'club'
  order by 3, 4
$$;
revoke execute on function public.org_functions(text, uuid) from public, anon;
grant execute on function public.org_functions(text, uuid) to authenticated;

-- Everything I can open in the club section: my clubs (with my functions and rights),
-- and the wing/federation boards I sit on (admins: all of them).
create function public.my_orgs()
returns table (org_type text, org_id uuid, name text, functions text[], board boolean, money boolean, admin boolean,
               volunteers boolean, interclub boolean)
language sql stable security definer set search_path = public as $$
  select 'club', c.club_id, c.club, c.functions,
         public.org_is_board('club', c.club_id), public.org_can_money('club', c.club_id), public.org_can_admin('club', c.club_id),
         c.manage_volunteers, public.can_manage_interclub(c.club_id)
  from public.my_club_functions() c
  union all
  select o.t, o.id, public.org_name(o.t, o.id),
         coalesce(array(select f.function from public.org_function f where f.org_type = o.t and f.org_id = o.id
                          and f.user_id = auth.uid() and public.in_range(f.valid_from, f.valid_to) order by 1), '{}'),
         true, public.org_can_money(o.t, o.id), public.org_can_admin(o.t, o.id), false, false
  from (select 'wing' t, id from public.wing union all select 'federation', id from public.federation) o
  where public.org_is_board(o.t, o.id)
  order by 1, 3
$$;
revoke execute on function public.my_orgs() from public, anon;
grant execute on function public.my_orgs() to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Membership fees (clubs)
-- ---------------------------------------------------------------------------
create table public.fee_plan (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  season text not null check (char_length(season) between 1 and 20),   -- e.g. "2026-2027"
  name text not null check (char_length(name) between 1 and 120),       -- e.g. "Senioren competitie"
  amount_cents integer not null check (amount_cents between 0 and 10000000),
  due_date date,
  created_at timestamptz not null default now()
);
create index on public.fee_plan (club_id, season);

create table public.member_fee (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  plan_id uuid not null references public.fee_plan (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  amount_cents integer not null check (amount_cents between 0 and 10000000),
  reference text not null unique default public.structured_message(nextval('public.payment_reference_seq')),
  paid_at date,
  note text check (char_length(note) <= 300),
  created_at timestamptz not null default now(),
  unique (plan_id, player_id)
);
create index on public.member_fee (player_id);

alter table public.fee_plan enable row level security;
alter table public.member_fee enable row level security;
create policy fee_plan_read on public.fee_plan for select to authenticated
  using (public.org_is_board('club', club_id)
         or exists (select 1 from public.member_fee m where m.plan_id = fee_plan.id and public.is_my_player(m.player_id)));
create policy fee_plan_write on public.fee_plan for all to authenticated
  using (public.can_manage_club_money(club_id)) with check (public.can_manage_club_money(club_id));
create policy member_fee_read on public.member_fee for select to authenticated
  using (public.org_is_board('club', club_id) or public.is_my_player(player_id));
create policy member_fee_update on public.member_fee for update to authenticated
  using (public.can_manage_club_money(club_id)) with check (public.can_manage_club_money(club_id));
create policy member_fee_delete on public.member_fee for delete to authenticated
  using (public.can_manage_club_money(club_id));
grant select, insert, update, delete on public.fee_plan to authenticated;
grant select, update, delete on public.member_fee to authenticated;

-- Put a fee on players (only players of the club; existing ones are kept).
create function public.add_member_fees(p_plan uuid, p_players uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare
  f public.fee_plan;
  v_n integer;
begin
  select * into f from public.fee_plan where id = p_plan;
  if not found or not public.can_manage_club_money(f.club_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.member_fee (club_id, plan_id, player_id, amount_cents)
  select f.club_id, f.id, p.id, f.amount_cents
  from public.player p where p.id = any (p_players) and p.club_id = f.club_id
  on conflict (plan_id, player_id) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke execute on function public.add_member_fees(uuid, uuid[]) from public, anon;
grant execute on function public.add_member_fees(uuid, uuid[]) to authenticated;

-- Fees of me and my children, with the club's bank account.
create function public.my_fees()
returns table (id uuid, club text, player text, plan text, season text, amount_cents integer, reference text,
               due_date date, paid_at date, iban text, account_name text)
language sql stable security definer set search_path = public as $$
  select m.id, c.name, p.first_name || ' ' || p.last_name, f.name, f.season, m.amount_cents, m.reference,
         f.due_date, m.paid_at, fi.iban, coalesce(fi.account_name, c.name)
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

-- ---------------------------------------------------------------------------
-- 3. Journal, categories and budget
-- ---------------------------------------------------------------------------
create table public.fin_category (
  id uuid primary key default gen_random_uuid(),
  org_type text not null check (org_type in ('club', 'wing', 'federation')),
  org_id uuid not null,
  name text not null check (char_length(name) between 1 and 80),
  kind text not null check (kind in ('income', 'expense')),
  sort integer not null default 0,
  unique (org_type, org_id, kind, name)
);

create table public.fin_entry (
  id uuid primary key default gen_random_uuid(),
  org_type text not null check (org_type in ('club', 'wing', 'federation')),
  org_id uuid not null,
  entry_date date not null,
  description text not null check (char_length(description) between 1 and 300),
  kind text not null check (kind in ('income', 'expense')),
  amount_cents integer not null check (amount_cents > 0 and amount_cents <= 100000000),
  category_id uuid references public.fin_category (id) on delete set null,
  account text not null default 'bank' check (account in ('bank', 'cash')),
  volunteer_event_id uuid references public.volunteer_event (id) on delete set null,
  document_url text check (document_url ~ '^https?://'),
  created_by uuid references public.profile (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.fin_entry (org_type, org_id, entry_date);

create table public.fin_budget (
  category_id uuid not null references public.fin_category (id) on delete cascade,
  year integer not null check (year between 2000 and 2100),   -- first calendar year of the season/book year
  amount_cents integer not null check (amount_cents >= 0),
  primary key (category_id, year)
);

-- Book year start month per organisation (clubs often run July-June). Default 7.
create table public.fin_setting (
  org_type text not null check (org_type in ('club', 'wing', 'federation')),
  org_id uuid not null,
  year_start_month smallint not null default 7 check (year_start_month between 1 and 12),
  opening_bank_cents integer not null default 0,
  opening_cash_cents integer not null default 0,
  primary key (org_type, org_id)
);

alter table public.fin_category enable row level security;
alter table public.fin_entry enable row level security;
alter table public.fin_budget enable row level security;
alter table public.fin_setting enable row level security;
create policy fin_category_read on public.fin_category for select to authenticated using (public.org_is_board(org_type, org_id));
create policy fin_category_write on public.fin_category for all to authenticated
  using (public.org_can_money(org_type, org_id)) with check (public.org_can_money(org_type, org_id));
create policy fin_entry_read on public.fin_entry for select to authenticated using (public.org_is_board(org_type, org_id));
create policy fin_entry_write on public.fin_entry for all to authenticated
  using (public.org_can_money(org_type, org_id)) with check (public.org_can_money(org_type, org_id));
create policy fin_budget_read on public.fin_budget for select to authenticated
  using (exists (select 1 from public.fin_category c where c.id = category_id and public.org_is_board(c.org_type, c.org_id)));
create policy fin_budget_write on public.fin_budget for all to authenticated
  using (exists (select 1 from public.fin_category c where c.id = category_id and public.org_can_money(c.org_type, c.org_id)))
  with check (exists (select 1 from public.fin_category c where c.id = category_id and public.org_can_money(c.org_type, c.org_id)));
create policy fin_setting_read on public.fin_setting for select to authenticated using (public.org_is_board(org_type, org_id));
create policy fin_setting_write on public.fin_setting for all to authenticated
  using (public.org_can_money(org_type, org_id)) with check (public.org_can_money(org_type, org_id));
grant select, insert, update, delete on public.fin_category, public.fin_entry, public.fin_budget, public.fin_setting to authenticated;

-- Default categories (like the vzw minimal scheme of the club's own bookkeeping) on first use.
create function public.fin_default_categories(p_type text, p_org uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_n integer;
begin
  if not public.org_can_money(p_type, p_org) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if exists (select 1 from public.fin_category where org_type = p_type and org_id = p_org) then
    return 0;
  end if;
  insert into public.fin_category (org_type, org_id, kind, name, sort)
  select p_type, p_org, x.kind, x.name, x.sort
  from (values ('income', 'Lidgelden', 1), ('income', 'Sponsoring', 2), ('income', 'Activiteiten en eetdagen', 3),
               ('income', 'Kantine en bar', 4), ('income', 'Subsidies', 5), ('income', 'Andere inkomsten', 9),
               ('expense', 'Zaalhuur', 1), ('expense', 'Federatie (aansluiting, inschrijvingen, boetes)', 2),
               ('expense', 'Materiaal en ballen', 3), ('expense', 'Trainers en jeugdwerking', 4),
               ('expense', 'Activiteiten en eetdagen', 5), ('expense', 'Kantine en bar', 6),
               ('expense', 'Verzekering en administratie', 7), ('expense', 'Andere uitgaven', 9)) x(kind, name, sort)
  where p_type = 'club'
  union all
  select p_type, p_org, x.kind, x.name, x.sort
  from (values ('income', 'Bijdragen clubs en leden', 1), ('income', 'Subsidies', 2), ('income', 'Sponsoring', 3),
               ('income', 'Tornooien en kampioenschappen', 4), ('income', 'Andere inkomsten', 9),
               ('expense', 'Werking en secretariaat', 1), ('expense', 'Sportwerking en selecties', 2),
               ('expense', 'Tornooien en kampioenschappen', 3), ('expense', 'Vergoedingen en verplaatsingen', 4),
               ('expense', 'Andere uitgaven', 9)) x(kind, name, sort)
  where p_type <> 'club';
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke execute on function public.fin_default_categories(text, uuid) from public, anon;
grant execute on function public.fin_default_categories(text, uuid) to authenticated;

-- Book year overview: per category budget and actual, totals and balance per account.
create function public.fin_overview(p_type text, p_org uuid, p_year integer) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_month smallint := coalesce((select year_start_month from public.fin_setting where org_type = p_type and org_id = p_org), 7);
  v_from date := make_date(p_year, v_month, 1);
  v_to date := (make_date(p_year, v_month, 1) + interval '1 year')::date - 1;
begin
  if not public.org_is_board(p_type, p_org) then
    return null;
  end if;
  return jsonb_build_object(
    'from', v_from, 'to', v_to,
    'categories', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'kind', c.kind,
        'budget', (select b.amount_cents from public.fin_budget b where b.category_id = c.id and b.year = p_year),
        'actual', coalesce((select sum(e.amount_cents) from public.fin_entry e
                            where e.category_id = c.id and e.entry_date between v_from and v_to), 0))
        order by c.kind desc, c.sort, c.name)
      from public.fin_category c where c.org_type = p_type and c.org_id = p_org), '[]'),
    'uncategorised', jsonb_build_object(
        'income', coalesce((select sum(amount_cents) from public.fin_entry where org_type = p_type and org_id = p_org
                            and category_id is null and kind = 'income' and entry_date between v_from and v_to), 0),
        'expense', coalesce((select sum(amount_cents) from public.fin_entry where org_type = p_type and org_id = p_org
                            and category_id is null and kind = 'expense' and entry_date between v_from and v_to), 0)),
    'balance', (select jsonb_build_object(
        'bank', coalesce(s.opening_bank_cents, 0) + coalesce(sum(case when e.account = 'bank' then case when e.kind = 'income' then e.amount_cents else -e.amount_cents end end), 0),
        'cash', coalesce(s.opening_cash_cents, 0) + coalesce(sum(case when e.account = 'cash' then case when e.kind = 'income' then e.amount_cents else -e.amount_cents end end), 0))
      from (select 1) one
      left join public.fin_setting s on s.org_type = p_type and s.org_id = p_org
      left join public.fin_entry e on e.org_type = p_type and e.org_id = p_org
      group by s.opening_bank_cents, s.opening_cash_cents));
end;
$$;
revoke execute on function public.fin_overview(text, uuid, integer) from public, anon;
grant execute on function public.fin_overview(text, uuid, integer) to authenticated;

-- Settlement of one club event: meal orders (paid / not yet paid) and the journal lines linked to it.
create function public.event_settlement(p_event uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  e public.volunteer_event;
begin
  select * into e from public.volunteer_event where id = p_event;
  if not found or not (public.org_is_board('club', e.club_id) or public.can_manage_volunteer_event(p_event)) then
    return null;
  end if;
  return jsonb_build_object(
    'orders_paid', coalesce((select sum(total_cents) from public.event_order where event_id = p_event and cancelled_at is null and paid_at is not null), 0),
    'orders_open', coalesce((select sum(total_cents) from public.event_order where event_id = p_event and cancelled_at is null and paid_at is null), 0),
    'orders', (select count(*) from public.event_order where event_id = p_event and cancelled_at is null),
    'income', coalesce((select sum(amount_cents) from public.fin_entry where volunteer_event_id = p_event and kind = 'income'), 0),
    'expense', coalesce((select sum(amount_cents) from public.fin_entry where volunteer_event_id = p_event and kind = 'expense'), 0),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('date', entry_date, 'description', description, 'kind', kind, 'amount', amount_cents)
                                          order by entry_date) from public.fin_entry where volunteer_event_id = p_event), '[]'));
end;
$$;
revoke execute on function public.event_settlement(uuid) from public, anon;
grant execute on function public.event_settlement(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Expense notes (onkostennota's)
-- ---------------------------------------------------------------------------
create table public.expense_claim (
  id uuid primary key default gen_random_uuid(),
  org_type text not null check (org_type in ('club', 'wing', 'federation')),
  org_id uuid not null,
  user_id uuid not null references public.profile (id) on delete cascade default auth.uid(),
  claim_date date not null,
  description text not null check (char_length(description) between 1 and 300),
  amount_cents integer not null check (amount_cents > 0 and amount_cents <= 10000000),
  iban text check (char_length(iban) <= 40),
  document_url text check (document_url ~ '^https?://'),
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected', 'paid')),
  decided_by uuid references public.profile (id) on delete set null,
  decided_at timestamptz,
  entry_id uuid references public.fin_entry (id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.expense_claim (org_type, org_id, status);
alter table public.expense_claim enable row level security;
create policy expense_claim_read on public.expense_claim for select to authenticated
  using (user_id = auth.uid() or public.org_is_board(org_type, org_id));
create policy expense_claim_insert on public.expense_claim for insert to authenticated
  with check (user_id = auth.uid() and status = 'submitted' and public.org_is_member(org_type, org_id));
create policy expense_claim_delete on public.expense_claim for delete to authenticated
  using ((user_id = auth.uid() and status = 'submitted') or public.org_can_money(org_type, org_id));
grant select, insert, delete on public.expense_claim to authenticated;

-- Approve, reject or pay a note. Paying books it as an expense from the bank.
create function public.decide_expense_claim(p_claim uuid, p_status text, p_category uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  c public.expense_claim;
  v_entry uuid;
begin
  select * into c from public.expense_claim where id = p_claim;
  if not found or p_status not in ('approved', 'rejected', 'paid') or not public.org_can_money(c.org_type, c.org_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_status = 'paid' and c.entry_id is null then
    insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents, category_id, account, document_url)
    values (c.org_type, c.org_id, public.brussels_today(),
            'Onkostennota ' || coalesce((select nullif(trim(full_name), '') from public.profile where id = c.user_id), '') || ': ' || c.description,
            'expense', c.amount_cents,
            (select id from public.fin_category where id = p_category and org_type = c.org_type and org_id = c.org_id),
            'bank', c.document_url)
    returning id into v_entry;
  end if;
  update public.expense_claim
  set status = p_status, decided_by = auth.uid(), decided_at = now(), entry_id = coalesce(entry_id, v_entry)
  where id = p_claim;
  insert into public.notification (user_id, kind, payload)
  values (c.user_id, 'expense_claim', jsonb_build_object('status', p_status, 'message', c.description,
          'total', c.amount_cents, 'org_type', c.org_type, 'org_id', c.org_id, 'club', public.org_name(c.org_type, c.org_id)));
end;
$$;
revoke execute on function public.decide_expense_claim(uuid, text, uuid) from public, anon;
grant execute on function public.decide_expense_claim(uuid, text, uuid) to authenticated;

-- Expense claim notes are listed with the name of who handed them in.
create function public.expense_claims(p_type text, p_org uuid)
returns table (id uuid, user_id uuid, name text, claim_date date, description text, amount_cents integer, iban text,
               document_url text, status text, decided_at timestamptz)
language sql stable security definer set search_path = public as $$
  select x.id, x.user_id, coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)), x.claim_date, x.description,
         x.amount_cents, x.iban, x.document_url, x.status, x.decided_at
  from public.expense_claim x join public.profile p on p.id = x.user_id
  where x.org_type = p_type and x.org_id = p_org and (public.org_is_board(p_type, p_org) or x.user_id = auth.uid())
  order by x.status = 'paid', x.claim_date desc
$$;
revoke execute on function public.expense_claims(text, uuid) from public, anon;
grant execute on function public.expense_claims(text, uuid) to authenticated;

notify pgrst, 'reload schema';
