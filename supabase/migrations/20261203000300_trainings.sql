-- Templates, calendar, trainings, attendance and ratings.

create type public.training_period as enum ('preparation_1', 'preparation_2', 'competition', 'transition');
create type public.training_status as enum ('draft', 'planned', 'given', 'cancelled');
create type public.execution_form as enum ('point', 'free_play', 'pyramid'); -- ○  <  Δ
create type public.attendance_status as enum ('present', 'absent', 'excused', 'injured', 'late');
create type public.difficulty_feedback as enum ('too_easy', 'ok', 'too_hard');
create type public.aspect as enum ('physical', 'mental', 'behaviour');
create type public.absence_reason as enum ('illness', 'injury', 'school', 'other');

-- ---------------------------------------------------------------------------
-- Templates (the "60 minuten" trainer sheet is the global default)
-- ---------------------------------------------------------------------------
create table public.template (
  id uuid primary key default gen_random_uuid(),
  code text unique,                  -- "default_60" for the global template
  club_id uuid references public.club (id) on delete cascade, -- null = global
  owner_id uuid references public.profile (id) on delete cascade,
  name text not null,
  duration_min smallint not null,
  created_at timestamptz not null default now()
);

create table public.template_block (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.template (id) on delete cascade,
  position smallint not null,
  name_nl text not null,
  name_fr text,
  name_en text,
  description_nl text,
  start_min smallint not null,
  end_min smallint not null,
  suggested_card_type public.card_type,
  card_from integer,
  card_to integer,
  unique (template_id, position),
  check (end_min > start_min)
);

-- ---------------------------------------------------------------------------
-- Calendar: recurring slots set by the club manager, trainings generated from them
-- ---------------------------------------------------------------------------
create table public.training_slot (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.training_group (id) on delete cascade,
  trainer_id uuid references public.profile (id) on delete set null,
  weekday smallint not null check (weekday between 1 and 7), -- ISO: 1 = Monday
  start_time time not null,
  end_time time not null,
  venue text,
  valid_from date not null,
  valid_to date not null,
  check (end_time > start_time),
  check (valid_to >= valid_from)
);
create index on public.training_slot (group_id);

create table public.calendar_exception (
  id uuid primary key default gen_random_uuid(),
  slot_id uuid not null references public.training_slot (id) on delete cascade,
  date date not null,
  kind text not null check (kind in ('cancelled', 'extra')),
  note text,
  unique (slot_id, date)
);

create table public.training (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.training_group (id) on delete cascade,
  slot_id uuid references public.training_slot (id) on delete set null,
  trainer_id uuid references public.profile (id) on delete set null, -- can differ from slot (replacement)
  date date not null,
  start_time time,
  end_time time,
  venue text,
  period public.training_period,
  template_id uuid references public.template (id) on delete set null,
  status public.training_status not null default 'draft',
  eval_good text,                    -- "wat ging goed"
  eval_next text,                    -- "volgende keer"
  created_by uuid references public.profile (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.training (group_id, date);
create index on public.training (trainer_id, date);

create trigger training_touch before update on public.training
  for each row execute function public.touch_updated_at();

create table public.training_block (
  id uuid primary key default gen_random_uuid(),
  training_id uuid not null references public.training (id) on delete cascade,
  position smallint not null,
  name text not null,
  start_min smallint not null,
  end_min smallint not null,
  suggested_card_type public.card_type,
  unique (training_id, position)
);

create table public.training_exercise (
  id uuid primary key default gen_random_uuid(),
  block_id uuid not null references public.training_block (id) on delete cascade,
  exercise_id uuid references public.exercise (id) on delete restrict,
  free_text text,                    -- warm-up or match play without a card
  execution_form public.execution_form,
  duration_min smallint,
  remark text,
  position smallint not null,
  check (exercise_id is not null or free_text is not null)
);
create index on public.training_exercise (block_id);
create index on public.training_exercise (exercise_id);

create table public.training_sparring (
  training_id uuid not null references public.training (id) on delete cascade,
  user_id uuid not null references public.profile (id) on delete cascade,
  primary key (training_id, user_id)
);
create index on public.training_sparring (user_id);

-- ---------------------------------------------------------------------------
-- Attendance, absences, injuries
-- ---------------------------------------------------------------------------
create table public.attendance (
  training_id uuid not null references public.training (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  status public.attendance_status not null,
  is_guest boolean not null default false,
  remark text,
  updated_at timestamptz not null default now(),
  primary key (training_id, player_id)
);
create index on public.attendance (player_id);

create table public.absence (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.player (id) on delete cascade,
  from_date date not null,
  to_date date not null,
  reason public.absence_reason not null,
  remark text,
  reported_by uuid references public.profile (id) on delete set null,
  created_at timestamptz not null default now(),
  check (to_date >= from_date)
);
create index on public.absence (player_id, from_date);

-- Health data: only the player, parents and the player's own trainers.
create table public.injury (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.player (id) on delete cascade,
  kind text not null,
  start_date date not null,
  expected_return date,
  status text not null default 'active' check (status in ('active', 'recovered')),
  notes text,
  created_by uuid references public.profile (id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.injury (player_id);

-- ---------------------------------------------------------------------------
-- Ratings
-- ---------------------------------------------------------------------------
-- How did the exercise work in this training (trainer's view).
create table public.exercise_rating (
  training_exercise_id uuid not null references public.training_exercise (id) on delete cascade,
  trainer_id uuid not null references public.profile (id) on delete cascade,
  stars smallint check (stars between 1 and 5),
  difficulty public.difficulty_feedback,
  remark text,
  primary key (training_exercise_id, trainer_id)
);

-- Technique: how did the player do on this exercise.
create table public.player_exercise_rating (
  training_exercise_id uuid not null references public.training_exercise (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  stars smallint not null check (stars between 1 and 5),
  note text,
  rated_by uuid references public.profile (id) on delete set null,
  rated_at timestamptz not null default now(),
  primary key (training_exercise_id, player_id)
);
create index on public.player_exercise_rating (player_id);

-- Criteria per aspect; wing_id null = default list (national TD), otherwise a wing override.
create table public.criterion (
  id uuid primary key default gen_random_uuid(),
  wing_id uuid references public.wing (id) on delete cascade,
  aspect public.aspect not null,
  code text not null,
  name_nl text not null,
  name_fr text,
  name_en text,
  position smallint not null default 0,
  active boolean not null default true
);
create unique index criterion_code on public.criterion (coalesce(wing_id, '00000000-0000-0000-0000-000000000000'::uuid), aspect, code);

-- With training_id: quick score after a training. Without: periodic review per criterion.
create table public.player_aspect_rating (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.player (id) on delete cascade,
  rated_by uuid references public.profile (id) on delete set null,
  training_id uuid references public.training (id) on delete cascade,
  rated_on date not null default current_date,
  aspect public.aspect not null,
  criterion_id uuid references public.criterion (id) on delete set null,
  stars smallint not null check (stars between 1 and 5),
  note text
);
create index on public.player_aspect_rating (player_id, rated_on);
create unique index player_aspect_rating_per_training on public.player_aspect_rating (training_id, player_id, aspect)
  where training_id is not null and criterion_id is null;
