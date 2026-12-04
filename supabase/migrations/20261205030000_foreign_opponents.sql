-- Foreign opponents and tournaments abroad (Nico, 2026-12-04, option A).
--   * A foreign opponent is not in TabT. The coach makes a record once (name, country, club,
--     foreign ranking, optionally an estimated Belgian ranking) and picks it again next time.
--   * A match against such an opponent gets opponent_member = 'X' || opponent.id, so
--     head-to-head, the opponent list and the preparation pages count it without changes.
--   * When a coach types a game by hand against a Belgian player, he can pick that player
--     from TabT: opponent_member = the TabT member number, like interclub games.
--   * Tournaments get a country, a level and an age category; per player a final result.
--   * Statistics: foreign rankings are grouped per country and only the estimated Belgian
--     ranking counts for stronger/equal/weaker.

-- ---------------------------------------------------------------------------
-- Who works with matches: admin or anyone with a staff role (not sparring).
-- ---------------------------------------------------------------------------
create or replace function public.is_match_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin() or exists (
    select 1 from public.role_assignment r
    where r.user_id = auth.uid() and r.role <> 'sparring' and public.in_range(r.valid_from, r.valid_to)
  )
$$;
revoke all on function public.is_match_staff() from public, anon;
grant execute on function public.is_match_staff() to authenticated;

