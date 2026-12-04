-- Interclub preparation: the opposing line-up is only given just before the match, so the app
-- guesses it from earlier match days: how often each player played in the team's last 3 match days.
alter table public.event_opponent add column if not exists recent integer not null default 0;
alter table public.event_opponent add column if not exists last_date date;

create or replace function public.interclub_preparation(p_event uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  if not public.can_prepare_event(p_event) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  with ev as (select * from public.event where id = p_event),
  ours as (
    select p.id, p.first_name, p.last_name, p.ranking, p.member_number,
           coalesce(tp.appearances, 0) as appearances, a.status::text as availability, a.note as availability_note
    from public.player p
    left join public.team_players(p_event) tp on tp.player_id = p.id
    left join public.event_availability a on a.event_id = p_event and a.player_id = p.id
    where p.club_id = (select club_id from ev)
      and (tp.player_id is not null or a.player_id is not null)
  ),
  theirs as (
    select o.member, o.name, o.ranking, o.appearances, o.recent, o.last_date,
           row_number() over (order by o.recent desc, o.appearances desc, o.last_date desc nulls last) as likely_rank
    from public.event_opponent o where o.event_id = p_event
  ),
  pairs as (
    select g.player_id, g.member, count(*)::int as played, count(*) filter (where g.won)::int as won
    from (
      select m.player_id, m.opponent_member as member, m.won from public.match m
      where m.player_id in (select id from ours) and m.opponent_member in (select member from theirs)
      union all
      select r.player_id, r.opponent_member, r.won from public.tabt_result r
      where r.player_id in (select id from ours) and r.opponent_member in (select member from theirs)
    ) g
    group by g.player_id, g.member
  )
  select jsonb_build_object(
    'own_team', (select public.event_own_team(ev) from ev),
    'opponent_team', (select case when ev.is_home then ev.away_team else ev.home_team end from ev),
    'ours', coalesce((select jsonb_agg(jsonb_build_object(
                'id', o.id, 'name', o.first_name || ' ' || o.last_name, 'ranking', o.ranking,
                'appearances', o.appearances, 'availability', o.availability, 'note', o.availability_note)
              order by public.ranking_value(o.ranking) nulls last, o.last_name) from ours o), '[]'),
    'theirs', coalesce((select jsonb_agg(jsonb_build_object(
                'member', t.member, 'name', t.name, 'ranking', t.ranking, 'appearances', t.appearances,
                'recent', t.recent, 'last_date', t.last_date, 'likely', t.likely_rank <= 4 and t.recent > 0)
              order by t.likely_rank) from theirs t), '[]'),
    'pairs', coalesce((select jsonb_agg(to_jsonb(x)) from pairs x), '[]')
  ) into v;
  return v;
end;
$$;
