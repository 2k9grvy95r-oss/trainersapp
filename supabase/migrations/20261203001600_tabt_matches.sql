-- Interclub matches come from TabT (nightly sync), not typed in by hand. Each TabT team
-- match becomes an event per app club that played it; each individual game of one of
-- the club's players becomes a match. Coaches and the player's trainers add comments
-- and ratings; the sync keeps them (rows are matched on the TabT keys).

alter table public.event
  add column tabt_unique_id text,
  add column tabt_match_id text,
  add column home_team text,
  add column away_team text,
  add column score text,
  add column week_name text,
  add column division text,
  add column start_time time,
  add column synced_at timestamptz;
create unique index event_tabt on public.event (tabt_unique_id, club_id) where tabt_unique_id is not null;

alter table public.match
  add column tabt_position smallint,
  add column opponent_member text;
create unique index match_tabt on public.match (event_id, tabt_position) where tabt_position is not null;

-- Trainers of the club see the club's TabT matches too (results are public in TabT).
create or replace function public.can_view_event(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.event e
    where e.id = p_event and (
      public.is_admin()
      or public.is_event_coach(e.id)
      or public.has_club_role(e.club_id, array['club_manager', 'head_trainer', 'coach']::public.app_role[])
      or (e.tabt_unique_id is not null and public.has_club_role(e.club_id, array['trainer']::public.app_role[]))
      or public.has_regional_access_to_club(e.club_id)
      or exists (
        select 1 from public.event_player ep
        join public.player p on p.id = ep.player_id
        left join public.parent_child pc on pc.player_id = p.id and pc.parent_id = auth.uid()
        where ep.event_id = e.id and (p.user_id = auth.uid() or pc.parent_id is not null)
      )
    )
  )
$$;

create function public.is_tabt_event(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.event where id = p_event and tabt_unique_id is not null)
$$;

-- Who may comment on and rate a match: whoever edits the event, and for TabT matches also
-- the player's own trainers (can_rate_player checks that they train the player).
create function public.can_comment_match(p_match uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.match m join public.event e on e.id = m.event_id
    where m.id = p_match
      and public.can_rate_player(m.player_id)
      and (
        public.can_edit_event(e.id)
        or (e.tabt_unique_id is not null
            and public.has_club_role(e.club_id, array['head_trainer', 'trainer']::public.app_role[]))
      )
  )
$$;

drop policy match_rating_write on public.match_rating;
create policy match_rating_write on public.match_rating for all to authenticated
  using (coach_id = auth.uid() and public.can_comment_match(match_id))
  with check (coach_id = auth.uid() and public.can_comment_match(match_id));

drop policy match_note_write on public.match_note;
create policy match_note_write on public.match_note for all to authenticated
  using (public.can_comment_match(match_id))
  with check (public.can_comment_match(match_id));

-- Synced matches are not edited or deleted by hand (the next sync would undo it).
drop policy match_write on public.match;
create policy match_insert on public.match for insert to authenticated
  with check (tabt_position is null and not public.is_tabt_event(event_id) and public.can_edit_event(event_id) and public.can_rate_player(player_id));
create policy match_update on public.match for update to authenticated
  using (tabt_position is null and not public.is_tabt_event(event_id) and public.can_edit_event(event_id) and public.can_rate_player(player_id))
  with check (tabt_position is null and not public.is_tabt_event(event_id) and public.can_edit_event(event_id) and public.can_rate_player(player_id));
create policy match_delete on public.match for delete to authenticated
  using (tabt_position is null and not public.is_tabt_event(event_id) and public.can_edit_event(event_id) and public.can_rate_player(player_id));

drop policy event_update on public.event;
create policy event_update on public.event for update to authenticated
  using (tabt_unique_id is null and public.can_edit_event(id)) with check (tabt_unique_id is null and public.can_edit_event(id));
drop policy event_delete on public.event;
create policy event_delete on public.event for delete to authenticated
  using (tabt_unique_id is null and public.can_edit_event(id));
