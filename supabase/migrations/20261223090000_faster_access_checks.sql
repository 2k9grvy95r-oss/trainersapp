-- Speed: the access checks of the app run for (almost) every row of every screen, so they decide how
-- fast the app is. Nothing changes in who may see or do what; only how it is worked out:
-- 1. the check functions become plpgsql, which keeps its query plans (SQL functions plan again on every call);
-- 2. the chosen hat is worked out once per request;
-- 3. the access to a player is remembered during a request;
-- 4-6. lists and counters start from what belongs to the user instead of checking every row of the table;
-- 7. the table rules answer first with what holds for the whole query.
-- Note for later changes: keep functions that are called per row in plpgsql, and wrap calls that do not
-- depend on the row in (select ...), so they run once.

-- 2. The chosen hat, once per request. active_profile_lookup is the old active_profile.
CREATE OR REPLACE FUNCTION public.active_profile_lookup()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_headers json;
  v_header text;
  v_hats boolean;
  v_who text;   -- user, with + when hats are used
  v_cache text;
  v_key text;
begin
  if v_uid is null then
    return null;
  end if;
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_headers := null;
  end;
  v_header := v_headers ->> 'x-profile';
  if v_header is null or v_header = '' then
    return null;
  end if;
  v_hats := coalesce(v_headers ->> 'x-hats', '') = '1';
  v_who := v_uid || case when v_hats then '+' else '' end;
  v_cache := current_setting('app.active_profile', true);
  if v_cache is not null and v_cache like v_header || '|' || v_who || '|%' then
    return split_part(v_cache, '|', 3);
  end if;

  if v_hats then
    select x.k into v_key from (
      select c.role || ':' || coalesce(c.scope_id::text, '') || ':' || coalesce(c.player_id::text, '') as k,
             row_number() over () as n
      from public.my_hats() c
    ) x
    order by (x.k = public.hat_key(v_header)) desc,
             coalesce(x.k = public.hat_key((select last_context #>> '{}' from public.profile where id = v_uid)), false) desc,
             x.n
    limit 1;
  else
    select x.k into v_key from (
      select c.role || ':' || coalesce(c.scope_id::text, '') || ':' || coalesce(c.player_id::text, '') as k,
             row_number() over () as n
      from public.my_contexts() c
    ) x
    order by (x.k = v_header) desc,
             coalesce(x.k = (select last_context #>> '{}' from public.profile where id = v_uid), false) desc,
             x.n
    limit 1;
  end if;

  v_key := coalesce(v_key, 'none::');
  perform set_config('app.active_profile', v_header || '|' || v_who || '|' || v_key, true);
  return v_key;
end;
$function$
;

create or replace function public.active_profile()
 returns text
 language plpgsql
 stable
 security invoker
as $function$
declare
  v_request text := concat_ws('|', current_setting('request.headers', true), current_setting('request.jwt.claims', true),
                              current_setting('request.jwt.claim.sub', true));
  v_profile text;
begin
  if current_setting('app.profile_request', true) = v_request then
    return nullif(current_setting('app.profile_answer', true), '');
  end if;
  v_profile := public.active_profile_lookup();
  perform set_config('app.profile_answer', coalesce(v_profile, ''), true);
  perform set_config('app.profile_request', v_request, true);
  return v_profile;
end;
$function$;
alter function public.active_profile() reset all;
revoke all on function public.active_profile_lookup() from public, anon;
grant execute on function public.active_profile_lookup() to authenticated, service_role;

-- 1. Same conditions as before, as plpgsql.
CREATE OR REPLACE FUNCTION public.camp_for_me(p_camp uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (select 1 from public.camp_participant cp where cp.camp_id = p_camp and public.speaks_for_player(cp.player_id))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.camp_manager(p_camp uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (select 1 from public.camp c where c.id = p_camp and public.can_manage_camp(c.org_kind, c.org_id))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_access_personal_data(p_player uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.is_admin()
    or exists (select 1 from public.player where id = p_player and user_id = auth.uid())
    or exists (select 1 from public.parent_child where player_id = p_player and parent_id = auth.uid())
    or exists (select 1 from public.guardian where player_id = p_player and user_id = auth.uid())
    or public.is_club_manager_of_player(p_player)
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_approve_club_manager(p_club uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.is_admin() or exists (
    select 1
    from public.club c
    join public.province pr on pr.id = c.province_id
    join public.wing w on w.id = pr.wing_id
    join public.role_assignment ra on ra.user_id = auth.uid() and public.in_range(ra.valid_from, ra.valid_to)
    where c.id = p_club
      and ((ra.role = 'national_technical_director' and ra.federation_id = w.federation_id)
           or (ra.role = 'technical_director' and ra.wing_id = w.id))
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_assign_role(p_role app_role, p_federation uuid, p_wing uuid, p_province uuid, p_club uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.is_admin()
    or (p_club is not null and p_role not in ('national_technical_director', 'technical_director', 'provincial_manager', 'provincial_trainer')
        and public.has_club_role(p_club, array['club_manager']::public.app_role[]))
    or (p_province is not null and p_role = 'provincial_trainer' and public.can_lead_province(p_province))
    or (p_province is not null and p_role = 'provincial_manager'
        and public.can_lead_wing((select wing_id from public.province where id = p_province)))
    or (p_wing is not null and p_role = 'technical_director' and exists (
          select 1 from public.role_assignment ra join public.wing w on w.id = p_wing
          where ra.user_id = auth.uid() and ra.role = 'national_technical_director'
            and ra.federation_id = w.federation_id and public.in_range(ra.valid_from, ra.valid_to)))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_check_integrity(p_club uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.club_admin(p_club) or public.has_club_function(p_club, array['integrity_officer'])
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_comment_match(p_match uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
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
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_create_group(p_club uuid, p_province uuid, p_wing uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select num_nonnulls(p_club, p_province, p_wing) = 1 and (
    public.is_admin()
    or (p_club is not null and public.has_club_role(p_club, array['club_manager']::public.app_role[]))
    or (p_province is not null and public.can_lead_province(p_province))
    or (p_wing is not null and public.can_lead_wing(p_wing))
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_decide_consent(p_player uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select auth.uid() is not null and (
    exists (select 1 from public.guardian g where g.player_id = p_player and g.user_id = auth.uid())
    or exists (select 1 from public.parent_child pc where pc.player_id = p_player and pc.parent_id = auth.uid())
    or exists (
      select 1 from public.player p
      where p.id = p_player and p.user_id = auth.uid()
        and p.birth_date is not null and p.birth_date <= current_date - interval '16 years'
    )
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_edit_closed_days(p_group uuid, p_club uuid, p_province uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.is_admin()
    or (p_group is not null and public.can_plan_group(p_group))
    or (p_club is not null and public.has_club_role(p_club, array['club_manager', 'head_trainer']::public.app_role[]))
    or (p_province is not null and public.can_lead_province(p_province))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_edit_event(p_event uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.event e
    where e.id = p_event and (
      public.is_admin()
      or public.is_event_coach(e.id)
      or public.has_club_role(e.club_id, array['club_manager', 'coach', 'head_trainer', 'trainer']::public.app_role[])
    )
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_edit_exercise(p_exercise uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.exercise e
    where e.id = p_exercise
      and ((e.owner_id is null and public.is_admin()) or e.owner_id = auth.uid())
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_edit_training(p_training uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.training t
    where t.id = p_training
      and (t.trainer_id = auth.uid() or t.co_trainer_id = auth.uid() or public.can_plan_group(t.group_id))
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_enter_live(p_event uuid, p_player uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.event e
    where e.id = p_event and (
      public.is_admin()
      or public.is_event_coach(e.id)
      or public.is_club_member(e.club_id)
      or (p_player is not null and public.follows_selection_player(p_player))
    )
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_follow_event(p_event uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.event e
    where e.id = p_event and (public.is_admin() or public.is_club_member(e.club_id) or public.can_view_event(e.id)
      or exists (select 1 from public.player p where p.club_id = e.club_id and p.active
                 and public.follows_selection_player(p.id)))
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_lead_province(p_province uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.has_province_role(p_province, array['provincial_manager']::public.app_role[])
    or public.can_lead_wing((select wing_id from public.province where id = p_province))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_lead_wing(p_wing uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.is_admin() or exists (
    select 1
    from public.role_assignment ra
    join public.wing w on w.id = p_wing
    where ra.user_id = auth.uid() and public.in_range(ra.valid_from, ra.valid_to)
      and public.ra_ok(ra.role, ra.club_id, ra.province_id, ra.wing_id, ra.federation_id)
      and ((ra.role = 'technical_director' and ra.wing_id = w.id)
        or (ra.role = 'national_technical_director' and ra.federation_id = w.federation_id))
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_manage_camp(p_kind text, p_org uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.is_admin() or case p_kind
    when 'club' then public.club_admin(p_org) or public.has_club_role(p_org, array['club_manager', 'head_trainer']::public.app_role[])
    when 'province' then public.has_regional_access_to_province(p_org)
    when 'wing' then public.can_lead_wing(p_org)
    else false end
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_manage_club_functions(p_club uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.is_admin() or public.has_club_role(p_club, array['club_manager']::public.app_role[])
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_manage_club_money(p_club uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.can_manage_club_functions(p_club) or public.has_club_function(p_club, array['chair', 'treasurer'])
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_manage_club_tournaments(p_club uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.is_admin() or public.has_club_role(p_club, array['club_manager', 'tournament_leader']::public.app_role[])
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_manage_event_orders(p_event uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.can_manage_volunteer_event(p_event)
    or exists (select 1 from public.volunteer_event e where e.id = p_event and public.can_manage_club_money(e.club_id))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_manage_group(p_group uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.training_group g
    where g.id = p_group and (
      public.is_admin()
      or (g.club_id is not null and public.has_club_role(g.club_id, array['club_manager']::public.app_role[]))
      or (g.province_id is not null and public.can_lead_province(g.province_id))
      or (g.wing_id is not null and public.can_lead_wing(g.wing_id))
    )
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_manage_interclub(p_club uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.can_manage_club_functions(p_club) or public.has_club_function(p_club, array['interclub_manager'])
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_manage_material(p_type text, p_org uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.org_is_board(p_type, p_org)
      or (p_type = 'club' and public.has_club_function(p_org, array['materials']))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_manage_org_tournaments(p_type text, p_org uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.is_admin() or case p_type
    when 'club' then public.can_manage_club_tournaments(p_org)
    when 'province' then public.can_lead_province(p_org) or public.org_has_function(p_type, p_org, array['tournament_leader'])
    when 'wing' then public.can_lead_wing(p_org) or public.org_has_function(p_type, p_org, array['chair', 'secretary', 'tournament_leader'])
    when 'federation' then exists (select 1 from public.role_assignment ra where ra.user_id = auth.uid() and ra.role = 'national_technical_director'
        and ra.federation_id = p_org and public.in_range(ra.valid_from, ra.valid_to)
        and public.ra_ok(ra.role, ra.club_id, ra.province_id, ra.wing_id, ra.federation_id)) or public.org_has_function(p_type, p_org, array['chair', 'secretary', 'tournament_leader'])
    else false end
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_manage_tournament(p_tournament uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (select 1 from public.tournament t where t.id = p_tournament
                 and public.can_manage_org_tournaments(t.org_type, t.org_id))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_manage_volunteer_event(p_event uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.volunteer_event e
    where e.id = p_event
      and (public.can_manage_volunteering(e.club_id)
           or (e.manager_id = auth.uid() and public.in_club(e.club_id))))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_manage_volunteering(p_club uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.can_manage_club_functions(p_club)
    or public.has_club_function(p_club, array['chair', 'volunteer_coordinator'])
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_plan_group(p_group uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.can_manage_group(p_group)
    or public.is_group_trainer(p_group)
    or exists (
      select 1 from public.training_group g
      where g.id = p_group and (
        (g.club_id is not null and public.has_club_role(g.club_id, array['head_trainer']::public.app_role[]))
        or (g.province_id is not null and public.has_province_role(g.province_id, array['provincial_trainer']::public.app_role[]))
      )
    )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_prepare_event(p_event uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.event e
    where e.id = p_event and (
      public.is_admin()
      or public.is_event_coach(e.id)
      or public.has_club_role(e.club_id, array['club_manager', 'head_trainer', 'coach', 'trainer']::public.app_role[])
    )
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_rate_training(p_training uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.training t
    where t.id = p_training and (
      public.training_scorer(t.id) = auth.uid()
      or (public.training_scorer(t.id) is null and public.can_plan_group(t.group_id))
    )
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_report_club(p_club uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.is_admin()
    or public.has_club_role(p_club, array['club_manager', 'head_trainer', 'coach', 'trainer']::public.app_role[])
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_review_event(p_event uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.can_edit_event(p_event)
    or (public.is_tabt_tournament(p_event) and exists (
          select 1 from public.event e where e.id = p_event
            and public.has_club_role(e.club_id, array['head_trainer', 'trainer']::public.app_role[])))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_review_translations()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.is_admin() or exists (
    select 1 from public.role_assignment ra
    where ra.user_id = auth.uid() and ra.role <> 'sparring'
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_see_interclub_lineup(p_event uuid, p_published_only boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (select 1 from public.event e where e.id = p_event
                 and (public.can_manage_interclub(e.club_id)
                      or (public.in_club(e.club_id)
                          and (not p_published_only
                               or exists (select 1 from public.interclub_lineup_state s where s.event_id = e.id and s.published_at is not null)))))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_see_rides(p_training uuid, p_event uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select coalesce(case when p_training is not null then public.can_view_training(p_training)
                       when p_event is not null then public.can_view_event(p_event) end, false)
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_see_volunteer_event(p_event uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.volunteer_event e
    where e.id = p_event
      and (public.can_manage_volunteer_event(e.id)
           or (not e.is_template and (e.registration_open or e.orders_open) and public.in_club(e.club_id))))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_use_channel(p_channel uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.chat_channel c
    where c.id = p_channel and auth.uid() is not null and (
      (c.kind = 'group' and (
         public.is_group_trainer(c.group_id)
         or public.can_manage_group(c.group_id)
         or exists (
           select 1 from public.group_member gm
           where gm.group_id = c.group_id and public.in_range(gm.valid_from, gm.valid_to)
             and public.speaks_for_player(gm.player_id))))
      or (c.kind = 'direct' and (
         (c.staff_id = auth.uid() and (public.ctx_free() or public.player_access(c.player_id) = 'staff'))
         or public.speaks_for_player(c.player_id)))
    )
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_view_club_report(p_club uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.is_admin()
    or (public.vis('reports') = 'scope'
        and public.has_club_role(p_club, array['club_manager', 'head_trainer']::public.app_role[]))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_view_exercise(p_exercise uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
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
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_view_injury(p_player uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.player_access(p_player) in ('self', 'family')
    or (
      (not public.is_minor(p_player) or public.has_consent(p_player, 'medical_information'))
      and public.vis('players') <> 'none'
      and (
        (public.vis('players') = 'scope'
         and public.has_club_role((select club_id from public.player where id = p_player),
                                  array['club_manager', 'head_trainer']::public.app_role[]))
        or exists (
          select 1
          from public.group_member gm
          join public.training_group g on g.id = gm.group_id and g.club_id = (select club_id from public.player where id = p_player)
          join public.group_trainer gt on gt.group_id = gm.group_id
          where gm.player_id = p_player and gt.user_id = auth.uid()
            and public.in_range(gm.valid_from, gm.valid_to)
            and public.in_range(gt.valid_from, gt.valid_to)
            and public.ctx_covers_group(g.id)
        )
      )
    )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_view_profile(p_profile uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select p_profile = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.role_assignment theirs
      where theirs.user_id = p_profile and public.in_range(theirs.valid_from, theirs.valid_to)
        and (
          (theirs.club_id is not null and (
             exists (select 1 from public.role_assignment mine where mine.user_id = auth.uid() and mine.club_id = theirs.club_id)
             or exists (select 1 from public.player me where me.user_id = auth.uid() and me.club_id = theirs.club_id)
             or exists (
               select 1 from public.parent_child pc join public.player c on c.id = pc.player_id
               where pc.parent_id = auth.uid() and c.club_id = theirs.club_id)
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
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.can_view_training(p_training uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.training t
    where t.id = p_training and (
      ((t.trainer_id = auth.uid() or t.co_trainer_id = auth.uid()) and public.ctx_covers_group(t.group_id))
      or public.can_view_group(t.group_id)
      or (exists (select 1 from public.training_sparring s where s.training_id = t.id and s.user_id = auth.uid())
          and (public.ctx_free() or (public.ctx_role() = 'sparring' and public.vis('groups') <> 'none')))
    )
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.club_admin(p_club uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.org_can_admin('club', p_club)
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.club_stats_level(p_club uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select case
    when public.is_admin() or public.has_club_role(p_club, array['club_manager', 'head_trainer']::public.app_role[]) then 'full'
    when public.has_club_role(p_club, array['trainer']::public.app_role[]) then 'trainer'
    when public.has_club_role(p_club, array['coach']::public.app_role[]) then 'coach'
    when public.has_regional_access_to_club(p_club) then 'region'
    when public.is_club_member(p_club) then 'member'
  end
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.counted_order(p_order uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (select 1 from public.event_order where id = p_order and cancelled_at is null)
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.ctx_covers_club(p_club uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.ctx_free()
    or (public.ctx_role() not in ('player', 'parent', 'none') and (
      public.ctx_role() = 'admin'
      or exists (
        select 1 from public.club c
        left join public.province pr on pr.id = c.province_id
        left join public.wing w on w.id = pr.wing_id
        where c.id = p_club
          and public.ctx_scope() in (c.id, c.province_id, pr.wing_id, w.federation_id))))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.ctx_covers_group(p_group uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.ctx_free()
    or (public.ctx_role() not in ('player', 'parent', 'none') and (
      public.ctx_role() = 'admin'
      or exists (
        select 1 from public.training_group g
        where g.id = p_group and public.ctx_scope() in (g.club_id, g.province_id, g.wing_id))))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.event_of_match(p_match uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select event_id from public.match where id = p_match
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.follows_selection_player(p_player uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1
    from public.group_member gm
    join public.training_group g on g.id = gm.group_id
    join public.season s on s.id = g.season_id and s.is_current
    where gm.player_id = p_player and public.in_range(gm.valid_from, gm.valid_to)
      and (g.province_id is not null or g.wing_id is not null)
      and (
        public.is_group_trainer(g.id)
        or (public.vis('matches') = 'scope' and g.province_id is not null and public.has_regional_access_to_province(g.province_id))
        or (public.vis('matches') = 'scope' and g.wing_id is not null and exists (
          select 1 from public.role_assignment ra join public.wing w on w.id = g.wing_id
          where ra.user_id = (select auth.uid()) and public.in_range(ra.valid_from, ra.valid_to)
            and public.ra_ok(ra.role, ra.club_id, ra.province_id, ra.wing_id, ra.federation_id)
            and ((ra.role = 'technical_director' and ra.wing_id = w.id)
                 or (ra.role = 'national_technical_director' and ra.federation_id = w.federation_id))))
      )
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.has_club_function(p_club uuid, p_functions text[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.club_function
    where club_id = p_club and user_id = auth.uid() and function = any (p_functions)
      and public.in_range(valid_from, valid_to))
    and (public.ctx_free() or p_club in (select public.my_club_ids()))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.has_club_role(p_club uuid, p_roles app_role[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.role_assignment
    where user_id = auth.uid() and club_id = p_club and role = any (p_roles)
      and public.in_range(valid_from, valid_to)
      and public.ra_ok(role, club_id, province_id, wing_id, federation_id)
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.has_consent(p_player uuid, p_type consent_type)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select coalesce((
    select granted and (expires_at is null or expires_at > now())
    from public.parent_consent
    where player_id = p_player and consent_type = p_type
    order by created_at desc
    limit 1
  ), false)
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.has_province_role(p_province uuid, p_roles app_role[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.role_assignment
    where user_id = auth.uid() and province_id = p_province and role = any (p_roles)
      and public.in_range(valid_from, valid_to)
      and public.ra_ok(role, club_id, province_id, wing_id, federation_id)
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.has_regional_access_to_club(p_club uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.has_regional_access_to_province((select province_id from public.club where id = p_club))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.has_regional_access_to_province(p_province uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1
    from public.role_assignment ra
    join public.province pr on pr.id = p_province
    join public.wing w on w.id = pr.wing_id
    where ra.user_id = auth.uid()
      and public.in_range(ra.valid_from, ra.valid_to)
      and public.ra_ok(ra.role, ra.club_id, ra.province_id, ra.wing_id, ra.federation_id)
      and (
        (ra.role = 'national_technical_director' and ra.federation_id = w.federation_id)
        or (ra.role = 'technical_director' and ra.wing_id = w.id)
        or (ra.role in ('provincial_manager', 'provincial_trainer') and ra.province_id = pr.id)
      )
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.in_club(p_club uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.is_admin() or public.is_club_member(p_club)
    or (public.ctx_free() and exists (
      select 1 from public.club_function
      where club_id = p_club and user_id = auth.uid() and public.in_range(valid_from, valid_to)))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.interclub_can_place(p_team uuid, p_player uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (select 1 from public.interclub_team t join public.player p on p.id = p_player
                 where t.id = p_team and p.club_id = t.club_id and public.can_manage_interclub(t.club_id))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select coalesce((select is_admin from public.profile where id = auth.uid()), false)
    and (public.ctx_free() or public.ctx_role() = 'admin')
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.is_club_manager_approver()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.is_admin() or exists (
    select 1 from public.role_assignment ra
    where ra.user_id = auth.uid() and public.in_range(ra.valid_from, ra.valid_to)
      and ra.role in ('national_technical_director', 'technical_director')
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.is_club_manager_of_player(p_player uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.is_admin()
    or public.has_club_role((select club_id from public.player where id = p_player), array['club_manager']::public.app_role[])
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.is_club_member(p_club uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select p_club in (select public.my_club_ids())
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.is_event_coach(p_event uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.event_coach ec join public.event e on e.id = ec.event_id
    where ec.event_id = p_event and ec.user_id = auth.uid() and public.ctx_covers_club(e.club_id))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.is_group_trainer(p_group uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.group_trainer
    where group_id = p_group and user_id = auth.uid() and public.in_range(valid_from, valid_to)
  ) and public.ctx_covers_group(p_group)
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.is_match_staff()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.is_admin() or exists (
    select 1 from public.role_assignment r
    where r.user_id = auth.uid() and r.role <> 'sparring' and public.in_range(r.valid_from, r.valid_to)
      and public.ra_ok(r.role, r.club_id, r.province_id, r.wing_id, r.federation_id)
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.is_minor(p_player uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select coalesce((select birth_date > current_date - interval '18 years' from public.player where id = p_player), true)
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.is_my_player(p_player uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (select 1 from public.player where id = p_player and user_id = (select auth.uid()))
      or exists (select 1 from public.parent_child where player_id = p_player and parent_id = (select auth.uid()))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.is_platform_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select coalesce((select is_admin from public.profile where id = auth.uid()), false)
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.is_tabt_event(p_event uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (select 1 from public.event where id = p_event and tabt_unique_id is not null)
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.is_tabt_tournament(p_event uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (select 1 from public.event where id = p_event and tabt_unique_id is not null and kind = 'tournament')
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.live_edit_allowed(p_game uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (select 1 from public.live_game g where g.id = p_game and public.can_enter_live(g.event_id, g.player_id))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.manages_interclub_of_player(p_player uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (select 1 from public.player p where p.id = p_player and public.can_manage_interclub(p.club_id))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.may_self_rate(p_player uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.player_access(p_player) = 'self'
    or (public.player_access(p_player) = 'family' and exists (select 1 from public.player where id = p_player and user_id is null))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.org_can_admin(p_type text, p_org uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select case when p_type = 'club'
    then public.can_manage_club_functions(p_org) or public.has_club_function(p_org, array['chair', 'secretary'])
    else public.is_admin() or public.org_has_function(p_type, p_org, array['chair', 'secretary']) end
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.org_can_money(p_type text, p_org uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select case when p_type = 'club' then public.can_manage_club_money(p_org)
    else public.is_admin() or public.org_has_function(p_type, p_org, array['chair', 'treasurer']) end
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.org_has_function(p_type text, p_org uuid, p_functions text[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select case when p_type = 'club' then public.has_club_function(p_org, p_functions)
    else exists (
      select 1 from public.org_function f
      where f.org_type = p_type and f.org_id = p_org and f.user_id = (select auth.uid())
        and f.function = any (p_functions) and public.in_range(f.valid_from, f.valid_to)) end
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.org_is_board(p_type text, p_org uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select public.org_can_admin(p_type, p_org) or public.org_can_money(p_type, p_org)
      or public.org_has_function(p_type, p_org, array['chair', 'secretary', 'treasurer', 'board_member'])
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.org_is_member(p_type text, p_org uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select case when p_type = 'club' then public.in_club(p_org) else public.org_is_board(p_type, p_org) end
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.player_of_match(p_match uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select player_id from public.match where id = p_match
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.rating_access(p_player uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select case when auth.uid() is null then 'staff' else public.player_access(p_player) end
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.speaks_for_player(p_player uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select (exists (select 1 from public.player where id = p_player and user_id = auth.uid())
          and public.self_ok(p_player))
    or (public.is_minor(p_player) and public.family_ok(p_player) and (
      exists (select 1 from public.parent_child where player_id = p_player and parent_id = auth.uid())
      or exists (select 1 from public.guardian where player_id = p_player and user_id = auth.uid())))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.survey_admin(p_survey uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (select 1 from public.survey s where s.id = p_survey and public.club_admin(s.club_id))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.survey_for_me(p_survey uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (select 1 from public.survey_invite i where i.survey_id = p_survey and i.user_id = auth.uid())
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.tournament_signup_ok(p_tournament uuid, p_player uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.tournament t
    join public.tournament_signup s on s.tournament_id = t.id
    join public.player p on p.id = p_player and p.active and p.deleted_at is null
    join public.club c on c.id = p.club_id
    left join public.province pr on pr.id = c.province_id
    where t.id = p_tournament and t.tabt_id is null and s.is_open
      and coalesce(s.until_date, t.date_from - 1, '9999-12-31') >= (now() at time zone 'Europe/Brussels')::date
      and coalesce(t.date_from, '9999-12-31') >= (now() at time zone 'Europe/Brussels')::date
      and case t.org_type when 'club' then t.org_id = c.id when 'province' then t.org_id = pr.id
                          when 'wing' then t.org_id = pr.wing_id else true end)
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.training_of_block(p_block uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select training_id from public.training_block where id = p_block
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.training_of_exercise(p_training_exercise uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select b.training_id from public.training_exercise te join public.training_block b on b.id = te.block_id
  where te.id = p_training_exercise
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.trains_player(p_player uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1
    from public.group_member gm
    join public.group_trainer gt on gt.group_id = gm.group_id
    where gm.player_id = p_player and gt.user_id = auth.uid()
      and public.in_range(gm.valid_from, gm.valid_to)
      and public.in_range(gt.valid_from, gt.valid_to)
      and public.ctx_covers_group(gm.group_id)
  )
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.usage_user_matches(p_user uuid, p_role text, p_club uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select
    (p_role is null or p_role = '' or
      case p_role
        when 'admin' then exists (select 1 from public.profile where id = p_user and is_admin)
        when 'player' then exists (select 1 from public.player where user_id = p_user and active)
        when 'parent' then exists (select 1 from public.parent_child where parent_id = p_user)
        else exists (select 1 from public.role_assignment ra where ra.user_id = p_user
                     and ra.role::text = p_role and public.in_range(ra.valid_from, ra.valid_to))
      end)
    and
    (p_club is null or
      exists (select 1 from public.role_assignment ra where ra.user_id = p_user and ra.club_id = p_club
              and public.in_range(ra.valid_from, ra.valid_to))
      or exists (select 1 from public.player where user_id = p_user and club_id = p_club)
      or exists (select 1 from public.parent_child pc join public.player p on p.id = pc.player_id
                 where pc.parent_id = p_user and p.club_id = p_club))
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.vis(p_area text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select case
    when public.ctx_free() or public.ctx_role() = 'admin' then 'scope'
    when public.ctx_role() like 'hat\_%' then coalesce((
      select case when bool_or(coalesce(v.level, 'scope') = 'scope') then 'scope'
                  when bool_or(v.level = 'own') then 'own' else 'none' end
      from public.role_assignment ra
      left join public.profile_visibility v on v.role = ra.role::text and v.area = p_area
      where ra.user_id = auth.uid() and public.in_range(ra.valid_from, ra.valid_to)
        and public.ra_ok(ra.role, ra.club_id, ra.province_id, ra.wing_id, ra.federation_id)
      having count(*) > 0), 'none')
    else coalesce((select level from public.profile_visibility
                   where role = public.ctx_role() and area = p_area), 'scope')
  end
  );
end
$function$;


-- 3. player_access, can_view_event and can_view_group are asked again and again for the same player,
--    match day or group (every rating, attendance row and match of a list). The answer is kept for the rest of the request, as long as the request has
--    not changed anything itself. Only these functions can write that memory.
create FUNCTION public.player_access_lookup(p_player uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_player public.player;
  v_level text;
  v_regional boolean;
  v_province_sel boolean;
  v_wing_sel boolean;
  v_event boolean;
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
  if v_player.user_id = v_uid and public.self_ok(p_player) then
    return 'self';
  end if;
  if (exists (select 1 from public.parent_child where parent_id = v_uid and player_id = p_player)
      or exists (select 1 from public.guardian where user_id = v_uid and player_id = p_player))
     and public.family_ok(p_player) then
    return 'family';
  end if;
  -- Erasure confirmed: hidden from everybody except the player and the family until the final deletion.
  if v_player.deleted_at is not null then
    return null;
  end if;

  v_level := public.vis('players');
  if v_level = 'none' then
    return null;
  end if;

  if (v_level = 'scope'
      and public.has_club_role(v_player.club_id, array['club_manager', 'head_trainer', 'coach']::public.app_role[]))
     or exists (
       select 1
       from public.group_member gm
       join public.training_group g on g.id = gm.group_id
       join public.group_trainer gt on gt.group_id = g.id
       where gm.player_id = p_player and g.club_id = v_player.club_id
         and gt.user_id = v_uid
         and public.in_range(gm.valid_from, gm.valid_to)
         and public.in_range(gt.valid_from, gt.valid_to)
         and public.ctx_covers_group(g.id)
     ) then
    return 'staff';
  end if;

  v_regional := v_level = 'scope' and public.has_regional_access_to_club(v_player.club_id);
  -- Trainers of a provincial or wing selection the player is in.
  v_province_sel := exists (
      select 1
      from public.group_member gm
      join public.training_group g on g.id = gm.group_id
      join public.group_trainer gt on gt.group_id = g.id
      where gm.player_id = p_player and g.province_id is not null
        and gt.user_id = v_uid
        and public.in_range(gm.valid_from, gm.valid_to)
        and public.in_range(gt.valid_from, gt.valid_to)
        and public.ctx_covers_group(g.id)
    );
  v_wing_sel := exists (
      select 1
      from public.group_member gm
      join public.training_group g on g.id = gm.group_id
      join public.group_trainer gt on gt.group_id = g.id
      where gm.player_id = p_player and g.wing_id is not null
        and gt.user_id = v_uid
        and public.in_range(gm.valid_from, gm.valid_to)
        and public.in_range(gt.valid_from, gt.valid_to)
        and public.ctx_covers_group(g.id)
    );
  v_event := exists (
      select 1
      from public.event_player ep
      join public.event_coach ec on ec.event_id = ep.event_id
      join public.event e on e.id = ep.event_id
      where ep.player_id = p_player and ec.user_id = v_uid and public.ctx_covers_club(e.club_id)
    );

  if v_regional or v_province_sel or v_wing_sel or v_event then
    if not public.is_minor(p_player)
       or exists (
         select 1 from public.consent
         where player_id = p_player and requester_id = v_uid and status = 'approved'
       )
       or public.has_consent(p_player, 'cross_club_visibility')
       or ((v_province_sel or v_regional) and public.has_consent(p_player, 'provincial_selection_sharing'))
       or (v_wing_sel and public.has_consent(p_player, 'national_selection_sharing')) then
      return 'staff';
    end if;
    return 'basic';
  end if;

  -- Club staff with "own": other players of the club by name only (to add them to a group).
  if public.has_club_role(v_player.club_id, array['trainer', 'head_trainer', 'coach', 'club_manager']::public.app_role[]) then
    return 'basic';
  end if;

  return null;
end;
$function$;
revoke all on function public.player_access_lookup(uuid) from public, anon, authenticated;

create or replace function public.player_access(p_player uuid)
 returns text
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  v_request text;
  v_known text;
  v_at integer;
  v_answer text;
begin
  if p_player is null then
    return null;
  end if;
  if pg_current_xact_id_if_assigned() is not null then
    return public.player_access_lookup(p_player);
  end if;
  v_request := concat_ws('|', current_setting('request.headers', true), current_setting('request.jwt.claims', true),
                         current_setting('request.jwt.claim.sub', true));
  if current_setting('app.access_request', true) = v_request then
    v_known := current_setting('app.access_known', true);
    v_at := strpos(v_known, p_player::text);
    if v_at > 0 then
      return nullif(split_part(substr(v_known, v_at + 37, 12), ';', 1), '');
    end if;
  else
    v_known := '';
    perform set_config('app.access_request', v_request, true);
  end if;
  v_answer := public.player_access_lookup(p_player);
  -- At most about 200 answers: then start again, so the memory stays small.
  perform set_config('app.access_known',
                     case when length(v_known) > 9000 then '' else v_known end || p_player || '=' || coalesce(v_answer, '') || ';', true);
  return v_answer;
end;
$function$;
revoke all on function public.player_access(uuid) from public, anon;
grant execute on function public.player_access(uuid) to authenticated, service_role;

create function public.can_view_event_lookup(p_event uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.event e
    where e.id = p_event and (
      public.is_admin()
      or public.is_event_coach(e.id)
      or (public.vis('matches') = 'scope' and (
            public.has_club_role(e.club_id, array['club_manager', 'head_trainer', 'trainer', 'coach']::public.app_role[])
            or public.has_regional_access_to_club(e.club_id)))
      or (public.vis('matches') <> 'none' and exists (
        select 1 from public.event_player ep
        join public.player p on p.id = ep.player_id
        left join public.parent_child pc on pc.player_id = p.id and pc.parent_id = auth.uid()
        where ep.event_id = e.id
          and ((p.user_id = auth.uid() and public.self_ok(p.id))
               or (pc.parent_id is not null and public.family_ok(p.id))
               or (public.ctx_role() not in ('player', 'parent') and public.trains_player(p.id)))
      ))
    )
  )
  );
end
$function$;
revoke all on function public.can_view_event_lookup(uuid) from public, anon, authenticated;

create or replace function public.can_view_event(p_event uuid)
 returns boolean
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  v_request text;
  v_known text;
  v_at integer;
  v_answer boolean;
begin
  if p_event is null then
    return false;
  end if;
  if pg_current_xact_id_if_assigned() is not null then
    return public.can_view_event_lookup(p_event);
  end if;
  v_request := concat_ws('|', current_setting('request.headers', true), current_setting('request.jwt.claims', true),
                         current_setting('request.jwt.claim.sub', true));
  if current_setting('app.event_request', true) = v_request then
    v_known := current_setting('app.event_known', true);
    v_at := strpos(v_known, p_event::text);
    if v_at > 0 then
      return nullif(split_part(substr(v_known, v_at + 37, 12), ';', 1), '')::boolean;
    end if;
  else
    v_known := '';
    perform set_config('app.event_request', v_request, true);
  end if;
  v_answer := public.can_view_event_lookup(p_event);
  -- At most about 200 answers: then start again, so the memory stays small.
  perform set_config('app.event_known',
                     case when length(v_known) > 9000 then '' else v_known end || p_event || '=' || coalesce(v_answer::text, '') || ';', true);
  return v_answer;
end;
$function$;

create function public.can_view_group_lookup(p_group uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return (
  select exists (
    select 1 from public.training_group g
    where g.id = p_group and (
      public.is_admin()
      or public.is_group_trainer(g.id)
      or (public.vis('groups') = 'scope' and (
            (g.club_id is not null and (
               public.has_club_role(g.club_id, array['club_manager', 'head_trainer', 'trainer', 'coach']::public.app_role[])
               or public.has_regional_access_to_club(g.club_id)))
            or (g.province_id is not null and public.has_regional_access_to_province(g.province_id))
            or (g.wing_id is not null and public.can_lead_wing(g.wing_id))))
      or (public.vis('groups') <> 'none' and exists (
        select 1 from public.group_member gm
        join public.player p on p.id = gm.player_id
        left join public.parent_child pc on pc.player_id = p.id and pc.parent_id = auth.uid()
        left join public.guardian gd on gd.player_id = p.id and gd.user_id = auth.uid()
        where gm.group_id = g.id
          and ((p.user_id = auth.uid() and public.self_ok(p.id))
               or ((pc.parent_id is not null or gd.user_id is not null) and public.family_ok(p.id)))
      ))
    )
  )
  );
end
$function$;
revoke all on function public.can_view_group_lookup(uuid) from public, anon, authenticated;

create or replace function public.can_view_group(p_group uuid)
 returns boolean
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  v_request text;
  v_known text;
  v_at integer;
  v_answer boolean;
begin
  if p_group is null then
    return false;
  end if;
  if pg_current_xact_id_if_assigned() is not null then
    return public.can_view_group_lookup(p_group);
  end if;
  v_request := concat_ws('|', current_setting('request.headers', true), current_setting('request.jwt.claims', true),
                         current_setting('request.jwt.claim.sub', true));
  if current_setting('app.group_request', true) = v_request then
    v_known := current_setting('app.group_known', true);
    v_at := strpos(v_known, p_group::text);
    if v_at > 0 then
      return nullif(split_part(substr(v_known, v_at + 37, 12), ';', 1), '')::boolean;
    end if;
  else
    v_known := '';
    perform set_config('app.group_request', v_request, true);
  end if;
  v_answer := public.can_view_group_lookup(p_group);
  -- At most about 200 answers: then start again, so the memory stays small.
  perform set_config('app.group_known',
                     case when length(v_known) > 9000 then '' else v_known end || p_group || '=' || coalesce(v_answer::text, '') || ';', true);
  return v_answer;
end;
$function$;

-- 4. Sets instead of a check per row: the places, groups and players that belong to the caller
--    (with the chosen hat). Each is worked out once per query.
create function public.my_role_clubs(p_roles public.app_role[]) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct club_id), '{}') from public.role_assignment
  where user_id = auth.uid() and club_id is not null and role = any (p_roles)
    and public.in_range(valid_from, valid_to)
    and public.ra_ok(role, club_id, province_id, wing_id, federation_id)
$$;

-- Clubs of which the caller sees everything in this area: own club staff and regional roles.
-- Same rule as "vis(area) = 'scope' and (has_club_role(...) or has_regional_access_to_club(...))".
create function public.my_scope_clubs(p_area text) returns uuid[]
language sql stable security definer set search_path = public as $$
  select case when public.vis(p_area) = 'scope' then
    public.my_role_clubs(array['club_manager', 'head_trainer', 'trainer', 'coach']::public.app_role[])
    || coalesce((
      select array_agg(distinct c.id)
      from public.role_assignment ra
      join public.province pr on ra.province_id = pr.id or ra.province_id is null
      join public.wing w on w.id = pr.wing_id
      join public.club c on c.province_id = pr.id
      where ra.user_id = auth.uid()
        and ra.role in ('national_technical_director', 'technical_director', 'provincial_manager', 'provincial_trainer')
        and public.in_range(ra.valid_from, ra.valid_to)
        and public.ra_ok(ra.role, ra.club_id, ra.province_id, ra.wing_id, ra.federation_id)
        and ((ra.role = 'national_technical_director' and ra.federation_id = w.federation_id)
          or (ra.role = 'technical_director' and ra.wing_id = w.id)
          or (ra.role in ('provincial_manager', 'provincial_trainer') and ra.province_id = pr.id))), '{}')
  else '{}' end
$$;

-- Groups the caller trains (is_group_trainer).
create function public.my_trained_groups() returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct group_id), '{}') from public.group_trainer
  where user_id = auth.uid() and public.in_range(valid_from, valid_to) and public.ctx_covers_group(group_id)
$$;

-- The caller's own player records, children and wards, whatever the chosen hat.
create function public.my_family_players() returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(x.id), '{}') from (
    select id from public.player where user_id = auth.uid()
    union select player_id from public.parent_child where parent_id = auth.uid()
    union select player_id from public.guardian where user_id = auth.uid()) x
$$;

-- The players the caller speaks for (speaks_for_player).
create function public.my_voice_players() returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(p), '{}') from unnest(public.my_family_players()) p where public.speaks_for_player(p)
$$;

-- Chats the caller may use (can_use_channel).
create function public.my_chat_channels() returns setof uuid
language sql stable security definer set search_path = public as $$
  with me as materialized (
    select public.is_admin() as admin, public.my_role_clubs(array['club_manager']::public.app_role[]) as clubs,
           public.my_trained_groups() as groups, public.my_voice_players() as players
  )
  select c.id from public.chat_channel c cross join me
  left join public.training_group g on g.id = c.group_id
  where auth.uid() is not null and (
    (c.kind = 'group' and (
       me.admin or g.club_id = any (me.clubs) or c.group_id = any (me.groups)
       or (g.province_id is not null and public.can_lead_province(g.province_id))
       or (g.wing_id is not null and public.can_lead_wing(g.wing_id))
       or c.group_id in (select gm.group_id from public.group_member gm
                         where gm.player_id = any ((select players from me)::uuid[]) and public.in_range(gm.valid_from, gm.valid_to))))
    or (c.kind = 'direct' and (
       c.player_id = any (me.players)
       or (c.staff_id = auth.uid() and (public.ctx_free() or public.player_access(c.player_id) = 'staff')))))
$$;

-- Groups the caller may plan trainings for (can_plan_group), of the current season.
create function public.my_plannable_group_ids() returns uuid[]
language sql stable security definer set search_path = public as $$
  with me as materialized (
    select public.is_admin() as admin, public.my_trained_groups() as groups,
           public.my_role_clubs(array['club_manager', 'head_trainer']::public.app_role[]) as clubs
  )
  select coalesce(array_agg(g.id), '{}') from public.training_group g cross join me
  join public.season s on s.is_current
  where g.season_id = s.id and (
    me.admin or g.club_id = any (me.clubs) or g.id = any (me.groups)
    or (g.province_id is not null and (public.can_lead_province(g.province_id)
        or public.has_province_role(g.province_id, array['provincial_trainer']::public.app_role[])))
    or (g.wing_id is not null and public.can_lead_wing(g.wing_id)))
$$;

do $$
declare f text;
begin
  foreach f in array array['my_role_clubs(public.app_role[])', 'my_scope_clubs(text)', 'my_trained_groups()', 'my_family_players()',
                           'my_voice_players()', 'my_chat_channels()', 'my_plannable_group_ids()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;

-- 5. The counters of the top bar, on every screen. The badge shows "99+", so counting stops at 100.
create or replace function public.header_info() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'full_name', p.full_name,
    'email', p.email,
    'last_context', p.last_context,
    'notifications', (select count(*) from public.notification n where n.user_id = auth.uid() and n.read_at is null),
    'live', public.live_count(),
    'chat', (
      select count(*) from (
        select 1
        from (select m.id, coalesce((select r.last_read_at from public.chat_read r
                                     where r.channel_id = m.id and r.user_id = auth.uid()), '-infinity') as seen
              from public.my_chat_channels() m(id)) mine
        cross join lateral (
          select 1 from public.chat_message x
          where x.channel_id = mine.id and x.created_at > mine.seen and x.author_id is distinct from auth.uid()
          limit 100) unread
        limit 100) capped
    )
  )
  from public.profile p
  where p.id = auth.uid()
$$;
create index if not exists notification_unread_idx on public.notification (user_id) where read_at is null;

create or replace function public.my_channels()
 returns table(id uuid, kind text, title text, subtitle text, last_body text, last_at timestamptz, unread bigint, group_id uuid)
language sql stable security definer set search_path = public as $$
  with mine as (
    select c.* from public.chat_channel c where c.id in (select public.my_chat_channels())
    union
    -- group chats not opened yet: groups the user trains, manages or plays in this season
    select null::uuid, 'group', g.id, null, null, null
    from public.training_group g
    join public.season s on s.id = g.season_id and s.is_current
    where not exists (select 1 from public.chat_channel c where c.kind = 'group' and c.group_id = g.id)
      and (g.id = any ((select public.my_trained_groups())::uuid[])
        or g.id in (select gm.group_id from public.group_member gm
                    where gm.player_id = any ((select public.my_voice_players())::uuid[]) and public.in_range(gm.valid_from, gm.valid_to)))
  )
  select m.id, m.kind,
         case when m.kind = 'group' then g.name
              when m.staff_id = auth.uid() then p.first_name || ' ' || p.last_name
              else coalesce(st.full_name, st.email) end,
         case when m.kind = 'group' then coalesce(cl.name, pr.name, w.name)
              when m.staff_id = auth.uid() then null
              else p.first_name || ' ' || p.last_name end,
         lm.body, lm.created_at,
         (select count(*) from public.chat_message x
          where x.channel_id = m.id and x.author_id is distinct from auth.uid()
            and x.created_at > coalesce((select last_read_at from public.chat_read r
                                         where r.channel_id = m.id and r.user_id = auth.uid()), '-infinity')),
         m.group_id
  from mine m
  left join public.training_group g on g.id = m.group_id
  left join public.club cl on cl.id = g.club_id
  left join public.province pr on pr.id = g.province_id
  left join public.wing w on w.id = g.wing_id
  left join public.player p on p.id = m.player_id
  left join public.profile st on st.id = m.staff_id
  left join lateral (select body, created_at from public.chat_message x where x.channel_id = m.id
                     order by created_at desc limit 1) lm on true
  order by lm.created_at desc nulls last, 3
$$;

-- 6. Lists that went through every row of the table.
create or replace function public.my_events()
 returns table(id uuid, kind public.event_kind, name text, date date, location text, club_name text, player_count bigint, match_count bigint,
               can_edit boolean, from_tabt boolean, home_team text, away_team text, score text, rated_count bigint, country text, level text, age_category text)
language sql stable security definer set search_path = public as $$
  with me as materialized (
    select public.is_admin() as admin, public.my_scope_clubs('matches') as clubs, public.vis('matches') as level
  ),
  -- Players whose matches the caller sees: self, children, and the players of one's groups (see can_view_event).
  players as materialized (
    select p.id from public.player p, me where me.level <> 'none' and p.user_id = auth.uid() and public.self_ok(p.id)
    union
    select pc.player_id from public.parent_child pc, me where me.level <> 'none' and pc.parent_id = auth.uid() and public.family_ok(pc.player_id)
    union
    select gm.player_id from public.group_member gm, me
    where me.level <> 'none' and public.ctx_role() not in ('player', 'parent')
      and gm.group_id = any ((select public.my_trained_groups())::uuid[]) and public.in_range(gm.valid_from, gm.valid_to)
  ),
  linked as materialized (
    select ec.event_id from public.event_coach ec join public.event e on e.id = ec.event_id
    where ec.user_id = auth.uid() and public.ctx_covers_club(e.club_id)
    union
    select ep.event_id from public.event_player ep join players on players.id = ep.player_id
    union
    select e.id from public.event e where e.created_by = auth.uid() and public.ctx_covers_club(e.club_id)
  ),
  latest as materialized (
    select e.* from public.event e cross join me
    where me.admin or e.club_id = any (me.clubs) or e.id in (select event_id from linked)
    order by e.date desc, e.name
    limit 300
  )
  select e.id, e.kind, e.name, e.date, e.location, c.name,
         (select count(*) from public.event_player ep where ep.event_id = e.id),
         (select count(*) from public.match m where m.event_id = e.id),
         e.tabt_unique_id is null and public.can_edit_event(e.id),
         e.tabt_unique_id is not null, e.home_team, e.away_team, e.score,
         (select count(distinct r.match_id) from public.match m join public.match_rating r on r.match_id = m.id where m.event_id = e.id),
         e.country, e.level, e.age_category
  from latest e
  join public.club c on c.id = e.club_id
  order by e.date desc, e.name
$$;

create or replace function public.my_plannable_groups()
 returns table(id uuid, name text, owner_name text, player_count bigint)
language sql stable set search_path = public as $$
  select g.id, g.name, coalesce(c.name, pr.name, w.name),
         (select count(*) from public.group_member gm where gm.group_id = g.id and public.in_range(gm.valid_from, gm.valid_to))
  from public.training_group g
  left join public.club c on c.id = g.club_id
  left join public.province pr on pr.id = g.province_id
  left join public.wing w on w.id = g.wing_id
  where g.id = any ((select public.my_plannable_group_ids())::uuid[])
  order by coalesce(c.name, pr.name, w.name), g.name
$$;

create or replace function public.my_camps()
 returns table(camp_id uuid, title text, details text, starts_on date, ends_on date, location text, price_cents integer, deadline date, organiser text,
               player_id uuid, player text, status text, reference text, paid_at date, iban text, account_name text, paid_cents integer)
language sql stable security definer set search_path = public as $$
  with mine as (
    select p.id, p.first_name || ' ' || p.last_name name, p.club_id from public.player p
    where p.id = any ((select public.my_voice_players())::uuid[]) and p.active and p.deleted_at is null
  )
  select c.id, c.title, c.details, c.starts_on, c.ends_on, c.location, c.price_cents, c.deadline,
         case c.org_kind when 'club' then (select name from public.club where id = c.org_id)
                         when 'province' then (select name from public.province where id = c.org_id)
                         else (select name from public.wing where id = c.org_id) end,
         m.id, m.name, coalesce(cp.status, 'open'), cp.reference, cp.paid_at,
         coalesce(c.iban, fi.iban), coalesce(c.account_name, fi.account_name), coalesce(cp.paid_cents, 0)
  from public.camp c
  left join public.club_finance fi on c.org_kind = 'club' and fi.club_id = c.org_id
  join mine m on exists (select 1 from public.camp_participant x where x.camp_id = c.id and x.player_id = m.id)
              or (c.org_kind = 'club' and c.open_to_club and c.org_id = m.club_id)
  left join public.camp_participant cp on cp.camp_id = c.id and cp.player_id = m.id
  where c.ends_on >= (now() at time zone 'Europe/Brussels')::date - 30
  order by c.starts_on, m.name
$$;

create or replace function public.my_fees()
 returns table(id uuid, club text, player text, plan text, season text, amount_cents integer, reference text, due_date date, paid_at date,
               iban text, account_name text, paid_cents integer)
language sql stable security definer set search_path = public as $$
  select m.id, c.name, p.first_name || ' ' || p.last_name, f.name, f.season, m.amount_cents, m.reference,
         f.due_date, m.paid_at, fi.iban, coalesce(fi.account_name, c.name), m.paid_cents
  from public.member_fee m
  join public.fee_plan f on f.id = m.plan_id
  join public.player p on p.id = m.player_id
  join public.club c on c.id = m.club_id
  left join public.club_finance fi on fi.club_id = m.club_id
  where m.player_id = any ((select public.my_family_players())::uuid[]) and public.is_my_player(m.player_id)
  order by m.paid_at is not null, f.due_date nulls last, p.first_name
$$;

-- Only players of a provincial or wing selection can be followed: look at those first, not at the whole club.
create or replace function public.can_follow_event(p_event uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists (
    select 1 from public.event e
    where e.id = p_event and (public.is_admin() or public.is_club_member(e.club_id) or public.can_view_event(e.id)
      or exists (select 1 from public.training_group g
                 join public.group_member gm on gm.group_id = g.id
                 join public.player p on p.id = gm.player_id
                 where g.club_id is null and p.club_id = e.club_id and p.active
                   and public.follows_selection_player(p.id)))
  );
end
$$;

-- The matches of a day the caller may comment on, in one call (was one call per match).
create function public.commentable_matches(p_event uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select m.id from public.match m where m.event_id = p_event and public.can_comment_match(m.id)
$$;
revoke all on function public.commentable_matches(uuid) from public, anon;
grant execute on function public.commentable_matches(uuid) to authenticated, service_role;

-- 7. The table rules first try the quick answer (admin, or a row of one's own club), worked out once
--    per query. Only the other rows still need the full check. The rules themselves stay the same.
alter policy player_select on public.player using (
  (select public.is_admin()) or (deleted_at is null and club_id = any ((select public.my_scope_clubs('players'))::uuid[]))
  or public.can_view_player(id));
alter policy event_select on public.event using (
  (select public.is_admin()) or created_by = (select auth.uid()) or club_id = any ((select public.my_scope_clubs('matches'))::uuid[])
  or public.has_club_role(club_id, array['club_manager', 'head_trainer', 'coach']::public.app_role[])
  or public.can_view_event(id) or (kind = 'interclub' and public.can_manage_interclub(club_id)));
alter policy event_player_select on public.event_player using ((select public.is_admin()) or public.can_view_event(event_id));
alter policy group_select on public.training_group using (
  (select public.is_admin()) or club_id = any ((select public.my_scope_clubs('groups'))::uuid[])
  or public.can_create_group(club_id, province_id, wing_id) or public.can_view_group(id));
alter policy group_member_select on public.group_member using ((select public.is_admin()) or public.can_view_group(group_id));
alter policy training_select on public.training using (
  (select public.is_admin()) or trainer_id = (select auth.uid()) or public.can_view_group(group_id) or public.can_view_training(id));
alter policy match_select on public.match using ((select public.is_admin()) or (public.can_view_event(event_id) and public.can_view_player_details(player_id)));
alter policy attendance_select on public.attendance using ((select public.is_admin()) or public.can_view_player_details(player_id));
alter policy exercise_select on public.exercise using (owner_id is null or public.can_view_exercise(id));
alter policy profile_select on public.profile using (id = (select auth.uid()) or (select public.is_admin()) or public.can_view_profile(id));
