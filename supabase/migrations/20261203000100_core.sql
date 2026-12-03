-- Core: federation structure, people, roles, seasons, players, groups, parents and consent.
-- Identifiers are English; user-facing labels live in the app (NL/FR/EN).

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.app_locale as enum ('nl', 'fr', 'en');

-- Roles held through role_assignment. "player" and "parent" are not here:
-- a player is a row in public.player (optionally linked to a login),
-- a parent is a row in public.parent_child.
create type public.app_role as enum (
  'national_technical_director', -- federation (KBTT)
  'technical_director',          -- wing (VTTL / AFTT)
  'provincial_manager',          -- province
  'provincial_trainer',          -- province
  'club_manager',                -- club
  'head_trainer',                -- club
  'trainer',                     -- club (sees players of own groups)
  'coach',                       -- club (matches and tournaments)
  'sparring'                     -- club (read-only exercises of own trainings)
);

create type public.group_kind as enum ('provincial_selection', 'youth', 'development', 'competition', 'recreational', 'other');
create type public.play_style as enum ('counter', 'fh_topspin', 'allround_topspin', 'defender', 'other');
create type public.consent_scope as enum ('club', 'province', 'wing', 'federation', 'external_coach');
create type public.consent_status as enum ('requested', 'approved', 'refused', 'revoked');

-- ---------------------------------------------------------------------------
-- Federation > wing > province > club
-- ---------------------------------------------------------------------------
create table public.federation (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null
);

create table public.wing (
  id uuid primary key default gen_random_uuid(),
  federation_id uuid not null references public.federation (id),
  code text not null unique,
  name text not null,
  default_locale public.app_locale not null default 'nl'
);

create table public.province (
  id uuid primary key default gen_random_uuid(),
  wing_id uuid not null references public.wing (id),
  code text not null unique,
  name text not null
);

create table public.club (
  id uuid primary key default gen_random_uuid(),
  province_id uuid not null references public.province (id),
  tabt_code text unique,            -- e.g. "L029" in TabT
  name text not null,
  city text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index on public.club (province_id);

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------
-- One row per login (auth.users). Created automatically on sign-up.
create table public.profile (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text,
  locale public.app_locale not null default 'nl',
  is_admin boolean not null default false,
  last_context jsonb,               -- last chosen profile in the switcher
  created_at timestamptz not null default now()
);

create table public.role_assignment (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profile (id) on delete cascade,
  role public.app_role not null,
  federation_id uuid references public.federation (id),
  wing_id uuid references public.wing (id),
  province_id uuid references public.province (id),
  club_id uuid references public.club (id),
  valid_from date not null default current_date,
  valid_to date,
  created_at timestamptz not null default now(),
  -- Each role lives at exactly one level of the structure.
  constraint role_scope check (
    case role
      when 'national_technical_director' then federation_id is not null and wing_id is null and province_id is null and club_id is null
      when 'technical_director' then wing_id is not null and federation_id is null and province_id is null and club_id is null
      when 'provincial_manager' then province_id is not null and federation_id is null and wing_id is null and club_id is null
      when 'provincial_trainer' then province_id is not null and federation_id is null and wing_id is null and club_id is null
      else club_id is not null and federation_id is null and wing_id is null and province_id is null
    end
  )
);
create unique index role_assignment_unique on public.role_assignment
  (user_id, role, coalesce(federation_id, wing_id, province_id, club_id));
create index on public.role_assignment (club_id);
create index on public.role_assignment (province_id);
create index on public.role_assignment (wing_id);

create table public.season (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,        -- e.g. "2026-2027"
  starts_on date not null,
  ends_on date not null,
  is_current boolean not null default false
);
create unique index season_one_current on public.season (is_current) where is_current;

-- A player belongs to one club. Young players can exist without a login (user_id null).
create table public.player (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id),
  user_id uuid references public.profile (id) on delete set null,
  first_name text not null,
  last_name text not null,
  birth_date date,                  -- unknown = treated as minor (safe default)
  member_number text unique,        -- TabT member number
  play_style public.play_style,
  left_handed boolean not null default false,
  ranking text,                     -- e.g. "C2"
  club_consent_at timestamptz,      -- one-time parental consent for in-club use
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index on public.player (club_id);
create index on public.player (user_id);

create table public.training_group (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references public.season (id),
  club_id uuid references public.club (id),
  province_id uuid references public.province (id),
  name text not null,
  kind public.group_kind not null default 'other',
  created_at timestamptz not null default now(),
  -- A group is either a club group or a provincial selection.
  constraint group_owner check ((club_id is null) <> (province_id is null))
);
create index on public.training_group (club_id);
create index on public.training_group (province_id);

create table public.group_member (
  group_id uuid not null references public.training_group (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  valid_from date not null default current_date,
  valid_to date,
  primary key (group_id, player_id, valid_from)
);
create index on public.group_member (player_id);

create table public.group_trainer (
  group_id uuid not null references public.training_group (id) on delete cascade,
  user_id uuid not null references public.profile (id) on delete cascade,
  valid_from date not null default current_date,
  valid_to date,
  primary key (group_id, user_id, valid_from)
);
create index on public.group_trainer (user_id);

-- ---------------------------------------------------------------------------
-- Parents and GDPR consent
-- ---------------------------------------------------------------------------
create table public.parent_child (
  parent_id uuid not null references public.profile (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  relation text,
  primary key (parent_id, player_id)
);
create index on public.parent_child (player_id);

-- Access from outside the club to a minor needs an approved consent.
create table public.consent (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.player (id) on delete cascade,
  requester_id uuid not null references public.profile (id) on delete cascade,
  scope public.consent_scope not null,
  status public.consent_status not null default 'requested',
  decided_by uuid references public.profile (id),
  requested_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index consent_unique on public.consent (player_id, requester_id, scope);

-- Who looked at which player (GDPR audit trail). Written by the app, readable by admins.
create table public.access_log (
  id bigint generated always as identity primary key,
  user_id uuid references public.profile (id) on delete set null,
  player_id uuid references public.player (id) on delete cascade,
  action text not null,
  at timestamptz not null default now()
);
create index on public.access_log (player_id, at desc);

-- ---------------------------------------------------------------------------
-- Profile row for every new login
-- ---------------------------------------------------------------------------
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profile (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