-- ---------------------------------------------------------------------------
-- Foreign opponents.
-- ---------------------------------------------------------------------------
create table public.opponent (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  country text not null check (country ~ '^[A-Z]{2}$'),
  club text check (char_length(club) <= 120),
  ranking text check (char_length(ranking) <= 40),       -- as in that country, e.g. "1850 pt", "N12"
  ranking_be text check (ranking_be is null or public.ranking_value(ranking_be) is not null), -- estimate, e.g. "B4"
  ittf_id text check (ittf_id ~ '^[0-9]{1,10}$'),
  created_by uuid references public.profile (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index opponent_name_idx on public.opponent (lower(name));
create index opponent_created_by_idx on public.opponent (created_by);
alter table public.opponent enable row level security;

-- Shared by all staff (names of opponents appear in public results abroad anyway).
create policy opponent_select on public.opponent for select to authenticated
  using ((select public.is_match_staff()));
create policy opponent_insert on public.opponent for insert to authenticated
  with check ((select public.is_match_staff()) and created_by = (select auth.uid()));
create policy opponent_update on public.opponent for update to authenticated
  using ((select public.is_match_staff()))
  with check ((select public.is_match_staff()));
create policy opponent_delete on public.opponent for delete to authenticated
  using (public.is_admin() or created_by = (select auth.uid()));
grant select, insert, update, delete on public.opponent to authenticated;

alter table public.match add column opponent_id uuid references public.opponent (id) on delete set null;
create index match_opponent_id_idx on public.match (opponent_id);

-- Keep opponent_member, name and ranking in line with the chosen opponent.
create or replace function public.match_opponent_fill()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.opponent;
  p public.player;
begin
  -- Synced TabT games are filled by the import.
  if new.tabt_position is not null or new.tabt_key is not null then
    return new;
  end if;
  if new.opponent_id is not null then
    select * into o from public.opponent where id = new.opponent_id;
    new.opponent_member := 'X' || new.opponent_id::text;
    new.opponent_name := o.name;
    new.opponent_ranking := coalesce(nullif(btrim(new.opponent_ranking), ''), o.ranking);
  elsif new.opponent_member like 'X%' then
    -- The foreign opponent was removed: keep the typed name, drop the link.
    new.opponent_member := null;
  elsif new.opponent_member is not null then
    select * into p from public.player where member_number = new.opponent_member;
    if found then
      new.opponent_name := p.first_name || ' ' || p.last_name;
      new.opponent_ranking := coalesce(nullif(btrim(new.opponent_ranking), ''), p.ranking);
    else
      new.opponent_member := null;
    end if;
  end if;
  return new;
end;
$$;
create trigger match_opponent_fill before insert or update of opponent_id, opponent_member, opponent_name, opponent_ranking
  on public.match for each row execute function public.match_opponent_fill();

-- Search for an opponent when typing a game: foreign records and Belgian TabT players.
-- key = what goes into the match: 'X<uuid>' for a foreign opponent, else the member number.
create or replace function public.search_opponents(p_query text)
returns table (key text, name text, country text, club text, ranking text, ranking_be text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_words text[];
begin
  if not public.is_match_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  v_words := array_remove(regexp_split_to_array(lower(btrim(coalesce(p_query, ''))), '\s+'), '');
  if coalesce(array_length(v_words, 1), 0) = 0 or length(btrim(p_query)) < 2 then
    return;
  end if;
  return query
    (select 'X' || o.id::text, o.name, o.country, o.club, o.ranking, o.ranking_be
     from public.opponent o
     where (select bool_and(lower(o.name || ' ' || coalesce(o.club, '')) like '%' || w || '%') from unnest(v_words) w)
     order by o.name
     limit 10)
    union all
    (select p.member_number, p.first_name || ' ' || p.last_name, 'BE', c.name, p.ranking, null
     from public.player p join public.club c on c.id = p.club_id
     where p.member_number is not null and p.active
       and (select bool_and(lower(p.first_name || ' ' || p.last_name || ' ' || p.member_number) like '%' || w || '%') from unnest(v_words) w)
     order by p.last_name, p.first_name
     limit 10);
end;
$$;
revoke all on function public.search_opponents(text) from public, anon;
grant execute on function public.search_opponents(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Tournaments: country, level, age category; per player the final result.
-- ---------------------------------------------------------------------------
alter table public.event
  add column country text check (country ~ '^[A-Z]{2}$'),
  add column level text check (level in ('regional', 'national', 'international', 'ittf_wtt')),
  add column age_category text check (char_length(age_category) <= 40);

alter table public.event_player add column final_result text check (char_length(final_result) <= 60);

-- Coaches who may review the event (also TabT tournaments) set the final result.
create or replace function public.set_event_placing(p_event uuid, p_player uuid, p_placing text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (public.can_review_event(p_event) and public.can_rate_player(p_player)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.event_player set final_result = nullif(left(btrim(coalesce(p_placing, '')), 60), '')
  where event_id = p_event and player_id = p_player;
end;
$$;
revoke all on function public.set_event_placing(uuid, uuid, text) from public, anon;
grant execute on function public.set_event_placing(uuid, uuid, text) to authenticated;

-- Events list with the new columns.
drop function public.my_events();
create function public.my_events() returns table (
  id uuid, kind public.event_kind, name text, date date, location text,
  club_name text, player_count bigint, match_count bigint, can_edit boolean,
  from_tabt boolean, home_team text, away_team text, score text, rated_count bigint,
  country text, level text, age_category text
)
language sql stable security definer set search_path = public as $$
  select e.id, e.kind, e.name, e.date, e.location, c.name,
         (select count(*) from public.event_player ep where ep.event_id = e.id),
         (select count(*) from public.match m where m.event_id = e.id),
         public.can_edit_event(e.id) and e.tabt_unique_id is null,
         e.tabt_unique_id is not null, e.home_team, e.away_team, e.score,
         (select count(distinct r.match_id) from public.match m join public.match_rating r on r.match_id = m.id where m.event_id = e.id),
         e.country, e.level, e.age_category
  from public.event e
  join public.club c on c.id = e.club_id
  where public.can_view_event(e.id) or e.created_by = auth.uid()
  order by e.date desc, e.name
  limit 300
$$;
grant execute on function public.my_events() to authenticated;

-- Opponent list of a player: also the country of foreign opponents.
drop function public.player_opponents(uuid);
create function public.player_opponents(p_player uuid)
returns table (member text, name text, ranking text, played integer, won integer, last_date date, country text)
language sql
stable
set search_path = public
as $$
  with games as (
    select m.opponent_member as member, m.opponent_name as name, m.opponent_ranking as ranking, m.won, e.date
    from public.match m join public.event e on e.id = m.event_id
    where m.player_id = p_player and m.opponent_member is not null
    union all
    select r.opponent_member, r.opponent_name, r.opponent_ranking, r.won, r.date
    from public.tabt_result r
    where r.player_id = p_player and r.opponent_member is not null
  )
  select g.member,
         (array_agg(g.name order by g.date desc) filter (where g.name is not null))[1],
         (array_agg(g.ranking order by g.date desc) filter (where g.ranking is not null))[1],
         count(*)::int, count(*) filter (where g.won)::int, max(g.date),
         (select o.country from public.opponent o where g.member like 'X%' and o.id::text = substr(g.member, 2))
  from games g
  group by g.member
  order by count(*) desc, max(g.date) desc
$$;
grant execute on function public.player_opponents(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Statistics: foreign opponents per country; strength only via the Belgian estimate.
-- ---------------------------------------------------------------------------
create or replace function public.player_match_stats(p_player uuid, p_from date, p_to date) returns jsonb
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
    with g0 as (
      select m.id, m.won, m.sets, m.opponent_name, m.opponent_ranking, e.kind, e.date, e.is_home, e.id as event_id,
             o.country as opp_country, o.ranking_be as opp_ranking_be,
             (select count(*) from unnest(m.sets) s where split_part(s, '-', 1)::int > split_part(s, '-', 2)::int) as sets_won,
             (select count(*) from unnest(m.sets) s where split_part(s, '-', 1)::int < split_part(s, '-', 2)::int) as sets_lost,
             (select count(*) from unnest(m.sets) s
                where abs(split_part(s, '-', 1)::int - split_part(s, '-', 2)::int) = 2) as close_sets,
             (select count(*) from unnest(m.sets) s
                where abs(split_part(s, '-', 1)::int - split_part(s, '-', 2)::int) = 2
                  and split_part(s, '-', 1)::int > split_part(s, '-', 2)::int) as close_won
      from public.match m join public.event e on e.id = m.event_id
      left join public.opponent o on o.id = m.opponent_id
      where m.player_id = p_player and e.date between p_from and p_to and m.won is not null
        and coalesce(array_to_string(m.sets, ','), '') ~ '^([0-9]+-[0-9]+(,|$))*$'
    ),
    g as (
      select g0.*,
             case when opp_country is not null then public.ranking_value(opp_ranking_be)
                  else public.ranking_value(opponent_ranking) end as opp_value,
             case when opp_country is not null then '🌍 ' || opp_country
                  else coalesce(upper(btrim(opponent_ranking)), '?') end as ranking_group
      from g0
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
      'deciding', (select jsonb_build_object('played', count(*), 'won', count(*) filter (where won)) from g
                   where sets_won + sets_lost >= 3 and abs(sets_won - sets_lost) = 1),
      'scores', coalesce((
        select jsonb_agg(jsonb_build_object('score', x.score, 'won', x.won, 'count', x.n) order by x.won desc, x.sw desc, x.sl)
        from (select sets_won || '-' || sets_lost as score, won, sets_won as sw, sets_lost as sl, count(*) as n
              from g where sets_won + sets_lost > 0 group by sets_won, sets_lost, won) x), '[]'),
      -- Belgian rankings in order, then foreign opponents per country.
      'per_ranking', coalesce((
        select jsonb_agg(jsonb_build_object('ranking', x.ranking, 'played', x.played, 'won', x.won)
                         order by x.foreign_, x.v nulls last, x.ranking)
        from (select ranking_group as ranking, bool_or(opp_country is not null) as foreign_,
                     min(case when opp_country is null then opp_value end) as v,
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
      'best_wins', coalesce((
        select jsonb_agg(jsonb_build_object('opponent', x.opponent_name, 'ranking', x.opponent_ranking, 'date', x.date,
                                            'event_id', x.event_id, 'sets', x.sets, 'country', x.opp_country))
        from (select * from g where won and opp_value is not null order by opp_value, date desc limit 5) x), '[]'),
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
