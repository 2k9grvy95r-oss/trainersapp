-- Access rules. Every table has row level security; access follows
-- KBTT > wing > province > club > group, with parental consent for
-- access to minors from outside the club.
--
-- Helper functions are SECURITY DEFINER so they can read role tables
-- without triggering RLS recursion. They only ever answer for auth.uid().

-- ---------------------------------------------------------------------------
-- Basic helpers
-- ---------------------------------------------------------------------------
create function public.in_range(p_from date, p_to date) returns boolean
language sql stable as $$
  select p_from <= current_date and (p_to is null or p_to >= current_date)
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profile where id = auth.uid()), false)
$$;

create function public.has_club_role(p_club uuid, p_roles public.app_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.role_assignment
    where user_id = auth.uid() and club_id = p_club and role = any (p_roles)
      and public.in_range(valid_from, valid_to)
  )
$$;

-- National TD, technical director of the wing, or provincial role of the province.
create function public.has_regional_access_to_province(p_province uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.role_assignment ra
    join public.province pr on pr.id = p_province
    join public.wing w on w.id = pr.wing_id
    where ra.user_id = auth.uid()
      and public.in_range(ra.valid_from, ra.valid_to)
      and (
        (ra.role = 'national_technical_director' and ra.federation_id = w.federation_id)
        or (ra.role = 'technical_director' and ra.wing_id = w.id)
        or (ra.role in ('provincial_manager', 'provincial_trainer') and ra.province_id = pr.id)
      )
  )
$$;

create function public.has_regional_access_to_club(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_regional_access_to_province((select province_id from public.club where id = p_club))
$$;

create function public.has_province_role(p_province uuid, p_roles public.app_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.role_assignment
    where user_id = auth.uid() and province_id = p_province and role = any (p_roles)
      and public.in_range(valid_from, valid_to)
  )
$$;

create function public.is_group_trainer(p_group uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.group_trainer
    where group_id = p_group and user_id = auth.uid() and public.in_range(valid_from, valid_to)
  )
$$;

create function public.is_minor(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select birth_date > current_date - interval '18 years' from public.player where id = p_player), true)
$$;

