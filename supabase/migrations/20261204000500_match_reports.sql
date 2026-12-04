-- Reporting, step 3: interclub season overview per club (teams and players) and a
-- printable report per match day. Runs with the rights of the caller.

-- Club roles that may see the club's reports.
create function public.can_report_club(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
    or public.has_club_role(p_club, array['club_manager', 'head_trainer', 'coach', 'trainer']::public.app_role[])
$$;
revoke execute on function public.can_report_club(uuid) from public, anon;
grant execute on function public.can_report_club(uuid) to authenticated;

create function public.interclub_overview(p_club uuid, p_from date, p_to date) returns jsonb
language plpgsql stable set search_path = public as $$
begin
  if p_to < p_from or p_to - p_from > 3700 then
    raise exception 'invalid period' using errcode = '22023';
  end if;
  if not coalesce(public.can_report_club(p_club), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'period', jsonb_build_object('from', p_from, 'to', p_to),

    -- Played and won per kind (interclub, tournament, abroad).
    'kinds', coalesce((
      select jsonb_agg(jsonb_build_object('kind', x.kind, 'events', x.events, 'played', x.played, 'won', x.won) order by x.kind)
      from (
        select e.kind, count(distinct e.id) as events, count(m.id) as played, count(m.id) filter (where m.won) as won
        from public.event e left join public.match m on m.event_id = e.id
        where e.club_id = p_club and e.date between p_from and p_to
        group by e.kind) x), '[]'),

    -- Interclub teams, by division.
    'divisions', coalesce((
      select jsonb_agg(jsonb_build_object('division', x.division, 'events', x.events, 'played', x.played, 'won', x.won) order by x.division)
      from (
        select coalesce(e.division, '–') as division, count(distinct e.id) as events,
               count(m.id) as played, count(m.id) filter (where m.won) as won
        from public.event e left join public.match m on m.event_id = e.id
        where e.club_id = p_club and e.kind = 'interclub' and e.date between p_from and p_to
        group by 1) x), '[]'),

    -- Per player: results and average coach stars per aspect.
    'players', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'ranking', x.ranking, 'played', x.played, 'won', x.won,
                                          'pct', round(100.0 * x.won / nullif(x.played, 0)), 'aspects', x.aspects)
                       order by x.played desc, x.name)
      from (
        select p.id, p.last_name || ' ' || p.first_name as name, p.ranking,
               count(distinct m.id) as played, count(distinct m.id) filter (where m.won) as won,
               (select jsonb_object_agg(a.aspect, a.avg) from (
                  select mr.aspect::text as aspect, round(avg(mr.stars), 1) as avg
                  from public.match_rating mr join public.match m2 on m2.id = mr.match_id
                  join public.event e2 on e2.id = m2.event_id
                  where m2.player_id = p.id and e2.club_id = p_club and e2.date between p_from and p_to
                  group by mr.aspect) a) as aspects
        from public.match m
        join public.event e on e.id = m.event_id
        join public.player p on p.id = m.player_id
        where e.club_id = p_club and e.date between p_from and p_to
        group by p.id) x), '[]'),

    -- Match days, newest first, with how many games got a coach rating.
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'date', x.date, 'name', x.name, 'kind', x.kind, 'score', x.score,
                                          'division', x.division, 'played', x.played, 'won', x.won, 'rated', x.rated)
                       order by x.date desc)
      from (
        select e.id, e.date, e.name, e.kind, e.score, e.division,
               count(m.id) as played, count(m.id) filter (where m.won) as won,
               count(m.id) filter (where exists (select 1 from public.match_rating mr where mr.match_id = m.id)) as rated
        from public.event e left join public.match m on m.event_id = e.id
        where e.club_id = p_club and e.date between p_from and p_to
        group by e.id) x), '[]')
  );
end;
$$;
revoke execute on function public.interclub_overview(uuid, date, date) from public, anon;
grant execute on function public.interclub_overview(uuid, date, date) to authenticated;

-- Printing any report is logged: a player, a group, a club or a match day.
create function public.log_report_print(p_kind text, p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ok boolean;
begin
  v_ok := case p_kind
    when 'player' then public.player_access(p_id) is not null
    when 'group' then public.can_plan_group(p_id)
    when 'club' then public.can_report_club(p_id)
    when 'event' then public.can_view_event(p_id)
    else false end;
  if not coalesce(v_ok, false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform public.write_audit('PRINT_REPORT', case when p_kind = 'player' then p_id end,
    jsonb_build_object('kind', p_kind, 'id', p_id));
end;
$$;
revoke execute on function public.log_report_print(text, uuid) from public, anon;
grant execute on function public.log_report_print(text, uuid) to authenticated;
