-- Status of a member, as the VTTL knows them (Intern Reglement 9.2.1.1): competition, leisure
-- ("vrijetijd"), reserve ("recreant-reserve", at most 3 interclub matches) or recreational (none).
-- TabT gives a letter per member (nightly import): R = reserve, V = leisure, D = dual affiliation.
-- The club can choose another status; without a choice the letter counts.
alter table public.player
  add column tabt_status text check (char_length(tabt_status) <= 5),
  add column member_status text check (member_status in ('competition', 'leisure', 'reserve', 'recreational'));
alter table public.player
  add column membership text generated always as (coalesce(member_status, case
    when tabt_status is null then null
    when tabt_status = 'R' then 'reserve'
    when tabt_status = 'V' then 'leisure'
    else 'competition' end)) stored;

-- The club chooses the status of its members: {"<player id>": "reserve", "<player id>": null}.
create function public.set_member_statuses(p_club uuid, p_statuses jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  if not public.club_admin(p_club) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.player p set member_status = s.value
  from jsonb_each_text(p_statuses) s
  where p.id = s.key::uuid and p.club_id = p_club and p.member_status is distinct from s.value;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function public.set_member_statuses(uuid, jsonb) from public, anon;
grant execute on function public.set_member_statuses(uuid, jsonb) to authenticated;

-- The lineup board also knows the status, a dual affiliation, and how many normal interclub matches
-- somebody has played this season (without cup and leisure).
create or replace function public.interclub_board(p_club uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_start date;
  v_end date;
begin
  if not public.can_manage_interclub(p_club) then
    return null;
  end if;
  select s.starts_on, s.ends_on into v_start, v_end from public.season s where s.is_current;
  v_start := coalesce(v_start, make_date(extract(year from p_from)::int - case when extract(month from p_from) < 7 then 1 else 0 end, 7, 1));
  v_end := coalesce(v_end, v_start + interval '1 year' - interval '1 day');
  return jsonb_build_object(
    'matches', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'date', e.date, 'time', to_char(e.start_time, 'HH24:MI'), 'week', e.week_name,
        'category', public.interclub_category(e.division),
        'team', public.event_our_team(e), 'opponent', coalesce(e.opponent_club, case when e.is_home then e.away_team else e.home_team end),
        'is_home', e.is_home, 'division', e.division, 'score', e.score,
        'team_id', t.id,
        'size', coalesce(t.size, case when public.interclub_category(e.division) = 'men' then 4 else 3 end),
        'published', (select s.published_at from public.interclub_lineup_state s where s.event_id = e.id),
        'note', (select s.note from public.interclub_lineup_state s where s.event_id = e.id),
        'lineup', coalesce((select jsonb_agg(jsonb_build_object('player', l.player_id, 'position', l.position, 'status', l.status) order by l.position)
                            from public.interclub_lineup l where l.event_id = e.id), '[]'))
        order by public.event_our_team(e), e.date, e.start_time)
      from public.event e
      left join public.interclub_team t on t.id = public.interclub_team_of(e)
      where e.club_id = p_club and e.kind = 'interclub' and e.date between p_from and p_to), '[]'),
    'players', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.first_name || ' ' || p.last_name, 'ranking', p.ranking, 'index', p.list_index,
        'affiliated', p.member_number is not null, 'number', p.member_number,
        'status', p.membership, 'dual', coalesce(p.tabt_status = 'D', false),
        'official', (select count(distinct e.id) from public.match mt join public.event e on e.id = mt.event_id
                     where mt.player_id = p.id and e.kind = 'interclub' and e.date between v_start and v_end and e.date < p_from
                       and public.interclub_category(e.division) not in ('cup', 'leisure')),
        'teams', coalesce((select jsonb_agg(tp.team_id) from public.interclub_team_player tp where tp.player_id = p.id), '[]'),
        'weekdays', coalesce((select jsonb_agg(w.weekday order by w.weekday) from public.player_weekday_rule w where w.player_id = p.id), '[]'),
        'absences', coalesce((select jsonb_agg(jsonb_build_object('from', a.from_date, 'to', a.to_date))
                              from public.absence a where a.player_id = p.id and a.to_date >= p_from and a.from_date <= p_to), '[]'),
        'availability', coalesce((select jsonb_object_agg(av.event_id, av.status)
                                  from public.event_availability av join public.event e on e.id = av.event_id
                                  where av.player_id = p.id and e.date between p_from and p_to), '{}'),
        'played', coalesce((select jsonb_object_agg(x.team, x.n) from (
                              select coalesce(public.event_our_team(e), '') team, count(distinct e.id) n
                              from public.match mt join public.event e on e.id = mt.event_id
                              where mt.player_id = p.id and e.kind = 'interclub' and e.club_id = p_club
                                and e.date between v_start and v_end and e.date < p_from
                              group by 1) x), '{}'))
        order by p.last_name, p.first_name)
      from public.player p
      where p.club_id = p_club and p.active and p.deleted_at is null), '[]'));
end;
$$;

-- The status in the export of a player (GDPR).
alter function public.personal_data_export(uuid) rename to personal_data_export_v4;
revoke execute on function public.personal_data_export_v4(uuid) from public, anon, authenticated;
create function public.personal_data_export(p_player uuid) returns jsonb
language sql security definer set search_path = public as $$
  select public.personal_data_export_v4(p_player) || jsonb_build_object(
    'statuut', (select jsonb_build_object('status', p.membership, 'tabt_status', p.tabt_status) from public.player p where p.id = p_player));
$$;
revoke execute on function public.personal_data_export(uuid) from public, anon;
grant execute on function public.personal_data_export(uuid) to authenticated;

notify pgrst, 'reload schema';