-- ---------------------------------------------------------------------------
-- Player access level for the current user
--   'staff'  : full access, may rate (club staff, own trainers, consented outsiders)
--   'self'   : the player's own login
--   'family' : a parent
--   'basic'  : name, club and ranking only (e.g. outsider without consent)
--   null     : no access
-- ---------------------------------------------------------------------------
create function public.player_access(p_player uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_player public.player;
  v_outside boolean;
begin
  if v_uid is null then
    return null;
  end if;
  select * into v_player from public.player where id = p_player;
  if not found then
    return null;
  end if;
  if public.is_admin() then
    return 'staff';
  end if;
  if v_player.user_id = v_uid then
    return 'self';
  end if;
  if exists (select 1 from public.parent_child where parent_id = v_uid and player_id = p_player) then
    return 'family';
  end if;

  -- Inside the club: club manager, head trainer and coach see all club players;
  -- a trainer sees the players of the club groups they train.
  if public.has_club_role(v_player.club_id, array['club_manager', 'head_trainer', 'coach']::public.app_role[])
     or exists (
       select 1
       from public.group_member gm
       join public.training_group g on g.id = gm.group_id
       join public.group_trainer gt on gt.group_id = g.id
       where gm.player_id = p_player and g.club_id = v_player.club_id
         and gt.user_id = v_uid
         and public.in_range(gm.valid_from, gm.valid_to)
         and public.in_range(gt.valid_from, gt.valid_to)
     ) then
    return 'staff';
  end if;

  -- Outside the club: regional roles, trainers of provincial selections, coaches of events.
  v_outside := public.has_regional_access_to_club(v_player.club_id)
    or exists (
      select 1
      from public.group_member gm
      join public.training_group g on g.id = gm.group_id
      join public.group_trainer gt on gt.group_id = g.id
      where gm.player_id = p_player and g.province_id is not null
        and gt.user_id = v_uid
        and public.in_range(gm.valid_from, gm.valid_to)
        and public.in_range(gt.valid_from, gt.valid_to)
    )
    or exists (
      select 1
      from public.event_player ep
      join public.event_coach ec on ec.event_id = ep.event_id
      where ep.player_id = p_player and ec.user_id = v_uid
    );

  if v_outside then
    if not public.is_minor(p_player)
       or exists (
         select 1 from public.consent
         where player_id = p_player and requester_id = v_uid and status = 'approved'
       ) then
      return 'staff';
    end if;
    return 'basic';
  end if;

  -- Other club trainers see names of the club's players (to add guests).
  if public.has_club_role(v_player.club_id, array['trainer']::public.app_role[]) then
    return 'basic';
  end if;

  return null;
end;
$$;

create function public.can_view_player(p_player uuid) returns boolean
language sql stable as $$ select public.player_access(p_player) is not null $$;

create function public.can_view_player_details(p_player uuid) returns boolean
language sql stable as $$ select public.player_access(p_player) in ('staff', 'self', 'family') $$;

create function public.can_rate_player(p_player uuid) returns boolean
language sql stable as $$ select public.player_access(p_player) = 'staff' $$;

-- Health data: only the player, the parents and the player's own trainers.
create function public.can_view_injury(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.player_access(p_player) in ('self', 'family')
    or (
      public.player_access(p_player) = 'staff'
      and exists (
        select 1
        from public.group_member gm
        join public.group_trainer gt on gt.group_id = gm.group_id
        where gm.player_id = p_player and gt.user_id = auth.uid()
          and public.in_range(gm.valid_from, gm.valid_to)
          and public.in_range(gt.valid_from, gt.valid_to)
      )
    )
$$;

-- ---------------------------------------------------------------------------
-- Groups and trainings
-- ---------------------------------------------------------------------------
create function public.can_view_group(p_group uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.training_group g
    where g.id = p_group and (
      public.is_admin()
      or public.is_group_trainer(g.id)
      or (g.club_id is not null and (
            public.has_club_role(g.club_id, array['club_manager', 'head_trainer', 'trainer', 'coach']::public.app_role[])
            or public.has_regional_access_to_club(g.club_id)))
      or (g.province_id is not null and public.has_regional_access_to_province(g.province_id))
      or exists (
        select 1 from public.group_member gm
        join public.player p on p.id = gm.player_id
        left join public.parent_child pc on pc.player_id = p.id and pc.parent_id = auth.uid()
        where gm.group_id = g.id and (p.user_id = auth.uid() or pc.parent_id is not null)
      )
    )
  )
$$;

-- Organise the group: members, trainers, calendar.
create function public.can_manage_group(p_group uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.training_group g
    where g.id = p_group and (
      public.is_admin()
      or (g.club_id is not null and public.has_club_role(g.club_id, array['club_manager']::public.app_role[]))
      or (g.province_id is not null and public.has_province_role(g.province_id, array['provincial_manager']::public.app_role[]))
    )
  )
$$;

-- Create and prepare trainings for the group.
create function public.can_plan_group(p_group uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_manage_group(p_group)
    or public.is_group_trainer(p_group)
    or exists (
      select 1 from public.training_group g
      where g.id = p_group and (
        (g.club_id is not null and public.has_club_role(g.club_id, array['head_trainer']::public.app_role[]))
        or (g.province_id is not null and public.has_province_role(g.province_id, array['provincial_trainer']::public.app_role[]))
      )
    )
$$;

create function public.can_view_training(p_training uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.training t
    where t.id = p_training and (
      t.trainer_id = auth.uid()
      or public.can_view_group(t.group_id)
      or exists (select 1 from public.training_sparring s where s.training_id = t.id and s.user_id = auth.uid())
    )
  )
$$;

create function public.can_edit_training(p_training uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.training t
    where t.id = p_training and (t.trainer_id = auth.uid() or public.can_plan_group(t.group_id))
  )
$$;

create function public.training_of_block(p_block uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select training_id from public.training_block where id = p_block
$$;

create function public.training_of_exercise(p_training_exercise uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select b.training_id from public.training_exercise te join public.training_block b on b.id = te.block_id
  where te.id = p_training_exercise
$$;

-- ---------------------------------------------------------------------------
-- Exercises
-- ---------------------------------------------------------------------------
create function public.can_view_exercise(p_exercise uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.exercise e
    where e.id = p_exercise and (
      e.owner_id is null
      or e.owner_id = auth.uid()
      or public.is_admin()
      or exists (
        select 1 from public.training_exercise te
        join public.training_block b on b.id = te.block_id
        where te.exercise_id = e.id and public.can_view_training(b.training_id)
      )
    )
  )
$$;

create function public.can_edit_exercise(p_exercise uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.exercise e
    where e.id = p_exercise
      and ((e.owner_id is null and public.is_admin()) or e.owner_id = auth.uid())
  )
$$;

-- ---------------------------------------------------------------------------
-- Events
-- ---------------------------------------------------------------------------
create function public.is_event_coach(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.event_coach where event_id = p_event and user_id = auth.uid())
$$;

create function public.can_view_event(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.event e
    where e.id = p_event and (
      public.is_admin()
      or public.is_event_coach(e.id)
      or public.has_club_role(e.club_id, array['club_manager', 'head_trainer', 'coach']::public.app_role[])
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

create function public.can_edit_event(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.event e
    where e.id = p_event and (
      public.is_admin()
      or public.is_event_coach(e.id)
      or public.has_club_role(e.club_id, array['club_manager', 'coach']::public.app_role[])
    )
  )
$$;

create function public.event_of_match(p_match uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select event_id from public.match where id = p_match
$$;

create function public.player_of_match(p_match uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select player_id from public.match where id = p_match
$$;

-- ---------------------------------------------------------------------------
-- Profile switcher: every context the current user can act in.
-- ---------------------------------------------------------------------------
create function public.my_contexts()
returns table (role text, scope_type text, scope_id uuid, scope_name text, player_id uuid)
language sql stable security definer set search_path = public as $$
  select 'admin', 'platform', null::uuid, 'Platform', null::uuid
  where public.is_admin()
  union all
  select ra.role::text,
         case when ra.club_id is not null then 'club'
              when ra.province_id is not null then 'province'
              when ra.wing_id is not null then 'wing'
              else 'federation' end,
         coalesce(ra.club_id, ra.province_id, ra.wing_id, ra.federation_id),
         coalesce(c.name, pr.name, w.name, f.name),
         null::uuid
  from public.role_assignment ra
  left join public.club c on c.id = ra.club_id
  left join public.province pr on pr.id = ra.province_id
  left join public.wing w on w.id = ra.wing_id
  left join public.federation f on f.id = ra.federation_id
  where ra.user_id = auth.uid() and public.in_range(ra.valid_from, ra.valid_to)
  union all
  select 'player', 'club', p.club_id, c.name, p.id
  from public.player p join public.club c on c.id = p.club_id
  where p.user_id = auth.uid() and p.active
  union all
  select 'parent', 'club', p.club_id, c.name || ' · ' || p.first_name, p.id
  from public.parent_child pc
  join public.player p on p.id = pc.player_id
  join public.club c on c.id = p.club_id
  where pc.parent_id = auth.uid()
$$;

-- Profiles of people who share a club or region with the current user (names in lists).
create function public.can_view_profile(p_profile uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_profile = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.role_assignment theirs
      where theirs.user_id = p_profile and public.in_range(theirs.valid_from, theirs.valid_to)
        and (
          (theirs.club_id is not null and (
             exists (select 1 from public.role_assignment mine where mine.user_id = auth.uid() and mine.club_id = theirs.club_id)
             or exists (select 1 from public.player me where me.user_id = auth.uid() and me.club_id = theirs.club_id)
             or public.has_regional_access_to_club(theirs.club_id)))
          or theirs.club_id is null -- regional staff are visible by name
        )
    )
    or exists (
      select 1 from public.player p
      where p.user_id = p_profile and public.player_access(p.id) is not null
    )
    or exists (
      select 1 from public.parent_child pc
      where pc.parent_id = p_profile and public.player_access(pc.player_id) in ('staff', 'self')
    )
$$;

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'federation','wing','province','club','profile','role_assignment','season','player',
    'training_group','group_member','group_trainer','parent_child','consent','access_log',
    'exercise','ball_path','exercise_translation','exercise_video','theme','exercise_theme',
    'exercise_difficulty','exercise_favorite','translation',
    'template','template_block','training_slot','calendar_exception','training','training_block',
    'training_exercise','training_sparring','attendance','absence','injury','exercise_rating',
    'player_exercise_rating','criterion','player_aspect_rating',
    'event','event_coach','event_player','match','match_rating','match_note',
    'notification','push_subscription'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Reference data: readable by every logged-in user, written by admins.
do $$
declare t text;
begin
  foreach t in array array['federation','wing','province','club','season','theme','translation'] loop
    execute format('create policy read_all on public.%I for select to authenticated using (true)', t);
    execute format('create policy admin_write on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end $$;

-- Club managers may edit their own club's details.
create policy club_manager_update on public.club for update to authenticated
  using (public.has_club_role(id, array['club_manager']::public.app_role[]))
  with check (public.has_club_role(id, array['club_manager']::public.app_role[]));

-- profile
create policy profile_select on public.profile for select to authenticated using (public.can_view_profile(id));
create policy profile_update_own on public.profile for update to authenticated
  using (id = auth.uid() or public.is_admin()) with check (id = auth.uid() or public.is_admin());
-- Users may only change these columns on their own row; is_admin is changed by admins (service role / SQL).
revoke update on public.profile from authenticated;
grant update (full_name, locale, last_context) on public.profile to authenticated;

-- role_assignment
create policy role_select on public.role_assignment for select to authenticated using (
  user_id = auth.uid() or public.is_admin()
  or (club_id is not null and public.has_club_role(club_id, array['club_manager', 'head_trainer']::public.app_role[]))
  or (province_id is not null and public.has_province_role(province_id, array['provincial_manager']::public.app_role[]))
);
create policy role_write on public.role_assignment for all to authenticated using (
  public.is_admin()
  or (club_id is not null and public.has_club_role(club_id, array['club_manager']::public.app_role[]))
  or (province_id is not null and role = 'provincial_trainer'
      and public.has_province_role(province_id, array['provincial_manager']::public.app_role[]))
) with check (
  public.is_admin()
  or (club_id is not null and public.has_club_role(club_id, array['club_manager']::public.app_role[]))
  or (province_id is not null and role = 'provincial_trainer'
      and public.has_province_role(province_id, array['provincial_manager']::public.app_role[]))
);

-- player
create policy player_select on public.player for select to authenticated using (public.can_view_player(id));
create policy player_insert on public.player for insert to authenticated
  with check (public.is_admin() or public.has_club_role(club_id, array['club_manager']::public.app_role[]));
create policy player_update on public.player for update to authenticated
  using (public.is_admin() or public.has_club_role(club_id, array['club_manager']::public.app_role[]))
  with check (public.is_admin() or public.has_club_role(club_id, array['club_manager']::public.app_role[]));
create policy player_delete on public.player for delete to authenticated using (public.is_admin());

-- groups
create policy group_select on public.training_group for select to authenticated using (public.can_view_group(id));
create policy group_insert on public.training_group for insert to authenticated with check (
  public.is_admin()
  or (club_id is not null and public.has_club_role(club_id, array['club_manager']::public.app_role[]))
  or (province_id is not null and public.has_province_role(province_id, array['provincial_manager']::public.app_role[]))
);
create policy group_update on public.training_group for update to authenticated
  using (public.can_manage_group(id)) with check (public.can_manage_group(id));
create policy group_delete on public.training_group for delete to authenticated using (public.can_manage_group(id));

create policy group_member_select on public.group_member for select to authenticated using (public.can_view_group(group_id));
create policy group_member_write on public.group_member for all to authenticated
  using (public.can_manage_group(group_id)) with check (public.can_manage_group(group_id));
create policy group_trainer_select on public.group_trainer for select to authenticated using (public.can_view_group(group_id));
create policy group_trainer_write on public.group_trainer for all to authenticated
  using (public.can_manage_group(group_id)) with check (public.can_manage_group(group_id));

-- parents and consent
create policy parent_child_select on public.parent_child for select to authenticated using (
  parent_id = auth.uid() or public.player_access(player_id) in ('staff', 'self')
);
create policy parent_child_write on public.parent_child for all to authenticated using (
  public.is_admin() or public.has_club_role((select club_id from public.player where id = player_id), array['club_manager']::public.app_role[])
) with check (
  public.is_admin() or public.has_club_role((select club_id from public.player where id = player_id), array['club_manager']::public.app_role[])
);

create policy consent_select on public.consent for select to authenticated using (
  requester_id = auth.uid() or public.is_admin()
  or public.player_access(player_id) = 'family'
  or (public.player_access(player_id) = 'self' and not public.is_minor(player_id))
);
create policy consent_request on public.consent for insert to authenticated
  with check (requester_id = auth.uid() and status = 'requested');
-- Parents (or an adult player) decide; the requester may withdraw.
create policy consent_decide on public.consent for update to authenticated using (
  public.player_access(player_id) = 'family'
  or (public.player_access(player_id) = 'self' and not public.is_minor(player_id))
  or requester_id = auth.uid()
) with check (
  public.player_access(player_id) = 'family'
  or (public.player_access(player_id) = 'self' and not public.is_minor(player_id))
  or (requester_id = auth.uid() and status in ('requested', 'revoked'))
);

create policy access_log_insert on public.access_log for insert to authenticated with check (user_id = auth.uid());
create policy access_log_select on public.access_log for select to authenticated using (
  public.is_admin() or public.player_access(player_id) = 'family'
);

-- exercises
create policy exercise_select on public.exercise for select to authenticated using (public.can_view_exercise(id));
create policy exercise_insert on public.exercise for insert to authenticated with check (
  (owner_id is null and public.is_admin()) or owner_id = auth.uid()
);
create policy exercise_update on public.exercise for update to authenticated
  using (public.can_edit_exercise(id))
  with check ((owner_id is null and public.is_admin()) or owner_id = auth.uid());
create policy exercise_delete on public.exercise for delete to authenticated using (public.can_edit_exercise(id));

do $$
declare t text;
begin
  foreach t in array array['ball_path','exercise_translation','exercise_video','exercise_theme'] loop
    execute format('create policy sel on public.%I for select to authenticated using (public.can_view_exercise(exercise_id))', t);
    execute format('create policy wr on public.%I for all to authenticated using (public.can_edit_exercise(exercise_id)) with check (public.can_edit_exercise(exercise_id))', t);
  end loop;
end $$;

create policy difficulty_select on public.exercise_difficulty for select to authenticated using (true);
create policy difficulty_own on public.exercise_difficulty for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.can_view_exercise(exercise_id));
create policy favorite_own on public.exercise_favorite for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- templates
create policy template_select on public.template for select to authenticated using (
  (club_id is null and owner_id is null)
  or owner_id = auth.uid()
  or (club_id is not null and public.has_club_role(club_id, array['club_manager', 'head_trainer', 'trainer']::public.app_role[]))
  or public.is_admin()
);
create policy template_write on public.template for all to authenticated using (
  public.is_admin()
  or owner_id = auth.uid()
  or (club_id is not null and public.has_club_role(club_id, array['club_manager', 'head_trainer']::public.app_role[]))
) with check (
  public.is_admin()
  or (owner_id = auth.uid() and club_id is null)
  or (club_id is not null and owner_id is null and public.has_club_role(club_id, array['club_manager', 'head_trainer']::public.app_role[]))
);
create policy template_block_select on public.template_block for select to authenticated using (
  exists (select 1 from public.template t where t.id = template_id)
);
create policy template_block_write on public.template_block for all to authenticated using (
  exists (select 1 from public.template t where t.id = template_id and (
    public.is_admin() or t.owner_id = auth.uid()
    or (t.club_id is not null and public.has_club_role(t.club_id, array['club_manager', 'head_trainer']::public.app_role[]))))
) with check (
  exists (select 1 from public.template t where t.id = template_id and (
    public.is_admin() or t.owner_id = auth.uid()
    or (t.club_id is not null and public.has_club_role(t.club_id, array['club_manager', 'head_trainer']::public.app_role[]))))
);

-- calendar
create policy slot_select on public.training_slot for select to authenticated using (public.can_view_group(group_id));
create policy slot_write on public.training_slot for all to authenticated
  using (public.can_manage_group(group_id)) with check (public.can_manage_group(group_id));
create policy exception_select on public.calendar_exception for select to authenticated using (
  public.can_view_group((select group_id from public.training_slot where id = slot_id))
);
create policy exception_write on public.calendar_exception for all to authenticated using (
  public.can_manage_group((select group_id from public.training_slot where id = slot_id))
) with check (
  public.can_manage_group((select group_id from public.training_slot where id = slot_id))
);

-- trainings
create policy training_select on public.training for select to authenticated using (public.can_view_training(id));
create policy training_insert on public.training for insert to authenticated with check (public.can_plan_group(group_id));
create policy training_update on public.training for update to authenticated
  using (public.can_edit_training(id)) with check (public.can_plan_group(group_id) or trainer_id = auth.uid());
create policy training_delete on public.training for delete to authenticated using (public.can_plan_group(group_id));

create policy block_select on public.training_block for select to authenticated using (public.can_view_training(training_id));
create policy block_write on public.training_block for all to authenticated
  using (public.can_edit_training(training_id)) with check (public.can_edit_training(training_id));

create policy texercise_select on public.training_exercise for select to authenticated
  using (public.can_view_training(public.training_of_block(block_id)));
create policy texercise_write on public.training_exercise for all to authenticated
  using (public.can_edit_training(public.training_of_block(block_id)))
  with check (public.can_edit_training(public.training_of_block(block_id))
              and (exercise_id is null or public.can_view_exercise(exercise_id)));

create policy sparring_select on public.training_sparring for select to authenticated using (public.can_view_training(training_id));
create policy sparring_write on public.training_sparring for all to authenticated
  using (public.can_edit_training(training_id)) with check (public.can_edit_training(training_id));

-- attendance, absences, injuries
create policy attendance_select on public.attendance for select to authenticated using (public.can_view_player_details(player_id));
create policy attendance_write on public.attendance for all to authenticated
  using (public.can_edit_training(training_id))
  with check (public.can_edit_training(training_id) and public.can_view_player(player_id));

create policy absence_select on public.absence for select to authenticated using (public.can_view_player_details(player_id));
create policy absence_insert on public.absence for insert to authenticated
  with check (reported_by = auth.uid() and public.can_view_player_details(player_id));
create policy absence_change on public.absence for update to authenticated
  using (reported_by = auth.uid() or public.can_rate_player(player_id))
  with check (public.can_view_player_details(player_id));
create policy absence_delete on public.absence for delete to authenticated
  using (reported_by = auth.uid() or public.can_rate_player(player_id));

create policy injury_select on public.injury for select to authenticated using (public.can_view_injury(player_id));
create policy injury_write on public.injury for all to authenticated
  using (public.can_view_injury(player_id)) with check (public.can_view_injury(player_id));

-- ratings
create policy exrating_select on public.exercise_rating for select to authenticated
  using (public.can_view_training(public.training_of_exercise(training_exercise_id)));
create policy exrating_write on public.exercise_rating for all to authenticated
  using (trainer_id = auth.uid())
  with check (trainer_id = auth.uid() and public.can_edit_training(public.training_of_exercise(training_exercise_id)));

create policy prating_select on public.player_exercise_rating for select to authenticated
  using (public.can_view_player_details(player_id));
create policy prating_write on public.player_exercise_rating for all to authenticated
  using (public.can_edit_training(public.training_of_exercise(training_exercise_id)) and public.can_rate_player(player_id))
  with check (public.can_edit_training(public.training_of_exercise(training_exercise_id)) and public.can_rate_player(player_id)
              and rated_by = auth.uid());

create policy criterion_select on public.criterion for select to authenticated using (true);
create policy criterion_write on public.criterion for all to authenticated using (
  public.is_admin()
  or (wing_id is null and exists (select 1 from public.role_assignment where user_id = auth.uid() and role = 'national_technical_director' and public.in_range(valid_from, valid_to)))
  or (wing_id is not null and exists (select 1 from public.role_assignment where user_id = auth.uid() and role = 'technical_director' and role_assignment.wing_id = criterion.wing_id and public.in_range(valid_from, valid_to)))
) with check (
  public.is_admin()
  or (wing_id is null and exists (select 1 from public.role_assignment where user_id = auth.uid() and role = 'national_technical_director' and public.in_range(valid_from, valid_to)))
  or (wing_id is not null and exists (select 1 from public.role_assignment where user_id = auth.uid() and role = 'technical_director' and role_assignment.wing_id = criterion.wing_id and public.in_range(valid_from, valid_to)))
);

create policy aspect_select on public.player_aspect_rating for select to authenticated using (public.can_view_player_details(player_id));
create policy aspect_write on public.player_aspect_rating for all to authenticated
  using (rated_by = auth.uid() or public.is_admin())
  with check (rated_by = auth.uid() and public.can_rate_player(player_id));

-- events
create policy event_select on public.event for select to authenticated using (public.can_view_event(id));
create policy event_insert on public.event for insert to authenticated with check (
  public.is_admin() or public.has_club_role(club_id, array['club_manager', 'coach']::public.app_role[])
);
create policy event_update on public.event for update to authenticated
  using (public.can_edit_event(id)) with check (public.can_edit_event(id));
create policy event_delete on public.event for delete to authenticated using (public.can_edit_event(id));

create policy event_coach_select on public.event_coach for select to authenticated using (public.can_view_event(event_id));
create policy event_coach_write on public.event_coach for all to authenticated
  using (public.can_edit_event(event_id)) with check (public.can_edit_event(event_id));
create policy event_player_select on public.event_player for select to authenticated using (public.can_view_event(event_id));
create policy event_player_write on public.event_player for all to authenticated
  using (public.can_edit_event(event_id)) with check (public.can_edit_event(event_id) and public.can_view_player(player_id));

create policy match_select on public.match for select to authenticated
  using (public.can_view_event(event_id) and public.can_view_player_details(player_id));
create policy match_write on public.match for all to authenticated
  using (public.can_edit_event(event_id) and public.can_rate_player(player_id))
  with check (public.can_edit_event(event_id) and public.can_rate_player(player_id));

create policy match_rating_select on public.match_rating for select to authenticated
  using (public.can_view_player_details(public.player_of_match(match_id)));
create policy match_rating_write on public.match_rating for all to authenticated
  using (coach_id = auth.uid())
  with check (coach_id = auth.uid() and public.can_edit_event(public.event_of_match(match_id))
              and public.can_rate_player(public.player_of_match(match_id)));

create policy match_note_select on public.match_note for select to authenticated
  using (public.can_view_player_details(public.player_of_match(match_id)));
create policy match_note_write on public.match_note for all to authenticated
  using (public.can_edit_event(public.event_of_match(match_id)) and public.can_rate_player(public.player_of_match(match_id)))
  with check (public.can_edit_event(public.event_of_match(match_id)) and public.can_rate_player(public.player_of_match(match_id)));

-- notifications
create policy notification_own on public.notification for select to authenticated using (user_id = auth.uid());
create policy notification_read on public.notification for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy push_own on public.push_subscription for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Functions are callable by logged-in users only.
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated, service_role;
