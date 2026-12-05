-- Club section, phase 4: the board. Meetings with agenda, minutes and attendance, an action
-- list, the 12-month clock (fixed year calendar) and documents. Works for a club and for the
-- VTTL/AFTT wings and the KBTTB federation (org_type/org_id, see 20261205224000_club_finance.sql).
-- Club documents stay in the club's own storage (links). Wings and the federation can upload
-- their regulations; those are readable for everybody who is logged in.

create table public.board_meeting (
  id uuid primary key default gen_random_uuid(),
  org_type text not null check (org_type in ('club', 'wing', 'federation')),
  org_id uuid not null,
  title text not null check (char_length(title) between 1 and 160),
  meeting_date date not null,
  start_time time,
  location text check (char_length(location) <= 200),
  kind text not null default 'board' check (kind in ('board', 'general_assembly', 'other')),
  notes text check (char_length(notes) <= 20000),      -- general minutes
  minutes_approved boolean not null default false,
  invited_at timestamptz,
  created_by uuid references public.profile (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.board_meeting (org_type, org_id, meeting_date);

create table public.board_agenda_item (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.board_meeting (id) on delete cascade,
  sort integer not null default 0,
  title text not null check (char_length(title) between 1 and 300),
  presenter text check (char_length(presenter) <= 120),
  decision text check (char_length(decision) <= 5000)
);
create index on public.board_agenda_item (meeting_id, sort);

create table public.board_attendance (
  meeting_id uuid not null references public.board_meeting (id) on delete cascade,
  user_id uuid not null references public.profile (id) on delete cascade,
  status text not null check (status in ('present', 'excused', 'absent')),
  primary key (meeting_id, user_id)
);

create table public.board_action (
  id uuid primary key default gen_random_uuid(),
  org_type text not null check (org_type in ('club', 'wing', 'federation')),
  org_id uuid not null,
  meeting_id uuid references public.board_meeting (id) on delete set null,
  title text not null check (char_length(title) between 1 and 300),
  owner text check (char_length(owner) <= 120),
  due_date date,
  status text not null default 'open' check (status in ('open', 'busy', 'done')),
  note text check (char_length(note) <= 1000),
  created_at timestamptz not null default now()
);
create index on public.board_action (org_type, org_id, status);

-- The 12-month clock: recurring tasks per month (same every year).
create table public.board_calendar_item (
  id uuid primary key default gen_random_uuid(),
  org_type text not null check (org_type in ('club', 'wing', 'federation')),
  org_id uuid not null,
  month smallint not null check (month between 1 and 12),
  title text not null check (char_length(title) between 1 and 300),
  owner text check (char_length(owner) <= 120),
  sort integer not null default 0
);
create index on public.board_calendar_item (org_type, org_id, month);

create table public.board_document (
  id uuid primary key default gen_random_uuid(),
  org_type text not null check (org_type in ('club', 'wing', 'federation')),
  org_id uuid not null,
  title text not null check (char_length(title) between 1 and 200),
  category text not null default 'other' check (category in ('regulation', 'statutes', 'minutes', 'policy', 'form', 'other')),
  url text check (url ~ '^https?://'),
  storage_path text,
  visibility text not null default 'board' check (visibility in ('board', 'members', 'everyone')),
  created_by uuid references public.profile (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  check (url is not null or storage_path is not null),
  check (visibility <> 'everyone' or org_type <> 'club')
);
create index on public.board_document (org_type, org_id);

alter table public.board_meeting enable row level security;
alter table public.board_agenda_item enable row level security;
alter table public.board_attendance enable row level security;
alter table public.board_action enable row level security;
alter table public.board_calendar_item enable row level security;
alter table public.board_document enable row level security;

create policy board_meeting_read on public.board_meeting for select to authenticated using (public.org_is_board(org_type, org_id));
create policy board_meeting_write on public.board_meeting for all to authenticated
  using (public.org_can_admin(org_type, org_id)) with check (public.org_can_admin(org_type, org_id));
create policy board_agenda_item_read on public.board_agenda_item for select to authenticated
  using (exists (select 1 from public.board_meeting m where m.id = meeting_id and public.org_is_board(m.org_type, m.org_id)));
create policy board_agenda_item_write on public.board_agenda_item for all to authenticated
  using (exists (select 1 from public.board_meeting m where m.id = meeting_id and public.org_can_admin(m.org_type, m.org_id)))
  with check (exists (select 1 from public.board_meeting m where m.id = meeting_id and public.org_can_admin(m.org_type, m.org_id)));
create policy board_attendance_read on public.board_attendance for select to authenticated
  using (exists (select 1 from public.board_meeting m where m.id = meeting_id and public.org_is_board(m.org_type, m.org_id)));
create policy board_attendance_write on public.board_attendance for all to authenticated
  using (exists (select 1 from public.board_meeting m where m.id = meeting_id and public.org_can_admin(m.org_type, m.org_id)))
  with check (exists (select 1 from public.board_meeting m where m.id = meeting_id and public.org_can_admin(m.org_type, m.org_id)));
-- Every board member may update the action list (tick off their own actions).
create policy board_action_read on public.board_action for select to authenticated using (public.org_is_board(org_type, org_id));
create policy board_action_write on public.board_action for all to authenticated
  using (public.org_is_board(org_type, org_id)) with check (public.org_is_board(org_type, org_id));
create policy board_calendar_item_read on public.board_calendar_item for select to authenticated using (public.org_is_board(org_type, org_id));
create policy board_calendar_item_write on public.board_calendar_item for all to authenticated
  using (public.org_can_admin(org_type, org_id)) with check (public.org_can_admin(org_type, org_id));
create policy board_document_read on public.board_document for select to authenticated
  using (visibility = 'everyone'
         or (visibility = 'members' and public.org_is_member(org_type, org_id))
         or public.org_is_board(org_type, org_id));
create policy board_document_write on public.board_document for all to authenticated
  using (public.org_can_admin(org_type, org_id)) with check (public.org_can_admin(org_type, org_id));
grant select, insert, update, delete on public.board_meeting, public.board_agenda_item, public.board_attendance,
  public.board_action, public.board_calendar_item, public.board_document to authenticated;

-- Board members of an organisation (users): club function holders on the board, or wing/federation functions.
create function public.org_board_users(p_type text, p_org uuid) returns table (user_id uuid, name text, function text)
language sql stable security definer set search_path = public as $$
  select distinct on (f.user_id) f.user_id, coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)), f.function
  from public.club_function f join public.profile p on p.id = f.user_id
  where p_type = 'club' and f.club_id = p_org and f.function in ('chair', 'secretary', 'treasurer', 'board_member')
    and public.in_range(f.valid_from, f.valid_to) and public.org_is_board(p_type, p_org)
  union all
  select distinct on (f.user_id) f.user_id, coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)), f.function
  from public.org_function f join public.profile p on p.id = f.user_id
  where f.org_type = p_type and f.org_id = p_org and public.in_range(f.valid_from, f.valid_to) and public.org_is_board(p_type, p_org)
