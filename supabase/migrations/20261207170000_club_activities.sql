-- Club package 4a "Werking" (Nico, 2026-12-07): camps and stages (organised by a club, a province
-- or a wing, who invite players), follow-up of trainers' criminal-record extracts (model 2),
-- member surveys, and clothing orders. Camp fees and clothing orders get a structured message
-- that the bank import matches.

-- --- Camps and stages ------------------------------------------------------------------------
create function public.can_manage_camp(p_kind text, p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or case p_kind
    when 'club' then public.club_admin(p_org) or public.has_club_role(p_org, array['club_manager', 'head_trainer']::public.app_role[])
    when 'province' then public.has_regional_access_to_province(p_org)
    when 'wing' then public.can_lead_wing(p_org)
    else false end
$$;
revoke execute on function public.can_manage_camp(text, uuid) from public, anon;
grant execute on function public.can_manage_camp(text, uuid) to authenticated;

create table public.camp (
  id uuid primary key default gen_random_uuid(),
  org_kind text not null check (org_kind in ('club', 'province', 'wing')),
  org_id uuid not null,
  title text not null check (char_length(title) between 1 and 150),
  details text check (char_length(details) <= 5000),
  starts_on date not null,
  ends_on date not null,
  location text check (char_length(location) <= 200),
  price_cents integer not null default 0 check (price_cents between 0 and 10000000),
  max_participants integer check (max_participants between 1 and 1000),
  deadline date,
  open_to_club boolean not null default false,       -- club camps: every member may register
  iban text check (char_length(iban) <= 40),          -- empty for a club camp: the club's account
  account_name text check (char_length(account_name) <= 120),
  created_by uuid references public.profile (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);
create index camp_org_idx on public.camp (org_kind, org_id, starts_on);

create table public.camp_participant (
  camp_id uuid not null references public.camp (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  status text not null default 'invited' check (status in ('invited', 'registered', 'waitlist', 'declined', 'cancelled')),
  note text check (char_length(note) <= 500),
  reference text not null unique default public.structured_message(nextval('public.payment_reference_seq')),
  paid_at date,
  updated_at timestamptz not null default now(),
  primary key (camp_id, player_id)
);
create index camp_participant_player_idx on public.camp_participant (player_id);

-- Helpers outside RLS, so camp and camp_participant policies do not call each other.
create function public.camp_manager(p_camp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.camp c where c.id = p_camp and public.can_manage_camp(c.org_kind, c.org_id))
$$;
create function public.camp_for_me(p_camp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.camp_participant cp where cp.camp_id = p_camp and public.speaks_for_player(cp.player_id))
$$;
alter table public.camp enable row level security;
alter table public.camp_participant enable row level security;
create policy camp_read on public.camp for select to authenticated
  using (public.can_manage_camp(org_kind, org_id)
         or (org_kind = 'club' and open_to_club and public.in_club(org_id))
         or public.camp_for_me(id));
create policy camp_write on public.camp for all to authenticated
  using (public.can_manage_camp(org_kind, org_id)) with check (public.can_manage_camp(org_kind, org_id));
create policy camp_participant_read on public.camp_participant for select to authenticated
  using (public.speaks_for_player(player_id) or public.camp_manager(camp_id));
create policy camp_participant_manage on public.camp_participant for update to authenticated
  using (public.camp_manager(camp_id)) with check (public.camp_manager(camp_id));
create policy camp_participant_delete on public.camp_participant for delete to authenticated
  using (public.camp_manager(camp_id));
grant select, insert, update, delete on public.camp to authenticated;
grant select, update, delete on public.camp_participant to authenticated;

-- Organisations where I can organise a camp.
create function public.my_camp_orgs() returns table (org_kind text, org_id uuid, name text)
language sql stable security definer set search_path = public as $$
  select 'club', c.id, c.name from public.club c where public.can_manage_camp('club', c.id)
    and c.id in (select club_id from public.role_assignment where user_id = auth.uid() and club_id is not null
                 union select club_id from public.club_function where user_id = auth.uid())
  union all
  select 'province', p.id, p.name from public.province p where public.can_manage_camp('province', p.id)
    and (public.is_admin() or exists (select 1 from public.role_assignment ra join public.province pp on pp.id = p.id
         where ra.user_id = auth.uid() and (ra.province_id = p.id or ra.wing_id = pp.wing_id or ra.federation_id is not null)))
  union all
  select 'wing', w.id, w.name from public.wing w where public.can_manage_camp('wing', w.id)
$$;

-- Invite the members of groups (of the organiser) and/or single players of the club.
create function public.invite_to_camp(p_camp uuid, p_groups uuid[], p_players uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare
  c public.camp;
  v_n integer;
begin
  select * into c from public.camp where id = p_camp;
  if not found or not public.can_manage_camp(c.org_kind, c.org_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  with chosen as (
    select gm.player_id from public.group_member gm join public.training_group g on g.id = gm.group_id
    where g.id = any (coalesce(p_groups, '{}')) and public.in_range(gm.valid_from, gm.valid_to)
      and ((c.org_kind = 'club' and g.club_id = c.org_id) or (c.org_kind = 'province' and g.province_id = c.org_id)
           or (c.org_kind = 'wing' and g.wing_id = c.org_id))
    union
    select p.id from public.player p join public.club cl on cl.id = p.club_id join public.province pv on pv.id = cl.province_id
    where p.id = any (coalesce(p_players, '{}')) and p.active and p.deleted_at is null
      and ((c.org_kind = 'club' and p.club_id = c.org_id) or (c.org_kind = 'province' and cl.province_id = c.org_id)
           or (c.org_kind = 'wing' and pv.wing_id = c.org_id))
  ), ins as (
    insert into public.camp_participant (camp_id, player_id)
    select p_camp, player_id from chosen
    on conflict (camp_id, player_id) do nothing
    returning player_id
  ), n as (
    insert into public.notification (user_id, kind, payload)
    select distinct x.u, 'camp_invite', jsonb_build_object('camp_id', c.id, 'event', c.title, 'date', c.starts_on, 'player', p.first_name)
    from ins join public.player p on p.id = ins.player_id
    cross join lateral (select p.user_id u union select pc.parent_id from public.parent_child pc where pc.player_id = p.id) x
    where x.u is not null
    returning 1
  )
  select count(*) into v_n from ins;
  return v_n;
end;
$$;

-- The player (or a parent) registers or declines; full camps put new registrations on the waiting list.
create function public.answer_camp(p_camp uuid, p_player uuid, p_yes boolean, p_note text) returns text
language plpgsql security definer set search_path = public as $$
declare
  c public.camp;
  v_status text;
begin
  select * into c from public.camp where id = p_camp;
  if not found or not public.speaks_for_player(p_player) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.camp_participant where camp_id = p_camp and player_id = p_player)
     and not (c.org_kind = 'club' and c.open_to_club and exists (select 1 from public.player where id = p_player and club_id = c.org_id)) then
    raise exception 'not invited' using errcode = '42501';
  end if;
  if p_yes and c.deadline is not null and c.deadline < (now() at time zone 'Europe/Brussels')::date then
    raise exception 'closed' using errcode = '22023';
  end if;
  v_status := case when not p_yes then 'declined'
                   when c.max_participants is not null and (select count(*) from public.camp_participant
                        where camp_id = p_camp and status = 'registered' and player_id <> p_player) >= c.max_participants then 'waitlist'
                   else 'registered' end;
  insert into public.camp_participant (camp_id, player_id, status, note)
  values (p_camp, p_player, v_status, nullif(trim(coalesce(p_note, '')), ''))
  on conflict (camp_id, player_id) do update
  set status = excluded.status, note = coalesce(excluded.note, camp_participant.note), updated_at = now();
  return v_status;
end;
$$;

-- Camps for me and my children (invited, registered, or open to my club).
create function public.my_camps()
returns table (camp_id uuid, title text, details text, starts_on date, ends_on date, location text, price_cents integer,
               deadline date, organiser text, player_id uuid, player text, status text, reference text, paid_at date,
               iban text, account_name text)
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
         coalesce(c.iban, fi.iban), coalesce(c.account_name, fi.account_name)
  from public.camp c
  left join public.club_finance fi on c.org_kind = 'club' and fi.club_id = c.org_id
  join mine m on exists (select 1 from public.camp_participant x where x.camp_id = c.id and x.player_id = m.id)
              or (c.org_kind = 'club' and c.open_to_club and c.org_id = m.club_id)
  left join public.camp_participant cp on cp.camp_id = c.id and cp.player_id = m.id
  where c.ends_on >= (now() at time zone 'Europe/Brussels')::date - 30
  order by c.starts_on, m.name
$$;

-- Participants of a camp, for its organiser (who may not read players of other clubs directly).
create function public.camp_participants(p_camp uuid)
returns table (player_id uuid, name text, club text, ranking text, status text, note text, reference text, paid_at date, updated_at timestamptz)
language sql stable security definer set search_path = public as $$
  select cp.player_id, p.first_name || ' ' || p.last_name, cl.name, p.ranking, cp.status, cp.note, cp.reference, cp.paid_at, cp.updated_at
  from public.camp_participant cp join public.player p on p.id = cp.player_id left join public.club cl on cl.id = p.club_id
  where cp.camp_id = p_camp and public.camp_manager(p_camp)
  order by array_position(array['registered', 'waitlist', 'invited', 'declined', 'cancelled'], cp.status), p.last_name, p.first_name
$$;

-- Players an organiser may invite one by one, found by name (club, province or wing members).
create function public.camp_player_search(p_camp uuid, p_query text)
returns table (player_id uuid, name text, club text, ranking text)
language sql stable security definer set search_path = public as $$
  select p.id, p.first_name || ' ' || p.last_name, cl.name, p.ranking
  from public.camp c
  join public.player p on p.active and p.deleted_at is null
  join public.club cl on cl.id = p.club_id
  join public.province pv on pv.id = cl.province_id
  where c.id = p_camp and public.camp_manager(p_camp) and char_length(trim(p_query)) >= 2
    and ((c.org_kind = 'club' and p.club_id = c.org_id) or (c.org_kind = 'province' and cl.province_id = c.org_id)
         or (c.org_kind = 'wing' and pv.wing_id = c.org_id))
    and (p.first_name || ' ' || p.last_name) ilike '%' || replace(replace(trim(p_query), '%', ''), '_', '') || '%'
    and not exists (select 1 from public.camp_participant x where x.camp_id = c.id and x.player_id = p.id)
  order by p.last_name, p.first_name
  limit 30
$$;

-- --- Criminal-record extracts (model 2) of trainers --------------------------------------
-- Only the date it was seen is kept, never the document itself.
create function public.can_check_integrity(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.club_admin(p_club) or public.has_club_function(p_club, array['integrity_officer'])
$$;
revoke execute on function public.can_check_integrity(uuid) from public, anon;
grant execute on function public.can_check_integrity(uuid) to authenticated;

create table public.trainer_certificate (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  user_id uuid not null references public.profile (id) on delete cascade,
  issued_on date not null,
  checked_by uuid references public.profile (id) on delete set null default auth.uid(),
  checked_at timestamptz not null default now(),
  note text check (char_length(note) <= 300)
);
create index trainer_certificate_idx on public.trainer_certificate (club_id, user_id, issued_on desc);
create index trainer_certificate_user_idx on public.trainer_certificate (user_id);
alter table public.trainer_certificate enable row level security;
create policy trainer_certificate_read on public.trainer_certificate for select to authenticated
  using (public.can_check_integrity(club_id) or user_id = (select auth.uid()));
create policy trainer_certificate_write on public.trainer_certificate for all to authenticated
  using (public.can_check_integrity(club_id)) with check (public.can_check_integrity(club_id));
grant select, insert, update, delete on public.trainer_certificate to authenticated;

-- Everyone who works with players in the club: trainers, coaches, sparring, group trainers.
create function public.club_staff(p_club uuid) returns table (user_id uuid, name text, roles text[], last_issued date)
language sql stable security definer set search_path = public as $$
  select s.u, coalesce(nullif(trim(pr.full_name), ''), pr.email), array_agg(distinct s.r order by s.r),
         (select max(tc.issued_on) from public.trainer_certificate tc where tc.club_id = p_club and tc.user_id = s.u)
  from (select ra.user_id u, ra.role::text r from public.role_assignment ra
        where ra.club_id = p_club and ra.role in ('head_trainer', 'trainer', 'coach', 'sparring') and public.in_range(ra.valid_from, ra.valid_to)
        union
        select gt.user_id, 'trainer' from public.group_trainer gt join public.training_group g on g.id = gt.group_id
        join public.season se on se.id = g.season_id and se.is_current
        where g.club_id = p_club and public.in_range(gt.valid_from, gt.valid_to)) s
  join public.profile pr on pr.id = s.u
  where public.can_check_integrity(p_club)
  group by s.u, pr.full_name, pr.email
  order by 2
$$;

-- --- Surveys -----------------------------------------------------------------------------------
create table public.survey (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 150),
  intro text check (char_length(intro) <= 2000),
  questions jsonb not null check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) between 1 and 30),
  tag_ids uuid[] not null default '{}',
  anonymous boolean not null default true,
  open_until date,
  sent_at timestamptz,
  created_by uuid references public.profile (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index survey_club_idx on public.survey (club_id, created_at desc);
create table public.survey_invite (
  survey_id uuid not null references public.survey (id) on delete cascade,
  user_id uuid not null references public.profile (id) on delete cascade,
  answered boolean not null default false,
  primary key (survey_id, user_id)
);
create index survey_invite_user_idx on public.survey_invite (user_id);
create table public.survey_answer (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null references public.survey (id) on delete cascade,
  user_id uuid references public.profile (id) on delete set null,      -- null when anonymous
  answers jsonb not null,
  created_at timestamptz not null default now()
);
create index survey_answer_idx on public.survey_answer (survey_id);
create index survey_answer_user_idx on public.survey_answer (user_id);
create function public.survey_admin(p_survey uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.survey s where s.id = p_survey and public.club_admin(s.club_id))
$$;
create function public.survey_for_me(p_survey uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.survey_invite i where i.survey_id = p_survey and i.user_id = auth.uid())
$$;
alter table public.survey enable row level security;
alter table public.survey_invite enable row level security;
alter table public.survey_answer enable row level security;
create policy survey_read on public.survey for select to authenticated
  using (public.club_admin(club_id)
         or (sent_at is not null and public.survey_for_me(id)));
create policy survey_write on public.survey for all to authenticated
  using (public.club_admin(club_id) and sent_at is null) with check (public.club_admin(club_id));
create policy survey_invite_read on public.survey_invite for select to authenticated
  using (user_id = (select auth.uid()) or public.survey_admin(survey_id));
create policy survey_answer_read on public.survey_answer for select to authenticated
  using (public.survey_admin(survey_id));
grant select, insert, update, delete on public.survey to authenticated;
grant select on public.survey_invite, public.survey_answer to authenticated;

create function public.send_survey(p_survey uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  s public.survey;
  v_n integer;
begin
  select * into s from public.survey where id = p_survey;
  if not found or not public.club_admin(s.club_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if s.sent_at is not null then raise exception 'already sent' using errcode = '23505'; end if;
  insert into public.survey_invite (survey_id, user_id)
  select distinct p_survey, x.u from public.player p
  cross join lateral (select p.user_id u union select pc.parent_id from public.parent_child pc where pc.player_id = p.id) x
  where p.club_id = s.club_id and p.active and p.deleted_at is null and x.u is not null
    and (cardinality(s.tag_ids) = 0 or exists (select 1 from public.player_tag pt where pt.player_id = p.id and pt.tag_id = any (s.tag_ids)));
  get diagnostics v_n = row_count;
  update public.survey set sent_at = now() where id = p_survey;
  insert into public.notification (user_id, kind, payload)
  select i.user_id, 'survey', jsonb_build_object('survey_id', s.id, 'event', s.title, 'club', (select name from public.club where id = s.club_id))
  from public.survey_invite i where i.survey_id = p_survey;
  return v_n;
end;
$$;

create function public.answer_survey(p_survey uuid, p_answers jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  s public.survey;
begin
  select * into s from public.survey where id = p_survey;
  if not found or not exists (select 1 from public.survey_invite where survey_id = p_survey and user_id = auth.uid() and not answered) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if s.open_until is not null and s.open_until < (now() at time zone 'Europe/Brussels')::date then
    raise exception 'closed' using errcode = '22023';
  end if;
  if jsonb_typeof(p_answers) <> 'array' or length(p_answers::text) > 20000 then
    raise exception 'bad answers' using errcode = '22023';
  end if;
  insert into public.survey_answer (survey_id, user_id, answers)
  values (p_survey, case when s.anonymous then null else auth.uid() end, p_answers);
  update public.survey_invite set answered = true where survey_id = p_survey and user_id = auth.uid();
end;
$$;

-- --- Clothing orders -------------------------------------------------------------------------
create table public.apparel_project (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 150),
  details text check (char_length(details) <= 2000),
  open_until date,
  open boolean not null default true,
  created_at timestamptz not null default now()
);
create table public.apparel_item (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.apparel_project (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  price_cents integer not null check (price_cents between 0 and 1000000),
  sizes text[] not null default '{}',
  sort integer not null default 0
);
create index apparel_item_project_idx on public.apparel_item (project_id);
create table public.apparel_order (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.apparel_project (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  ordered_by uuid references public.profile (id) on delete set null default auth.uid(),
  total_cents integer not null default 0,
  reference text not null unique default public.structured_message(nextval('public.payment_reference_seq')),
  paid_at date,
  delivered_at date,
  created_at timestamptz not null default now(),
  unique (project_id, player_id)
);
create index apparel_order_player_idx on public.apparel_order (player_id);
create table public.apparel_order_line (
  order_id uuid not null references public.apparel_order (id) on delete cascade,
  item_id uuid not null references public.apparel_item (id) on delete restrict,
  size text not null default '' check (char_length(size) <= 20),
  quantity integer not null check (quantity between 1 and 50),
  print_text text check (char_length(print_text) <= 30),
  primary key (order_id, item_id, size)
);
create index apparel_order_line_item_idx on public.apparel_order_line (item_id);
alter table public.apparel_project enable row level security;
alter table public.apparel_item enable row level security;
alter table public.apparel_order enable row level security;
alter table public.apparel_order_line enable row level security;
create policy apparel_project_read on public.apparel_project for select to authenticated using (public.in_club(club_id));
create policy apparel_project_write on public.apparel_project for all to authenticated
  using (public.club_admin(club_id)) with check (public.club_admin(club_id));
create policy apparel_item_read on public.apparel_item for select to authenticated
  using (exists (select 1 from public.apparel_project p where p.id = project_id and public.in_club(p.club_id)));
create policy apparel_item_write on public.apparel_item for all to authenticated
  using (exists (select 1 from public.apparel_project p where p.id = project_id and public.club_admin(p.club_id)))
  with check (exists (select 1 from public.apparel_project p where p.id = project_id and public.club_admin(p.club_id)));
create policy apparel_order_read on public.apparel_order for select to authenticated
  using (public.speaks_for_player(player_id)
         or exists (select 1 from public.apparel_project p where p.id = project_id and public.club_admin(p.club_id)));
create policy apparel_order_manage on public.apparel_order for update to authenticated
  using (exists (select 1 from public.apparel_project p where p.id = project_id and public.club_admin(p.club_id)))
  with check (exists (select 1 from public.apparel_project p where p.id = project_id and public.club_admin(p.club_id)));
create policy apparel_order_line_read on public.apparel_order_line for select to authenticated
  using (exists (select 1 from public.apparel_order o where o.id = order_id));
grant select, insert, update, delete on public.apparel_project, public.apparel_item to authenticated;
grant select, update on public.apparel_order to authenticated;
grant select on public.apparel_order_line to authenticated;

-- Place (or replace) the order of one player: lines [{item, size, quantity, print}].
create function public.place_apparel_order(p_project uuid, p_player uuid, p_lines jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  pr public.apparel_project;
  v_id uuid;
begin
  select * into pr from public.apparel_project where id = p_project;
  if not found or not pr.open or (pr.open_until is not null and pr.open_until < (now() at time zone 'Europe/Brussels')::date) then
    raise exception 'closed' using errcode = '22023';
  end if;
  if not public.speaks_for_player(p_player) or not exists (select 1 from public.player where id = p_player and club_id = pr.club_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if exists (select 1 from public.apparel_order where project_id = p_project and player_id = p_player and paid_at is not null) then
    raise exception 'paid' using errcode = '23505';
  end if;
  insert into public.apparel_order (project_id, player_id) values (p_project, p_player)
  on conflict (project_id, player_id) do update set ordered_by = auth.uid()
  returning id into v_id;
  delete from public.apparel_order_line where order_id = v_id;
  insert into public.apparel_order_line (order_id, item_id, size, quantity, print_text)
  select v_id, i.id, coalesce(x ->> 'size', ''), (x ->> 'quantity')::int, nullif(trim(coalesce(x ->> 'print', '')), '')
  from jsonb_array_elements(p_lines) x
  join public.apparel_item i on i.id = (x ->> 'item')::uuid and i.project_id = p_project
  where (x ->> 'quantity')::int between 1 and 50
  on conflict (order_id, item_id, size) do update set quantity = excluded.quantity;
  update public.apparel_order o
  set total_cents = coalesce((select sum(l.quantity * i.price_cents) from public.apparel_order_line l
                              join public.apparel_item i on i.id = l.item_id where l.order_id = v_id), 0)
  where o.id = v_id;
  if not exists (select 1 from public.apparel_order_line where order_id = v_id) then
    delete from public.apparel_order where id = v_id;
    return null;
  end if;
  return v_id;
end;
$$;

-- The club's bank account, for members who pay a clothing order.
create function public.club_bank(p_club uuid) returns table (iban text, account_name text)
language sql stable security definer set search_path = public as $$
  select fi.iban, coalesce(fi.account_name, c.name) from public.club c left join public.club_finance fi on fi.club_id = c.id
  where c.id = p_club and public.in_club(p_club)
$$;

-- --- Bank import also matches camp fees and clothing orders -------------------------------------
create or replace function public.import_bank_lines(p_type text, p_org uuid, p_lines jsonb) returns jsonb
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
    continue when v_digits is null or l.a < 0;
    if p_type = 'club' then
      select m.id, p.first_name || ' ' || p.last_name who into v_fee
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

do $$
declare f text;
begin
  foreach f in array array['my_camp_orgs()', 'invite_to_camp(uuid, uuid[], uuid[])', 'answer_camp(uuid, uuid, boolean, text)', 'my_camps()',
                           'club_staff(uuid)', 'send_survey(uuid)', 'answer_survey(uuid, jsonb)',
                           'place_apparel_order(uuid, uuid, jsonb)', 'camp_manager(uuid)', 'camp_for_me(uuid)',
                           'survey_admin(uuid)', 'survey_for_me(uuid)', 'club_bank(uuid)', 'camp_participants(uuid)',
                           'camp_player_search(uuid, text)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

create or replace function public.default_email(p_kind text) returns boolean
language sql immutable as $$
  select p_kind in ('consent_requested', 'consent_expiring', 'join_request', 'join_approved',
                    'erasure_requested', 'selected', 'training_cancelled', 'training_planned', 'app_error',
                    'club_manager_request', 'club_manager_approved', 'club_manager_rejected', 'monthly_report',
                    'volunteer_call', 'volunteer_reminder', 'lineup_published', 'board_meeting', 'expense_claim',
                    'weekdigest', 'member_application', 'club_mailing', 'camp_invite', 'survey')
$$;

notify pgrst, 'reload schema';
