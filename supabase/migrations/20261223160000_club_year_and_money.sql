-- Club package: the fixed dates of the federation, the duties of a club, the attest for the health insurance
-- fund, planned mailings with saved groups, and the till count of the bar.

-- 1. Fixed dates of the federation ------------------------------------------------------------------
-- One list for everyone; the texts are in messages/*.json (notifications.fed.<key>), the article is a rule in
-- src/lib/rules.ts. The admin changes a day when the regulations change.
create table public.federation_date (
  key text primary key check (key ~ '^[a-z_]{1,40}$'),
  month smallint not null,
  day smallint not null,
  wing_code text,                                   -- null: for every wing
  rule text,
  interclub boolean not null default false,         -- the interclub leader gets the message too
  days_before smallint not null default 14 check (days_before between 0 and 60),
  notified_for date,                                -- the date the last message was about
  check (make_date(2023, month, day) is not null)
);
alter table public.federation_date enable row level security;
create policy federation_date_read on public.federation_date for select to authenticated using (true);
create policy federation_date_write on public.federation_date for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.federation_date from anon, authenticated;
grant select on public.federation_date to authenticated;
grant update (month, day, days_before) on public.federation_date to authenticated;

insert into public.federation_date (key, month, day, wing_code, rule, interclub, days_before) values
  ('resign_open', 5, 1, 'VTTL', 'transferPeriod', true, 14),
  ('resign_close', 5, 31, 'VTTL', 'transferPeriod', true, 7),
  ('teams', 6, 5, 'VTTL', 'teamsUntil', true, 14),
  ('join_close', 6, 20, 'VTTL', 'transferPeriod', true, 7),
  ('individual_status', 6, 29, 'VTTL', 'individualStatus', false, 14),
  ('season_start', 7, 1, 'VTTL', 'clubDuties', false, 0),
  ('cup_belgium', 8, 15, null, 'cupBelgium', true, 14),
  ('strength_list', 12, 31, null, 'strengthList', true, 14);

-- Tells the board of every club that a date is coming. Runs every day; a day missed is caught up.
create function public.queue_federation_dates() returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_today date := public.brussels_today();
  v_n integer;
begin
  with due as (
    update public.federation_date d set notified_for = x.on_date
    from (select key, case when make_date(extract(year from v_today)::int, month, day) >= v_today
                           then make_date(extract(year from v_today)::int, month, day)
                           else make_date(extract(year from v_today)::int + 1, month, day) end as on_date
          from public.federation_date) x
    where x.key = d.key and v_today >= x.on_date - d.days_before and d.notified_for is distinct from x.on_date
    returning d.key, d.wing_code, d.interclub, x.on_date)
  insert into public.notification (user_id, kind, payload)
  select distinct f.user_id, 'federation_date',
         jsonb_build_object('key', d.key, 'date', d.on_date, 'org_type', 'club', 'org_id', c.id, 'club', c.name)
  from due d
  join public.club c on c.active
  join public.province pr on pr.id = c.province_id
  join public.wing w on w.id = pr.wing_id and (d.wing_code is null or d.wing_code = w.code)
  join public.club_function f on f.club_id = c.id and public.in_range(f.valid_from, f.valid_to)
    and (f.function in ('chair', 'secretary', 'treasurer', 'board_member') or (d.interclub and f.function = 'interclub_manager'));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke execute on function public.queue_federation_dates() from public, anon, authenticated;

-- 2. The duties of a club (Intern Reglement VTTL, 8.4) ----------------------------------------------
create table public.club_check (
  club_id uuid not null references public.club (id) on delete cascade,
  season int not null check (season between 2020 and 2200),   -- 2026 = 2026-2027
  item text not null check (item in ('board', 'changes', 'first_aid', 'umpire_book', 'phone', 'inform')),
  done_on date not null default public.brussels_today(),
  done_by uuid default auth.uid() references public.profile (id) on delete set null,
  note text check (char_length(note) <= 300),
  primary key (club_id, season, item)
);
create index club_check_done_by_idx on public.club_check (done_by);
alter table public.club_check enable row level security;
create policy club_check_read on public.club_check for select to authenticated using (public.org_is_board('club', club_id));
create policy club_check_write on public.club_check for all to authenticated
  using (public.club_admin(club_id)) with check (public.club_admin(club_id));
revoke all on public.club_check from anon, authenticated;
grant select, insert, update, delete on public.club_check to authenticated;

-- When the chair, the secretary or the treasurer last changed: that has to be reported (8.4.9).
create table public.club_board_change (
  club_id uuid primary key references public.club (id) on delete cascade,
  changed_on date not null default public.brussels_today()
);
alter table public.club_board_change enable row level security;
create policy club_board_change_read on public.club_board_change for select to authenticated using (public.org_is_board('club', club_id));
revoke all on public.club_board_change from anon, authenticated;
grant select on public.club_board_change to authenticated;

create function public.note_board_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_row public.club_function := case when tg_op = 'DELETE' then old else new end;
begin
  -- While a club itself is being removed there is nothing to report.
  if v_row.function in ('chair', 'secretary', 'treasurer') and exists (select 1 from public.club where id = v_row.club_id) then
    insert into public.club_board_change (club_id) values (v_row.club_id)
    on conflict (club_id) do update set changed_on = excluded.changed_on;
  end if;
  return null;
end;
$$;
revoke execute on function public.note_board_change() from public, anon, authenticated;
create trigger club_function_changed after insert or update or delete on public.club_function
  for each row execute function public.note_board_change();

-- 3. The attest for the health insurance fund -------------------------------------------------------
-- Set once by the club: who signs, with the signature and the stamp as small pictures. A member sees them only
-- on an own attest, after the fee is paid (fee_attest).
create table public.club_attest (
  club_id uuid primary key references public.club (id) on delete cascade,
  signer_name text not null check (char_length(signer_name) between 1 and 120),
  signer_role text check (char_length(signer_role) <= 80),
  place text check (char_length(place) <= 80),
  signature text check (signature ~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' and char_length(signature) <= 400000),
  stamp text check (stamp ~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' and char_length(stamp) <= 400000),
  updated_at timestamptz not null default now()
);
alter table public.club_attest enable row level security;
create policy club_attest_all on public.club_attest for all to authenticated
  using (public.can_manage_club_money(club_id) or public.club_admin(club_id))
  with check (public.can_manage_club_money(club_id) or public.club_admin(club_id));
revoke all on public.club_attest from anon, authenticated;
grant select, insert, update, delete on public.club_attest to authenticated;

create function public.fee_attest(p_fee uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  m public.member_fee;
begin
  select * into m from public.member_fee where id = p_fee;
  if not found or m.paid_at is null
     or not (public.is_my_player(m.player_id) or public.can_manage_club_money(m.club_id) or public.club_admin(m.club_id)) then
    return null;
  end if;
  return (
    select jsonb_build_object(
      'club', c.name, 'club_code', c.tabt_code, 'city', c.city, 'wing', w.code, 'wing_name', w.name,
      'player', p.first_name || ' ' || p.last_name, 'birth_date', p.birth_date, 'member_number', p.member_number,
      'plan', f.name, 'season', f.season, 'amount_cents', m.amount_cents, 'paid_at', m.paid_at,
      'signer_name', a.signer_name, 'signer_role', a.signer_role, 'place', a.place, 'signature', a.signature, 'stamp', a.stamp)
    from public.club_attest a
    join public.club c on c.id = a.club_id
    join public.province pr on pr.id = c.province_id
    join public.wing w on w.id = pr.wing_id
    join public.player p on p.id = m.player_id
    join public.fee_plan f on f.id = m.plan_id
    where a.club_id = m.club_id and a.signature is not null);
end;
$$;
revoke execute on function public.fee_attest(uuid) from public, anon;
grant execute on function public.fee_attest(uuid) to authenticated;

drop function public.my_fees();
create function public.my_fees()
returns table (id uuid, club text, player text, plan text, season text, amount_cents integer, reference text,
               due_date date, paid_at date, iban text, account_name text, paid_cents integer, attest boolean)
language sql stable security definer set search_path = public as $$
  select m.id, c.name, p.first_name || ' ' || p.last_name, f.name, f.season, m.amount_cents, m.reference,
         f.due_date, m.paid_at, fi.iban, coalesce(fi.account_name, c.name), m.paid_cents,
         m.paid_at is not null and exists (select 1 from public.club_attest a where a.club_id = m.club_id and a.signature is not null)
  from public.member_fee m
  join public.fee_plan f on f.id = m.plan_id
  join public.player p on p.id = m.player_id
  join public.club c on c.id = m.club_id
  left join public.club_finance fi on fi.club_id = m.club_id
  where m.player_id = any ((select public.my_family_players())::uuid[]) and public.is_my_player(m.player_id)
  order by m.paid_at is not null, f.due_date nulls last, p.first_name
$$;
revoke execute on function public.my_fees() from public, anon;
grant execute on function public.my_fees() to authenticated;

-- 4. Mailings: send later, and saved groups of readers ----------------------------------------------
alter table public.club_mailing
  add column send_at timestamptz,
  add column group_ids uuid[] not null default '{}',
  add column statuses text[] not null default '{}';
create index club_mailing_planned_idx on public.club_mailing (send_at) where sent_at is null and send_at is not null;

create table public.club_mailing_group (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  tag_ids uuid[] not null default '{}',
  group_ids uuid[] not null default '{}',
  statuses text[] not null default '{}',
  with_parents boolean not null default true,
  created_at timestamptz not null default now(),
  unique (club_id, name)
);
alter table public.club_mailing_group enable row level security;
create policy club_mailing_group_all on public.club_mailing_group for all to authenticated
  using (public.club_admin(club_id)) with check (public.club_admin(club_id));
revoke all on public.club_mailing_group from anon, authenticated;
grant select, insert, update, delete on public.club_mailing_group to authenticated;

-- Who gets it: every member who fits one of the choices (nothing chosen = everybody).
create function public.club_mailing_users(p_club uuid, p_tags uuid[], p_groups uuid[], p_statuses text[], p_parents boolean)
returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct x.u
  from public.player p
  cross join lateral (select p.user_id u
                      union select pc.parent_id from public.parent_child pc where p_parents and pc.player_id = p.id) x
  where p.club_id = p_club and p.active and p.deleted_at is null and x.u is not null
    and (cardinality(p_tags) + cardinality(p_groups) + cardinality(p_statuses) = 0
      or p.membership = any (p_statuses)
      or exists (select 1 from public.player_tag pt where pt.player_id = p.id and pt.tag_id = any (p_tags))
      or exists (select 1 from public.group_member gm join public.training_group g on g.id = gm.group_id and g.club_id = p_club
                 where gm.player_id = p.id and gm.group_id = any (p_groups) and public.in_range(gm.valid_from, gm.valid_to)))
$$;
revoke execute on function public.club_mailing_users(uuid, uuid[], uuid[], text[], boolean) from public, anon, authenticated;

create function public.club_mailing_groups(p_club uuid)
returns table (id uuid, name text, tag_ids uuid[], group_ids uuid[], statuses text[], with_parents boolean, people integer)
language sql stable security definer set search_path = public as $$
  select g.id, g.name, g.tag_ids, g.group_ids, g.statuses, g.with_parents,
         (select count(*)::int from public.club_mailing_users(g.club_id, g.tag_ids, g.group_ids, g.statuses, g.with_parents))
  from public.club_mailing_group g
  where g.club_id = p_club and (select public.club_admin(p_club))
  order by g.name
$$;
revoke execute on function public.club_mailing_groups(uuid) from public, anon;
grant execute on function public.club_mailing_groups(uuid) to authenticated;

create function public.deliver_club_mailing(p_mailing uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  m public.club_mailing;
  v_n integer;
begin
  select * into m from public.club_mailing where id = p_mailing for update;
  if not found or m.sent_at is not null then raise exception 'already sent' using errcode = '23505'; end if;
  insert into public.club_mailing_recipient (mailing_id, user_id)
  select p_mailing, u from public.club_mailing_users(m.club_id, m.tag_ids, m.group_ids, m.statuses, m.with_parents) u;
  get diagnostics v_n = row_count;
  insert into public.notification (user_id, kind, payload)
  select r.user_id, 'club_mailing',
         jsonb_build_object('club_id', m.club_id, 'club', (select name from public.club where id = m.club_id),
                            'mailing_id', m.id, 'event', m.subject, 'message', left(m.body, 1000))
  from public.club_mailing_recipient r where r.mailing_id = p_mailing;
  update public.club_mailing set sent_at = now(), recipients = v_n where id = p_mailing;
  return v_n;
end;
$$;
revoke execute on function public.deliver_club_mailing(uuid) from public, anon, authenticated;

create or replace function public.send_club_mailing(p_mailing uuid) returns integer
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.club_mailing m where m.id = p_mailing and public.club_admin(m.club_id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return public.deliver_club_mailing(p_mailing);
end;
$$;

-- p_at is the time on the clock in Belgium; null takes the plan away and leaves a draft.
create function public.plan_club_mailing(p_mailing uuid, p_at timestamp) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_at timestamptz := p_at at time zone 'Europe/Brussels';
begin
  if not exists (select 1 from public.club_mailing m where m.id = p_mailing and public.club_admin(m.club_id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_at <= now() or v_at > now() + interval '1 year' then raise exception 'not in the future' using errcode = '22023'; end if;
  update public.club_mailing set send_at = v_at where id = p_mailing and sent_at is null;
  if not found then raise exception 'already sent' using errcode = '23505'; end if;
end;
$$;
revoke execute on function public.plan_club_mailing(uuid, timestamp) from public, anon;
grant execute on function public.plan_club_mailing(uuid, timestamp) to authenticated;

create function public.send_planned_mailings() returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_n integer := 0;
begin
  for v_id in select id from public.club_mailing where sent_at is null and send_at <= now() order by send_at for update skip locked loop
    perform public.deliver_club_mailing(v_id);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function public.send_planned_mailings() from public, anon, authenticated;

-- 5. Counting the till ------------------------------------------------------------------------------
-- What was in the till after the bar closed, less what was in it before, is the takings: one entry in the cash
-- journal. Taking that entry away takes the count away.
create table public.till_count (
  id uuid primary key default gen_random_uuid(),
  org_type text not null check (org_type in ('club', 'wing', 'federation')),
  org_id uuid not null,
  count_date date not null,
  counts jsonb not null,                                                         -- {"1000": 3} = three notes of 10 euro
  opening_cents integer not null check (opening_cents between 0 and 100000000),
  counted_cents integer not null check (counted_cents between 0 and 100000000),
  left_cents integer not null check (left_cents >= 0 and left_cents <= counted_cents),  -- stays in the till for next time
  note text check (char_length(note) <= 300),
  entry_id uuid references public.fin_entry (id) on delete cascade,              -- null: nothing came in
  created_by uuid default auth.uid() references public.profile (id) on delete set null,
  created_at timestamptz not null default now()
);
create index till_count_org_idx on public.till_count (org_type, org_id, count_date desc);
create index till_count_entry_idx on public.till_count (entry_id);
create index till_count_created_by_idx on public.till_count (created_by);
alter table public.till_count enable row level security;
create policy till_count_read on public.till_count for select to authenticated using (public.org_is_board(org_type, org_id));
create policy till_count_delete on public.till_count for delete to authenticated using (public.org_can_money(org_type, org_id));
revoke all on public.till_count from anon, authenticated;
grant select, delete on public.till_count to authenticated;

create function public.add_till_count(p_type text, p_org uuid, p_date date, p_counts jsonb, p_opening integer, p_left integer,
                                      p_description text, p_note text default null, p_category uuid default null, p_event uuid default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_counted integer;
  v_takings integer;
  v_kind text;
  v_entry uuid;
  v_id uuid;
begin
  if not public.org_can_money(p_type, p_org) then raise exception 'not allowed' using errcode = '42501'; end if;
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
  insert into public.till_count (org_type, org_id, count_date, counts, opening_cents, counted_cents, left_cents, note, entry_id)
  values (p_type, p_org, p_date, p_counts, p_opening, v_counted, least(coalesce(p_left, p_opening), v_counted), nullif(trim(p_note), ''), v_entry)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.add_till_count(text, uuid, date, jsonb, integer, integer, text, text, uuid, uuid) from public, anon;
grant execute on function public.add_till_count(text, uuid, date, jsonb, integer, integer, text, text, uuid, uuid) to authenticated;

-- 6. Jobs and e-mail -------------------------------------------------------------------------------
do $$
declare
  v_def text := pg_get_functiondef('public.default_email(text)'::regprocedure);
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('federation-dates', '30 7 * * *', 'select public.queue_federation_dates()');
    perform cron.schedule('planned-mailings', '*/5 * * * *', 'select public.send_planned_mailings()');
  end if;
  if v_def not like '%federation_date%' then
    execute replace(v_def, 'p_kind in (', 'p_kind in (''federation_date'', ');
  end if;
end;
$$;

notify pgrst, 'reload schema';
