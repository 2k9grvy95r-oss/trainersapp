-- Match statistics of one player (second dashboard card and the statistics page):
-- results per opponent ranking, against stronger/equal/weaker players, home and away,
-- per kind and per month, sets, deciding sets and the best wins. Runs with the rights
-- of the caller.

-- Interclub: was the player's club the home team? Filled by the TabT import.
alter table public.event add column is_home boolean;

-- Order of the Belgian rankings: A (strongest) .. E6, then NG. Lower = stronger.
create function public.ranking_value(p_ranking text) returns integer
language sql immutable as $$
  select case
    when p_ranking is null or btrim(p_ranking) = '' then null
    when upper(btrim(p_ranking)) in ('NG', 'NC') then 100
    when upper(btrim(p_ranking)) ~ '^A' then 0
    when upper(btrim(p_ranking)) ~ '^[B-E][0-9]$'
      then (ascii(upper(left(btrim(p_ranking), 1))) - ascii('A')) * 10 + right(btrim(p_ranking), 1)::int
    else null end
$$;

create function public.player_match_stats(p_player uuid, p_from date, p_to date) returns jsonb
language plpgsql stable set search_path = public as $$
declare
  v_own integer;
begin
  if p_to < p_from or p_to - p_from > 3700 then
    raise exception 'invalid period' using errcode = '22023';
  end if;
  if public.player_access(p_player) is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select public.ranking_value(ranking) into v_own from public.player where id = p_player;

  return (
    with g as (
      select m.id, m.won, m.sets, m.opponent_name, m.opponent_ranking, e.kind, e.date, e.is_home, e.id as event_id,
             public.ranking_value(m.opponent_ranking) as opp_value,
             (select count(*) from unnest(m.sets) s where split_part(s, '-', 1)::int > split_part(s, '-', 2)::int) as sets_won,
             (select count(*) from unnest(m.sets) s where split_part(s, '-', 1)::int < split_part(s, '-', 2)::int) as sets_lost,
             (select count(*) from unnest(m.sets) s
                where abs(split_part(s, '-', 1)::int - split_part(s, '-', 2)::int) = 2) as close_sets,
             (select count(*) from unnest(m.sets) s
                where abs(split_part(s, '-', 1)::int - split_part(s, '-', 2)::int) = 2
                  and split_part(s, '-', 1)::int > split_part(s, '-', 2)::int) as close_won
      from public.match m join public.event e on e.id = m.event_id
      where m.player_id = p_player and e.date between p_from and p_to and m.won is not null
        and coalesce(array_to_string(m.sets, ','), '') ~ '^([0-9]+-[0-9]+(,|$))*$'
    )
    select jsonb_build_object(
      'period', jsonb_build_object('from', p_from, 'to', p_to),
      'own_ranking', (select ranking from public.player where id = p_player),
      'played', (select count(*) from g),
      'won', (select count(*) from g where won),
      'sets_won', (select coalesce(sum(sets_won), 0) from g),
      'sets_lost', (select coalesce(sum(sets_lost), 0) from g),
      'close_sets', (select coalesce(sum(close_sets), 0) from g),
      'close_won', (select coalesce(sum(close_won), 0) from g),
      -- A deciding set: the match went the full distance (3-2 or 2-1 in sets).
      'deciding', (select jsonb_build_object('played', count(*), 'won', count(*) filter (where won)) from g
                   where sets_won + sets_lost >= 3 and abs(sets_won - sets_lost) = 1),
      'per_ranking', coalesce((
        select jsonb_agg(jsonb_build_object('ranking', x.ranking, 'played', x.played, 'won', x.won) order by x.v nulls last, x.ranking)
        from (select coalesce(upper(btrim(opponent_ranking)), '?') as ranking, min(opp_value) as v,
                     count(*) as played, count(*) filter (where won) as won
              from g group by 1) x), '[]'),
      'strength', (
        select jsonb_build_object(
          'stronger', jsonb_build_object('played', count(*) filter (where opp_value < v_own), 'won', count(*) filter (where opp_value < v_own and won)),
          'equal', jsonb_build_object('played', count(*) filter (where opp_value = v_own), 'won', count(*) filter (where opp_value = v_own and won)),
          'weaker', jsonb_build_object('played', count(*) filter (where opp_value > v_own), 'won', count(*) filter (where opp_value > v_own and won)))
        from g where v_own is not null and opp_value is not null),
      'home_away', (
        select jsonb_build_object(
          'home', jsonb_build_object('played', count(*) filter (where is_home), 'won', count(*) filter (where is_home and won)),
          'away', jsonb_build_object('played', count(*) filter (where not is_home), 'won', count(*) filter (where not is_home and won)))
        from g where kind = 'interclub'),
      'per_kind', coalesce((
        select jsonb_agg(jsonb_build_object('kind', kind, 'played', n, 'won', w) order by kind)
        from (select kind, count(*) as n, count(*) filter (where won) as w from g group by kind) x), '[]'),
      'per_month', coalesce((
        select jsonb_agg(jsonb_build_object('month', month, 'played', n, 'won', w) order by month)
        from (select date_trunc('month', date)::date as month, count(*) as n, count(*) filter (where won) as w from g group by 1) x), '[]'),
      -- Best wins: against the strongest opponents.
      'best_wins', coalesce((
        select jsonb_agg(jsonb_build_object('opponent', x.opponent_name, 'ranking', x.opponent_ranking, 'date', x.date,
                                            'event_id', x.event_id, 'sets', x.sets))
        from (select * from g where won and opp_value is not null order by opp_value, date desc limit 5) x), '[]'),
      -- Opponents met most often.
      'opponents', coalesce((
        select jsonb_agg(jsonb_build_object('opponent', x.opponent_name, 'ranking', x.ranking, 'played', x.n, 'won', x.w)
                         order by x.n desc, x.opponent_name)
        from (select opponent_name, max(opponent_ranking) as ranking, count(*) as n, count(*) filter (where won) as w
              from g where opponent_name is not null group by opponent_name having count(*) > 1
              order by count(*) desc, opponent_name limit 8) x), '[]')
    )
  );
end;
$$;
revoke execute on function public.player_match_stats(uuid, date, date) from public, anon;
grant execute on function public.player_match_stats(uuid, date, date) to authenticated;
