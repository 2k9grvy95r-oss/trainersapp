-- Matches and tournaments (coach), notifications.

create type public.event_kind as enum ('interclub', 'tournament');
create type public.match_aspect as enum ('technique', 'tactics', 'physical', 'mental', 'behaviour');

create table public.event (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  season_id uuid references public.season (id),
  kind public.event_kind not null,
  name text not null,
  date date not null,
  location text,
  created_by uuid references public.profile (id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.event (club_id, date);

create table public.event_coach (
  event_id uuid not null references public.event (id) on delete cascade,
  user_id uuid not null references public.profile (id) on delete cascade,
  primary key (event_id, user_id)
);
create index on public.event_coach (user_id);

create table public.event_player (
  event_id uuid not null references public.event (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  primary key (event_id, player_id)
);
create index on public.event_player (player_id);

create table public.match (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.event (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  opponent_name text,
  opponent_ranking text,
  sets text[] not null default '{}',  -- e.g. {"11-8","9-11","11-6"}
  won boolean,
  created_at timestamptz not null default now()
);
create index on public.match (event_id);
create index on public.match (player_id);

create table public.match_rating (
  match_id uuid not null references public.match (id) on delete cascade,
  coach_id uuid not null references public.profile (id) on delete cascade,
  aspect public.match_aspect not null,
  stars smallint not null check (stars between 1 and 5),
  note text,
  primary key (match_id, coach_id, aspect)
);

-- "Wat ging goed" and work points; a work point can link to an exercise.
create table public.match_note (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.match (id) on delete cascade,
  kind text not null check (kind in ('good', 'work_point')),
  text text not null,
  exercise_id uuid references public.exercise (id) on delete set null,
  created_by uuid references public.profile (id) on delete set null
);
create index on public.match_note (match_id);

create table public.notification (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profile (id) on delete cascade,
  kind text not null,
  payload jsonb not null default '{}',
  sent_via text[] not null default '{}',
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.notification (user_id, created_at desc);

create table public.push_subscription (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profile (id) on delete cascade,
  endpoint text not null unique,
  keys jsonb not null,
  user_agent text,
  created_at timestamptz not null default now()
);
