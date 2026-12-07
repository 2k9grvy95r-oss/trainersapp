-- Club package 2 "Leden" (Nico, 2026-12-07: build what Ledenbeheer has): free-play sessions
-- (speelmomenten) with sign-up and attendance, online sign-up of new members with a waiting
-- list, tags on players, and mail campaigns to (a part of) the members.
-- Managed by whoever runs the club's administration: org_can_admin('club', club).

create function public.club_admin(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.org_can_admin('club', p_club)
$$;
revoke execute on function public.club_admin(uuid) from public, anon;
grant execute on function public.club_admin(uuid) to authenticated;

-- --- Speelmomenten ---------------------------------------------------------------------------
create table public.club_playtime (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  weekday smallint not null check (weekday between 1 and 7),          -- ISO, 1 = Monday
  start_time time not null,
  end_time time not null,
  location text check (char_length(location) <= 200),
  capacity smallint check (capacity between 1 and 500),
  responsible_id uuid references public.profile (id) on delete set null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index club_playtime_club_idx on public.club_playtime (club_id);
create index club_playtime_responsible_idx on public.club_playtime (responsible_id);
alter table public.club_playtime enable row level security;
create policy club_playtime_select on public.club_playtime for select to authenticated using (public.in_club(club_id));
create policy club_playtime_write on public.club_playtime for all to authenticated
  using (public.club_admin(club_id)) with check (public.club_admin(club_id));
grant select, insert, update, delete on public.club_playtime to authenticated;

create table public.playtime_attendance (
  playtime_id uuid not null references public.club_playtime (id) on delete cascade,
  date date not null,
  player_id uuid not null references public.player (id) on delete cascade,
  signed_up boolean not null default true,
  present boolean,
  updated_at timestamptz not null default now(),
  primary key (playtime_id, date, player_id)
);
create index playtime_attendance_player_idx on public.playtime_attendance (player_id);
alter table public.playtime_attendance enable row level security;
create policy playtime_attendance_select on public.playtime_attendance for select to authenticated
  using (exists (select 1 from public.club_playtime pt where pt.id = playtime_id
                 and (public.in_club(pt.club_id))));
grant select on public.playtime_attendance to authenticated;

-- A member signs up (or off) for one date; the capacity is respected.
create function public.playtime_sign_up(p_playtime uuid, p_date date, p_player uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  pt public.club_playtime;
begin
  select * into pt from public.club_playtime where id = p_playtime and active;
  if not found then raise exception 'no playtime' using errcode = 'P0002'; end if;
  if not public.speaks_for_player(p_player)
     or not exists (select 1 from public.player where id = p_player and club_id = pt.club_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if extract(isodow from p_date) <> pt.weekday or p_date < (now() at time zone 'Europe/Brussels')::date then
    raise exception 'bad date' using errcode = '22023';
  end if;
  if p_on then
    if pt.capacity is not null and (select count(*) from public.playtime_attendance
                                    where playtime_id = p_playtime and date = p_date and signed_up and player_id <> p_player) >= pt.capacity then
      raise exception 'full' using errcode = '23P01';
    end if;
    insert into public.playtime_attendance (playtime_id, date, player_id, signed_up)
    values (p_playtime, p_date, p_player, true)
    on conflict (playtime_id, date, player_id) do update set signed_up = true, updated_at = now();
  else
    update public.playtime_attendance set signed_up = false, updated_at = now()
    where playtime_id = p_playtime and date = p_date and player_id = p_player;
  end if;
end;
$$;

-- The responsible (or the club administration) ticks who was there.
create function public.playtime_mark_present(p_playtime uuid, p_date date, p_players uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare
  pt public.club_playtime;
  v_n integer;
begin
  select * into pt from public.club_playtime where id = p_playtime;
  if not found or not (pt.responsible_id = auth.uid() or public.club_admin(pt.club_id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.playtime_attendance set present = false, updated_at = now()
  where playtime_id = p_playtime and date = p_date and not (player_id = any (p_players));
  insert into public.playtime_attendance (playtime_id, date, player_id, signed_up, present)
  select p_playtime, p_date, p.id, false, true from public.player p
  where p.id = any (p_players) and p.club_id = pt.club_id
  on conflict (playtime_id, date, player_id) do update set present = true, updated_at = now();
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- --- Online sign-up of new members and the waiting list -----------------------------------
create table public.club_signup (
  club_id uuid primary key references public.club (id) on delete cascade,
  token text not null unique default encode(gen_random_bytes(12), 'hex'),
  open boolean not null default false,
  intro text check (char_length(intro) <= 2000)
);
alter table public.club_signup enable row level security;
create policy club_signup_select on public.club_signup for select to authenticated using (public.club_admin(club_id));
create policy club_signup_write on public.club_signup for all to authenticated
  using (public.club_admin(club_id)) with check (public.club_admin(club_id));
grant select, insert, update on public.club_signup to authenticated;

create table public.member_application (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  first_name text not null check (char_length(first_name) between 1 and 80),
  last_name text not null check (char_length(last_name) between 1 and 80),
  birth_year smallint check (birth_year between 1900 and 2100),
  email text not null check (char_length(email) between 3 and 200 and email like '%@%'),
  phone text check (char_length(phone) <= 40),
  wish text check (char_length(wish) <= 1000),
  status text not null default 'new' check (status in ('new', 'waitlist', 'invited', 'accepted', 'rejected')),
  staff_note text check (char_length(staff_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index member_application_club_idx on public.member_application (club_id, status, created_at);
alter table public.member_application enable row level security;
create policy member_application_select on public.member_application for select to authenticated using (public.club_admin(club_id));
create policy member_application_update on public.member_application for update to authenticated
  using (public.club_admin(club_id)) with check (public.club_admin(club_id));
create policy member_application_delete on public.member_application for delete to authenticated using (public.club_admin(club_id));
grant select, update, delete on public.member_application to authenticated;

-- The public form: name of the club and its intro text, only while sign-up is open.
create function public.signup_form(p_token text) returns table (club text, intro text)
language sql stable security definer set search_path = public as $$
  select c.name, s.intro from public.club_signup s join public.club c on c.id = s.club_id
  where s.token = p_token and s.open
$$;

create function public.submit_member_application(p_token text, p_first text, p_last text, p_birth_year integer,
                                                 p_email text, p_phone text, p_wish text) returns void
language plpgsql security definer set search_path = public as $$
declare
  s public.club_signup;
begin
  select * into s from public.club_signup where token = p_token and open;
  if not found then raise exception 'closed' using errcode = 'P0002'; end if;
  -- Simple flood guard: at most 20 applications per club per hour.
  if (select count(*) from public.member_application where club_id = s.club_id and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'too many' using errcode = '54000';
  end if;
  insert into public.member_application (club_id, first_name, last_name, birth_year, email, phone, wish)
  values (s.club_id, trim(p_first), trim(p_last), p_birth_year, lower(trim(p_email)), nullif(trim(coalesce(p_phone, '')), ''),
          nullif(trim(coalesce(p_wish, '')), ''));
  insert into public.notification (user_id, kind, payload)
  select distinct u.user_id, 'member_application',
         jsonb_build_object('club_id', s.club_id, 'club', (select name from public.club where id = s.club_id),
                            'player', trim(p_first) || ' ' || trim(p_last))
  from (select ra.user_id from public.role_assignment ra
        where ra.club_id = s.club_id and ra.role = 'club_manager' and public.in_range(ra.valid_from, ra.valid_to)
        union
        select cf.user_id from public.club_function cf
        where cf.club_id = s.club_id and cf.function in ('chair', 'secretary') and public.in_range(cf.valid_from, cf.valid_to)) u;
end;
$$;
grant execute on function public.signup_form(text) to anon, authenticated;
grant execute on function public.submit_member_application(text, text, text, integer, text, text, text) to anon, authenticated;

-- GDPR: applications that were handled are kept one year, then removed (nightly job below).
create function public.purge_member_applications() returns integer
language sql security definer set search_path = public as $$
  with d as (delete from public.member_application
             where status in ('accepted', 'rejected') and updated_at < now() - interval '1 year' returning 1)
  select count(*)::int from d
$$;
revoke execute on function public.purge_member_applications() from public, anon, authenticated;

-- --- Tags ------------------------------------------------------------------------------------
create table public.club_tag (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  unique (club_id, name)
);
create table public.player_tag (
  tag_id uuid not null references public.club_tag (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  primary key (tag_id, player_id)
);
create index player_tag_player_idx on public.player_tag (player_id);
alter table public.club_tag enable row level security;
alter table public.player_tag enable row level security;
create policy club_tag_select on public.club_tag for select to authenticated using (public.club_admin(club_id));
create policy club_tag_write on public.club_tag for all to authenticated
  using (public.club_admin(club_id)) with check (public.club_admin(club_id));
create policy player_tag_select on public.player_tag for select to authenticated
  using (exists (select 1 from public.club_tag t where t.id = tag_id and public.club_admin(t.club_id)));
create policy player_tag_write on public.player_tag for all to authenticated
  using (exists (select 1 from public.club_tag t where t.id = tag_id and public.club_admin(t.club_id)))
  with check (exists (select 1 from public.club_tag t join public.player p on p.club_id = t.club_id
                      where t.id = tag_id and p.id = player_id and public.club_admin(t.club_id)));
grant select, insert, update, delete on public.club_tag, public.player_tag to authenticated;

-- --- Mail campaigns -------------------------------------------------------------------------
create table public.club_mailing (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  subject text not null check (char_length(subject) between 1 and 150),
  body text not null check (char_length(body) between 1 and 10000),
  tag_ids uuid[] not null default '{}',              -- empty = all members
  with_parents boolean not null default true,
  created_by uuid references public.profile (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  recipients integer
);
create index club_mailing_club_idx on public.club_mailing (club_id, created_at desc);
create table public.club_mailing_recipient (
  mailing_id uuid not null references public.club_mailing (id) on delete cascade,
  user_id uuid not null references public.profile (id) on delete cascade,
  primary key (mailing_id, user_id)
);
create index club_mailing_recipient_user_idx on public.club_mailing_recipient (user_id);
alter table public.club_mailing enable row level security;
alter table public.club_mailing_recipient enable row level security;
create policy club_mailing_select on public.club_mailing for select to authenticated
  using (public.club_admin(club_id)
         or (sent_at is not null and exists (select 1 from public.club_mailing_recipient r
                                             where r.mailing_id = id and r.user_id = (select auth.uid()))));
create policy club_mailing_write on public.club_mailing for all to authenticated
  using (public.club_admin(club_id) and sent_at is null) with check (public.club_admin(club_id) and sent_at is null);
create policy club_mailing_recipient_select on public.club_mailing_recipient for select to authenticated
  using (user_id = (select auth.uid()));
grant select, insert, update, delete on public.club_mailing to authenticated;
grant select on public.club_mailing_recipient to authenticated;

create function public.send_club_mailing(p_mailing uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  m public.club_mailing;
  v_n integer;
begin
  select * into m from public.club_mailing where id = p_mailing;
  if not found or not public.club_admin(m.club_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if m.sent_at is not null then raise exception 'already sent' using errcode = '23505'; end if;
  insert into public.club_mailing_recipient (mailing_id, user_id)
  select distinct p_mailing, x.u
  from public.player p
  cross join lateral (select p.user_id u
                      union select pc.parent_id from public.parent_child pc where m.with_parents and pc.player_id = p.id) x
  where p.club_id = m.club_id and p.active and p.deleted_at is null and x.u is not null
    and (cardinality(m.tag_ids) = 0 or exists (select 1 from public.player_tag pt where pt.player_id = p.id and pt.tag_id = any (m.tag_ids)));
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

do $$
declare f text;
begin
  foreach f in array array['playtime_sign_up(uuid, date, uuid, boolean)', 'playtime_mark_present(uuid, date, uuid[])',
                           'send_club_mailing(uuid)'] loop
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
                    'weekdigest', 'member_application', 'club_mailing')
$$;

-- Nightly clean-up with the other GDPR jobs, when pg_cron is there.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('member-applications-purge', '30 2 * * *', 'select public.purge_member_applications()');
  end if;
end $$;

notify pgrst, 'reload schema';
