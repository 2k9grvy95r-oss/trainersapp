-- Tactic board: the coach draws on a table (same style as the exercise card drawings:
-- table from above, A below, B above, numbered arrows) to explain tactics. A board can
-- stand alone or belong to one match; a board of a match can be shown to the player
-- (and the parents). The same drawing tool makes the drawing of a new exercise.
-- The drawing itself is stored as JSON (lines, arrows, symbols), not as an image.

create table public.tactic_board (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.profile (id) on delete cascade default auth.uid(),
  match_id uuid references public.match (id) on delete cascade,
  title text not null default '' check (length(title) <= 120),
  data jsonb not null default '{}'::jsonb,
  show_player boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tactic_board_created_by_idx on public.tactic_board (created_by, updated_at desc);
create index tactic_board_match_idx on public.tactic_board (match_id);

alter table public.tactic_board enable row level security;
-- Own boards; boards of a match for whoever may comment that match (coach, trainers);
-- shared boards also for whoever sees the player's details (player, parents).
create policy tactic_board_select on public.tactic_board for select to authenticated using (
  created_by = auth.uid()
  or (match_id is not null and public.can_comment_match(match_id))
  or (match_id is not null and show_player and public.can_view_player_details(public.player_of_match(match_id)))
);
create policy tactic_board_insert on public.tactic_board for insert to authenticated with check (
  created_by = auth.uid() and (match_id is null or public.can_comment_match(match_id))
);
create policy tactic_board_update on public.tactic_board for update to authenticated
  using (created_by = auth.uid())
  with check (created_by = auth.uid() and (match_id is null or public.can_comment_match(match_id)));
create policy tactic_board_delete on public.tactic_board for delete to authenticated using (created_by = auth.uid());
grant select, insert, update, delete on public.tactic_board to authenticated;

-- Drawing of a new (own or admin) exercise, made with the same board.
alter table public.exercise add column if not exists board jsonb;
