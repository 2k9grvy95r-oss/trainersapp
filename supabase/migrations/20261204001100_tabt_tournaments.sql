-- Tournament results from TabT (Nico, 2026-12-04). TabT gives per game only the set score
-- (e.g. 3-1), the series and the opponent, so these matches have set_score instead of sets.
-- Rows are matched on tabt_key, so coach reviews and ratings stay after each sync.
alter table public.match
  add column set_score text,
  add column serie text,
  add column tabt_key text;
create unique index match_tabt_key on public.match (event_id, tabt_key) where tabt_key is not null;

-- The coach (and the player's own trainers) give the overall review per player for a TabT
-- tournament too, like for tournaments they add themselves. Interclub keeps per-game ratings.
create function public.is_tabt_tournament(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.event where id = p_event and tabt_unique_id is not null and kind = 'tournament')
$$;

create function public.can_review_event(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_edit_event(p_event)
    or (public.is_tabt_tournament(p_event) and exists (
          select 1 from public.event e where e.id = p_event
            and public.has_club_role(e.club_id, array['head_trainer', 'trainer']::public.app_role[])))
$$;

drop policy event_review_write on public.event_review;
create policy event_review_write on public.event_review for all to authenticated
  using (coach_id = auth.uid() and public.can_review_event(event_id) and public.can_rate_player(player_id))
  with check (coach_id = auth.uid() and public.can_review_event(event_id) and public.can_rate_player(player_id)
              and (not public.is_tabt_event(event_id) or public.is_tabt_tournament(event_id)));
