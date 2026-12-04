-- Two trainers per training (Nico, 2026-12-04).
-- trainer_id is trainer 1, co_trainer_id is trainer 2. Both may prepare the training, take
-- attendance and write the evaluation. Only one of them enters the scores: trainer 1 by
-- default, trainer 2 when co_trainer_rates is set (trainer 1 decides this per training).
-- Trainings without trainer 1 keep the old rule: whoever may plan for the group rates.

alter table public.training
  add column co_trainer_id uuid references public.profile (id) on delete set null,
  add column co_trainer_rates boolean not null default false,
  add constraint training_two_different_trainers check (co_trainer_id is null or co_trainer_id <> trainer_id);
create index on public.training (co_trainer_id, date) where co_trainer_id is not null;

-- Who enters the scores of this training.
create function public.training_scorer(p_training uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select case when t.co_trainer_rates and t.co_trainer_id is not null then t.co_trainer_id else t.trainer_id end
  from public.training t where t.id = p_training
$$;

create function public.can_rate_training(p_training uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.training t
    where t.id = p_training and (
      public.training_scorer(t.id) = auth.uid()
      or (public.training_scorer(t.id) is null and public.can_plan_group(t.group_id))
    )
  )
$$;
grant execute on function public.training_scorer(uuid) to authenticated;
grant execute on function public.can_rate_training(uuid) to authenticated;

-- Trainer 2 may prepare and see the training like trainer 1.
create or replace function public.can_edit_training(p_training uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.training t
    where t.id = p_training
      and (t.trainer_id = auth.uid() or t.co_trainer_id = auth.uid() or public.can_plan_group(t.group_id))
  )
$$;

create or replace function public.can_view_training(p_training uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.training t
    where t.id = p_training and (
      t.trainer_id = auth.uid()
      or t.co_trainer_id = auth.uid()
      or public.can_view_group(t.group_id)
      or exists (select 1 from public.training_sparring s where s.training_id = t.id and s.user_id = auth.uid())
    )
  )
$$;

drop policy training_update on public.training;
create policy training_update on public.training for update to authenticated
  using (public.can_edit_training(id))
  with check (public.can_plan_group(group_id) or trainer_id = auth.uid() or co_trainer_id = auth.uid());

-- Only trainer 1 (or whoever plans for the group) chooses the trainers and who scores.
create function public.training_trainers_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null
     and (new.trainer_id is distinct from old.trainer_id
          or new.co_trainer_id is distinct from old.co_trainer_id
          or new.co_trainer_rates is distinct from old.co_trainer_rates)
     and not (old.trainer_id = auth.uid() or public.can_plan_group(old.group_id)) then
    raise exception 'only trainer 1 chooses the trainers' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger training_trainers_guard before update on public.training
  for each row execute function public.training_trainers_guard();

-- Trainers who can be chosen as trainer 1 or 2 for a group: the group's trainers and the
-- club's (or province's) trainers, head trainers and coaches.
create function public.group_trainer_options(p_group uuid)
returns table (user_id uuid, full_name text)
language sql stable security definer set search_path = public as $$
  select distinct p.id, coalesce(nullif(p.full_name, ''), p.email)
  from public.training_group g
  join public.profile p on p.id in (
    select gt.user_id from public.group_trainer gt
    where gt.group_id = g.id and public.in_range(gt.valid_from, gt.valid_to)
    union
    select r.user_id from public.role_assignment r
    where public.in_range(r.valid_from, r.valid_to)
      and ((g.club_id is not null and r.club_id = g.club_id and r.role in ('head_trainer', 'trainer', 'coach'))
        or (g.province_id is not null and r.province_id = g.province_id and r.role in ('provincial_trainer', 'provincial_manager')))
  )
  where g.id = p_group and public.can_plan_group(p_group)
  order by 2
$$;
grant execute on function public.group_trainer_options(uuid) to authenticated;

-- Ratings: only the scorer of the training writes them.
drop policy exrating_write on public.exercise_rating;
create policy exrating_write on public.exercise_rating for all to authenticated
  using (trainer_id = auth.uid())
  with check (trainer_id = auth.uid() and public.can_rate_training(public.training_of_exercise(training_exercise_id)));

drop policy prating_write on public.player_exercise_rating;
create policy prating_write on public.player_exercise_rating for all to authenticated
  using (public.can_rate_training(public.training_of_exercise(training_exercise_id)) and public.can_rate_player(player_id))
  with check (public.can_rate_training(public.training_of_exercise(training_exercise_id)) and public.can_rate_player(player_id)
              and rated_by = auth.uid());

drop policy aspect_write on public.player_aspect_rating;
create policy aspect_write on public.player_aspect_rating for all to authenticated
  using (rated_by = auth.uid() or public.is_admin())
  with check (rated_by = auth.uid() and public.can_rate_player(player_id)
              and (training_id is null or public.can_rate_training(training_id)));

drop policy staff_note_write on public.staff_note;
create policy staff_note_write on public.staff_note for all to authenticated
  using (created_by = auth.uid() and public.player_access(player_id) = 'staff')
  with check (created_by = auth.uid() and public.player_access(player_id) = 'staff'
              and (training_id is null or public.can_rate_training(training_id))
              and (training_exercise_id is null or public.can_rate_training(public.training_of_exercise(training_exercise_id))));

-- The agenda feed shows the training to trainer 2 too.
create or replace function public.calendar_feed(p_token text) returns table (
  uid text, kind text, title text, date date, start_time time, end_time time,
  location text, cancelled boolean, path text
)
language sql stable security definer set search_path = public as $$
  with u as (
    select user_id as id from public.calendar_token where p_token is not null and length(p_token) >= 32 and token = p_token
  ), my_players as (
    select p.id from public.player p join u on p.user_id = u.id where p.deleted_at is null
    union
    select pc.player_id from public.parent_child pc join u on pc.parent_id = u.id
  ), my_groups as (
    select gt.group_id from public.group_trainer gt join u on gt.user_id = u.id
    where public.in_range(gt.valid_from, gt.valid_to)
    union
    select gm.group_id from public.group_member gm
    where gm.player_id in (select id from my_players) and public.in_range(gm.valid_from, gm.valid_to)
  )
  select 'training-' || t.id, 'training', g.name, t.date, t.start_time, t.end_time, t.venue,
         t.status = 'cancelled', '/trainings/' || t.id
  from public.training t
  join public.training_group g on g.id = t.group_id
  where (t.group_id in (select group_id from my_groups) or t.trainer_id in (select id from u) or t.co_trainer_id in (select id from u))
    and t.date between current_date - 30 and current_date + 365
  union all
  select 'event-' || e.id, e.kind::text, e.name, e.date, null, null, e.location, false, '/matches/' || e.id
  from public.event e
  where (e.id in (select ec.event_id from public.event_coach ec join u on ec.user_id = u.id)
         or e.id in (select ep.event_id from public.event_player ep where ep.player_id in (select id from my_players)))
    and e.date between current_date - 30 and current_date + 365
$$;
