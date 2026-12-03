-- Coach ratings of matches: events (interclub, tournament), selected players, matches,
-- ratings per aspect and notes ("wat ging goed", werkpunten).

-- insert ... returning needs the new row visible without looking it up by id.
drop policy event_select on public.event;
create policy event_select on public.event for select to authenticated using (
  created_by = auth.uid()
  or public.is_admin()
  or public.has_club_role(club_id, array['club_manager', 'head_trainer', 'coach']::public.app_role[])
  or public.can_view_event(id)
);

-- Whoever creates the event coaches it.
create function public.event_creator_is_coach() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.created_by is not null then
    insert into public.event_coach (event_id, user_id) values (new.id, new.created_by)
    on conflict do nothing;
  end if;
  return new;
end;
$$;
create trigger event_creator_is_coach after insert on public.event
  for each row execute function public.event_creator_is_coach();

-- Season of the event: the current one when not given.
create function public.event_default_season() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.season_id is null then
    select id into new.season_id from public.season
    where new.date between starts_on and ends_on order by starts_on desc limit 1;
  end if;
  return new;
end;
$$;
create trigger event_default_season before insert or update of date on public.event
  for each row execute function public.event_default_season();

-- Match ratings and notes are evaluations: logged like training ratings.
create function public.audit_match_evaluation() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_match uuid := coalesce(new.match_id, old.match_id);
  v_player uuid := (select player_id from public.match where id = v_match);
begin
  if v_player is not null then
    perform public.write_audit('UPDATE_EVALUATION', v_player,
      jsonb_build_object('operation', lower(tg_op), 'table', tg_table_name, 'match_id', v_match));
  end if;
  return coalesce(new, old);
end;
$$;
create trigger audit_match_rating after insert or update or delete on public.match_rating
  for each row execute function public.audit_match_evaluation();
create trigger audit_match_note after insert or update or delete on public.match_note
  for each row execute function public.audit_match_evaluation();

-- Events the user can see, with counts, newest first.
create function public.my_events() returns table (
  id uuid, kind public.event_kind, name text, date date, location text,
  club_name text, player_count bigint, match_count bigint, can_edit boolean
)
language sql stable security definer set search_path = public as $$
  select e.id, e.kind, e.name, e.date, e.location, c.name,
         (select count(*) from public.event_player ep where ep.event_id = e.id),
         (select count(*) from public.match m where m.event_id = e.id),
         public.can_edit_event(e.id)
  from public.event e
  join public.club c on c.id = e.club_id
  where public.can_view_event(e.id) or e.created_by = auth.uid()
  order by e.date desc, e.name
  limit 200
$$;

-- Clubs where the user may create events.
create function public.my_event_clubs() returns table (id uuid, name text)
language sql stable security definer set search_path = public as $$
  select distinct c.id, c.name
  from public.role_assignment r
  join public.club c on c.id = r.club_id
  where r.user_id = auth.uid() and r.role in ('club_manager', 'coach')
    and public.in_range(r.valid_from, r.valid_to)
  order by c.name
$$;
