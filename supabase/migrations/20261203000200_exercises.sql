-- Exercise bank: shared cards (owner_id null, managed by admins) and private trainer exercises.

create type public.card_type as enum ('control', 'footwork', 'tactical', 'warmup', 'custom');
create type public.attack_defense as enum ('attack', 'defense');
create type public.exercise_form as enum ('single', 'combined');
create type public.regularity as enum ('regular', 'irregular');
create type public.serve_type as enum ('short', 'long', 'long_backspin', 'long_topspin');
create type public.translation_status as enum ('machine', 'reviewed');

create table public.exercise (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references public.profile (id) on delete cascade, -- null = shared bank
  number integer,                    -- card number (shared bank), free for private ones
  variant text check (variant in ('a', 'b', 'c', 'd')),
  base_exercise_id uuid references public.exercise (id) on delete cascade,
  card_type public.card_type not null,
  title text,                        -- short name, mostly for private exercises
  attack_defense public.attack_defense,
  form public.exercise_form,
  regularity public.regularity,
  serves public.serve_type[] not null default '{}',
  ball_paths_text text,              -- original text from the card, always kept
  repeat_from text,
  repeat_from_step integer,
  instruction text,
  variation_text text,               -- for variants: e.g. "3: voorhand topspin · 4: rughand block"
  level smallint check (level between 1 and 5),
  duration_min smallint check (duration_min > 0),
  remarks text,
  drawing_path text,                 -- path in storage bucket "drawings"
  source text not null default 'custom' check (source in ('import', 'admin', 'custom')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint variant_has_base check ((variant is null) = (base_exercise_id is null))
);
-- Shared cards are unique on number + variant ("45", "45a").
create unique index exercise_shared_number on public.exercise (number, coalesce(variant, ''))
  where owner_id is null;
create index on public.exercise (owner_id);
create index on public.exercise (card_type, number);
create index on public.exercise (base_exercise_id);

-- Parsed ball paths: "1. A: lange opslag → VH van B" = step 1, player A, stroke, direction.
-- Lines that do not fit the pattern are kept with parsed = false.
create table public.ball_path (
  id uuid primary key default gen_random_uuid(),
  exercise_id uuid not null references public.exercise (id) on delete cascade,
  position smallint not null,
  section text,                      -- "I", "II", "III" for alternative variants on a card
  step smallint,
  player text check (player in ('A', 'B')),
  stroke text,
  direction text,
  raw text not null,
  parsed boolean not null default true,
  unique (exercise_id, position)
);

create table public.exercise_translation (
  exercise_id uuid not null references public.exercise (id) on delete cascade,
  locale public.app_locale not null check (locale <> 'nl'), -- Dutch is the source
  title text,
  instruction text,
  ball_paths_text text,
  repeat_from text,
  variation_text text,
  remarks text,
  status public.translation_status not null default 'machine',
  updated_at timestamptz not null default now(),
  primary key (exercise_id, locale)
);

create table public.exercise_video (
  id uuid primary key default gen_random_uuid(),
  exercise_id uuid not null references public.exercise (id) on delete cascade,
  provider text not null default 'cloudflare_stream',
  provider_video_id text not null,
  duration_sec integer,
  status text not null default 'processing' check (status in ('processing', 'ready', 'failed')),
  uploaded_by uuid references public.profile (id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.exercise_video (exercise_id);

create table public.theme (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name_nl text not null,
  name_fr text,
  name_en text
);

create table public.exercise_theme (
  exercise_id uuid not null references public.exercise (id) on delete cascade,
  theme_id uuid not null references public.theme (id) on delete cascade,
  primary key (exercise_id, theme_id)
);

-- Each trainer rates difficulty on their own (1-5), outside any training.
create table public.exercise_difficulty (
  exercise_id uuid not null references public.exercise (id) on delete cascade,
  user_id uuid not null references public.profile (id) on delete cascade,
  stars smallint not null check (stars between 1 and 5),
  updated_at timestamptz not null default now(),
  primary key (exercise_id, user_id)
);

create table public.exercise_favorite (
  user_id uuid not null references public.profile (id) on delete cascade,
  exercise_id uuid not null references public.exercise (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, exercise_id)
);

-- Generic UI/content translations (choice lists, labels stored in data).
create table public.translation (
  key text not null,
  locale public.app_locale not null,
  text text not null,
  primary key (key, locale)
);

create function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger exercise_touch before update on public.exercise
  for each row execute function public.touch_updated_at();

-- Average difficulty over all trainers.
create view public.exercise_difficulty_stats with (security_invoker = true) as
  select exercise_id, round(avg(stars)::numeric, 1) as avg_stars, count(*) as ratings
  from public.exercise_difficulty
  group by exercise_id;
