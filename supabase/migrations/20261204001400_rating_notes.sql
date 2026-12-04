-- Simpler rating (Nico, 2026-12-04).
-- 1. Per exercise the trainer gives one score for the whole group. It counts for every
--    player who was there (rows with from_group = true); only players who stand out get
--    their own score (from_group = false). Reports keep reading player_exercise_rating.
-- 2. The "who sees this?" ticks are replaced by two notes per rating: an external note
--    (the existing note columns, seen by player and parents) and an internal note, for
--    trainers and technical directors only, kept in its own table so the database rules
--    never show it to a player or parent.

alter table public.player_exercise_rating
  add column from_group boolean not null default false;

create table public.staff_note (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.player (id) on delete cascade,
  training_exercise_id uuid references public.training_exercise (id) on delete cascade,
  training_id uuid references public.training (id) on delete cascade,
  match_id uuid references public.match (id) on delete cascade,
  event_id uuid references public.event (id) on delete cascade,
  text text not null check (length(text) between 1 and 4000),
  created_by uuid not null default auth.uid() references public.profile (id) on delete cascade,
  updated_at timestamptz not null default now(),
  check (num_nonnulls(training_exercise_id, training_id, match_id, event_id) = 1)
);
create index on public.staff_note (player_id, updated_at desc);
create index on public.staff_note (training_exercise_id) where training_exercise_id is not null;
create index on public.staff_note (training_id) where training_id is not null;
create index on public.staff_note (match_id) where match_id is not null;
create index on public.staff_note (event_id) where event_id is not null;

alter table public.staff_note enable row level security;
grant select, insert, update, delete on public.staff_note to authenticated;

-- Only staff of the player (trainers, coaches, club and regional roles, TDs, admin).
create policy staff_note_select on public.staff_note for select to authenticated
  using (public.player_access(player_id) = 'staff');
create policy staff_note_write on public.staff_note for all to authenticated
  using (created_by = auth.uid() and public.player_access(player_id) = 'staff')
  with check (created_by = auth.uid() and public.player_access(player_id) = 'staff');

-- The GDPR export carries the internal notes too (right of access).
alter function public.personal_data_export(uuid) rename to personal_data_export_v2;
revoke execute on function public.personal_data_export_v2(uuid) from public, anon, authenticated;

create function public.personal_data_export(p_player uuid) returns jsonb
language sql security definer set search_path = public as $$
  select public.personal_data_export_v2(p_player) || jsonb_build_object(
    'interne_notas', coalesce((
      select jsonb_agg(jsonb_build_object('datum', n.updated_at, 'tekst', n.text) order by n.updated_at)
      from public.staff_note n
      where n.player_id = p_player), '[]'))
$$;
revoke execute on function public.personal_data_export(uuid) from public, anon;
grant execute on function public.personal_data_export(uuid) to authenticated;