drop policy event_insert on public.event;
create policy event_insert on public.event for insert to authenticated with check (
  tabt_unique_id is null
  and (public.is_admin() or public.has_club_role(club_id, array['club_manager', 'coach']::public.app_role[]))
);
drop policy event_player_write on public.event_player;
create policy event_player_write on public.event_player for all to authenticated
  using (public.can_edit_event(event_id) and not public.is_tabt_event(event_id))
  with check (public.can_edit_event(event_id) and not public.is_tabt_event(event_id) and public.can_view_player(player_id));

-- Events the user can see, with the TabT details.
drop function public.my_events();
create function public.my_events() returns table (
  id uuid, kind public.event_kind, name text, date date, location text,
  club_name text, player_count bigint, match_count bigint, can_edit boolean,
  from_tabt boolean, home_team text, away_team text, score text, rated_count bigint
)
language sql stable security definer set search_path = public as $$
  select e.id, e.kind, e.name, e.date, e.location, c.name,
         (select count(*) from public.event_player ep where ep.event_id = e.id),
         (select count(*) from public.match m where m.event_id = e.id),
         public.can_edit_event(e.id) and e.tabt_unique_id is null,
         e.tabt_unique_id is not null, e.home_team, e.away_team, e.score,
         (select count(distinct r.match_id) from public.match m join public.match_rating r on r.match_id = m.id where m.event_id = e.id)
  from public.event e
  join public.club c on c.id = e.club_id
  where public.can_view_event(e.id) or e.created_by = auth.uid()
  order by e.date desc, e.name
  limit 300
$$;

-- ---------------------------------------------------------------------------
-- Tournaments and matches abroad (not in TabT): the coach adds them and gives an extra,
-- overall review per player for the whole event.
-- ---------------------------------------------------------------------------
alter type public.event_kind add value if not exists 'abroad';

create table public.event_review (
  event_id uuid not null references public.event (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  coach_id uuid not null references public.profile (id) on delete cascade,
  technique smallint check (technique between 1 and 5),
  tactics smallint check (tactics between 1 and 5),
  physical smallint check (physical between 1 and 5),
  mental smallint check (mental between 1 and 5),
  behaviour smallint check (behaviour between 1 and 5),
  went_well text,
  work_points text,
  report text,
  updated_at timestamptz not null default now(),
  primary key (event_id, player_id, coach_id)
);
create index on public.event_review (player_id);
alter table public.event_review enable row level security;

create policy event_review_select on public.event_review for select to authenticated
  using (public.can_view_player_details(player_id) and public.can_view_event(event_id));
create policy event_review_write on public.event_review for all to authenticated
  using (coach_id = auth.uid() and public.can_edit_event(event_id) and public.can_rate_player(player_id))
  with check (coach_id = auth.uid() and public.can_edit_event(event_id) and public.can_rate_player(player_id)
              and not public.is_tabt_event(event_id));

create function public.audit_event_review() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.write_audit('UPDATE_EVALUATION', coalesce(new.player_id, old.player_id),
    jsonb_build_object('operation', lower(tg_op), 'table', tg_table_name, 'event_id', coalesce(new.event_id, old.event_id)));
  return coalesce(new, old);
end;
$$;
create trigger audit_event_review after insert or update or delete on public.event_review
  for each row execute function public.audit_event_review();

-- The GDPR export also carries the overall tournament reviews.
alter function public.personal_data_export(uuid) rename to personal_data_export_base;
revoke execute on function public.personal_data_export_base(uuid) from public, anon, authenticated;

create function public.personal_data_export(p_player uuid) returns jsonb
language sql security definer set search_path = public as $$
  select public.personal_data_export_base(p_player) || jsonb_build_object(
    'tornooibeoordelingen', coalesce((
      select jsonb_agg(jsonb_build_object(
        'wedstrijd', e.name, 'datum', e.date, 'soort', e.kind,
        'techniek', r.technique, 'tactiek', r.tactics, 'fysiek', r.physical, 'mentaal', r.mental, 'gedrag', r.behaviour,
        'wat_ging_goed', r.went_well, 'werkpunten', r.work_points, 'verslag', r.report) order by e.date)
      from public.event_review r join public.event e on e.id = r.event_id
      where r.player_id = p_player), '[]'))
$$;
revoke execute on function public.personal_data_export(uuid) from public, anon;
grant execute on function public.personal_data_export(uuid) to authenticated;