$$;
revoke execute on function public.org_board_users(text, uuid) from public, anon;
grant execute on function public.org_board_users(text, uuid) to authenticated;

-- Send the invitation with the agenda to every board member (notification + e-mail if wanted).
create function public.invite_board_meeting(p_meeting uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  m public.board_meeting;
  v_n integer;
begin
  select * into m from public.board_meeting where id = p_meeting;
  if not found or not public.org_can_admin(m.org_type, m.org_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.notification (user_id, kind, payload)
  select b.user_id, 'board_meeting',
         jsonb_build_object('meeting_id', m.id, 'event', m.title, 'date', m.meeting_date,
                            'time', coalesce(to_char(m.start_time, 'HH24:MI'), ''), 'club', public.org_name(m.org_type, m.org_id),
                            'org_type', m.org_type, 'org_id', m.org_id)
  from public.org_board_users(m.org_type, m.org_id) b;
  get diagnostics v_n = row_count;
  update public.board_meeting set invited_at = now() where id = p_meeting;
  return v_n;
end;
$$;
revoke execute on function public.invite_board_meeting(uuid) from public, anon;
grant execute on function public.invite_board_meeting(uuid) to authenticated;

-- Regulations and other documents that wings and the federation publish for everybody.
create function public.public_documents()
returns table (id uuid, org text, title text, category text, url text, storage_path text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select d.id, public.org_name(d.org_type, d.org_id), d.title, d.category, d.url, d.storage_path, d.created_at
  from public.board_document d
  where d.visibility = 'everyone'
  order by 2, d.category, d.title
$$;
revoke execute on function public.public_documents() from public, anon;
grant execute on function public.public_documents() to authenticated;

-- Uploaded regulations: public bucket, path "<org_type>/<org_id>/<file>", written by the board admins.
insert into storage.buckets (id, name, public) values ('regulations', 'regulations', true)
on conflict (id) do nothing;
create policy regulations_read on storage.objects for select using (bucket_id = 'regulations');
create policy regulations_write on storage.objects for insert to authenticated
  with check (bucket_id = 'regulations'
              and split_part(name, '/', 1) in ('wing', 'federation')
              and split_part(name, '/', 2) ~ '^[0-9a-f-]{36}$'
              and public.org_can_admin(split_part(name, '/', 1), split_part(name, '/', 2)::uuid));
create policy regulations_delete on storage.objects for delete to authenticated
  using (bucket_id = 'regulations'
         and split_part(name, '/', 1) in ('wing', 'federation')
         and split_part(name, '/', 2) ~ '^[0-9a-f-]{36}$'
         and public.org_can_admin(split_part(name, '/', 1), split_part(name, '/', 2)::uuid));

-- TTC Sint-Truiden only: its own 12-month clock (from the club's quality handbook, section 9.4).
do $$
declare
  v_club uuid;
begin
  select id into v_club from public.club
  where name ilike '%sint-truiden%' or name ilike '%st.-truiden%' or name ilike '%st-truiden%' or name ilike '%st truiden%'
  order by (name ilike '%ttc%' or name ilike '%tafeltennis%') desc, (tabt_code is not null) desc, length(name)
  limit 1;
  if v_club is null then
    raise notice 'TTC Sint-Truiden not found: no 12-month clock';
    return;
  end if;
  insert into public.board_calendar_item (org_type, org_id, month, title, owner, sort)
  select 'club', v_club, x.m, x.t, x.o, x.s
  from (values
    (5, 'Competitieploegen en krachtenlijst samenstellen', 'Interclubleider', 1),
    (5, 'Jaarbegroting opmaken (F-10)', 'Penningmeester', 2),
    (6, 'Lidgelden voor het nieuwe seizoen hernieuwen', 'Penningmeester', 1),
    (6, 'Subsidiedossiers indienen bij de stad (F-12)', 'Secretaris', 2),
    (7, 'Zaaluren bevestigen bij de stad', 'Secretaris', 1),
    (7, 'Wedstrijdballen en clubkledij bestellen', 'Materiaalmeester', 2),
    (8, 'Ledenwerving en sponsorcontracten opstarten (F-03)', 'Bestuur', 1),
    (8, 'Zaal- en evenementaanvraag Spaghettidag (12 weken vooraf)', 'Secretaris', 2),
    (9, 'Start trainingen en competitie', 'Hoofdtrainer', 1),
    (9, 'Ledenfiches, GDPR-formulieren en oudertoestemmingen jeugd verzamelen (F-01, F-02, F-14)', 'Secretaris', 2),
    (10, 'Budget, kaartverkoop en vrijwilligersplanning Spaghettidag (F-11)', 'Eetdagcomité', 1),
    (10, 'Vergunningen en sponsorafspraken après-ski (10 weken vooraf)', 'Bestuur', 2),
    (11, 'Spaghettidag: uitvoering en evaluatie (DB-01, F-20)', 'Eetdagcomité', 1),
    (11, 'Tussentijdse trainersevaluatie (F-13)', 'Sportief verantwoordelijke', 2),
    (12, 'Tussentijdse begrotingscontrole', 'Penningmeester', 1),
    (12, 'Kersttornooi organiseren (F-18)', 'Tornooileider', 2),
    (12, 'Après-ski op de zondag na Kerstmis (DB-08)', 'Bestuur', 3),
    (1, 'Afrekening en evaluatie après-ski (F-23)', 'Penningmeester', 1),
    (1, 'Nieuwjaarsreceptie', 'Bestuur', 2),
    (2, 'Jaarlijkse risicoanalyse (bijlage R)', 'Aanspreekpunt integriteit', 1),
    (2, 'Clubkampioenschappen voorbereiden', 'Sportief verantwoordelijke', 2),
    (3, 'Clubkampioenschappen en jeugdtornooi (DB-03, F-22)', 'Sportief verantwoordelijke', 1),
    (4, 'Eindevaluatie trainers (F-13)', 'Sportief verantwoordelijke', 1),
    (4, 'Bestuursevaluatie (bijlage Q) en algemene ledenvergadering', 'Voorzitter', 2),
    (4, 'Kandidaturen federatietornooien volgend seizoen (F-25) en reservatie sporthal', 'Secretaris', 3)
  ) x(m, t, o, s)
  where not exists (select 1 from public.board_calendar_item where org_type = 'club' and org_id = v_club);
end $$;

-- New notification kinds of phases 2-4 that go by e-mail by default.
create or replace function public.default_email(p_kind text) returns boolean
language sql immutable as $$
  select p_kind in ('consent_requested', 'consent_expiring', 'join_request', 'join_approved',
                    'erasure_requested', 'selected', 'training_cancelled', 'training_planned', 'app_error',
                    'club_manager_request', 'club_manager_approved', 'club_manager_rejected', 'monthly_report',
                    'volunteer_call', 'volunteer_reminder', 'lineup_published', 'board_meeting', 'expense_claim')
$$;

notify pgrst, 'reload schema';
