-- Analysis per player and suggested exercises (rule based, no external service).
-- Sources (last p_days, compared with the period before): quick aspect scores after
-- trainings, stars per exercise (technique), coach ratings of matches, overall tournament
-- reviews and the coaches' work points. Work points are matched on keywords to a "focus",
-- and each focus to the cards in the exercise bank that train it.

create table public.focus_area (
  code text primary key,
  name_nl text not null,
  name_fr text not null,
  name_en text not null,
  keywords text[] not null default '{}',     -- lower case; matched as words in work points
  text_pattern text,                         -- regex on the card text (Dutch card language)
  card_type public.card_type,
  attack_defense public.attack_defense,
  position smallint not null default 0
);
alter table public.focus_area enable row level security;
create policy focus_area_read on public.focus_area for select to authenticated using (true);
create policy focus_area_admin on public.focus_area for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

insert into public.focus_area (code, name_nl, name_fr, name_en, keywords, text_pattern, card_type, attack_defense, position) values
  ('serve', 'Opslag', 'Service', 'Serve', '{opslag,opslagen,service,serve,serveren,servir}', 'opslag|serveert', null, null, 1),
  ('return', 'Terugslag van opslag', 'Remise de service', 'Return', '{return,terugslag,terugslaan,retour,remise}', 'terugslag|opslag', null, null, 2),
  ('backhand', 'Rughand', 'Revers', 'Backhand', '{rughand,backhand,rh,revers}', '\mrughand\M|\mrh\M', null, null, 3),
  ('forehand', 'Voorhand', 'Coup droit', 'Forehand', '{voorhand,forehand,vh,coup}', '\mvoorhand\M|\mvh\M', null, null, 4),
  ('topspin', 'Topspin', 'Topspin', 'Topspin', '{topspin,overspin,spin,lift}', 'topspin|overspin', null, null, 5),
  ('block', 'Block', 'Bloc', 'Block', '{block,blok,blokken,bloc,blocage}', 'block', null, null, 6),
  ('push', 'Snijden / push', 'Poussette', 'Push', '{push,snijden,snij,onderspin,poussette}', 'snijden|push|onderspin', null, null, 7),
  ('flip', 'Flip', 'Flip', 'Flick', '{flip,flick}', 'flip', null, null, 8),
  ('counter', 'Contra', 'Contre', 'Counter', '{contra,counter,contre}', 'contra', null, null, 9),
  ('short_game', 'Kort spel', 'Jeu court', 'Short game', '{kort,korte,stopbal,short,court}', 'korte|\mkort\M|stopbal', null, null, 10),
  ('footwork', 'Voetenwerk', 'Jeu de jambes', 'Footwork', '{voetenwerk,verplaatsing,verplaatsen,benen,footwork,jambes,déplacement}', null, 'footwork', null, 11),
  ('control', 'Controle en regelmaat', 'Contrôle et régularité', 'Control and consistency', '{controle,regelmaat,regelmatig,fouten,constant,consistency,régularité,contrôle}', null, 'control', null, 12),
  ('tactics', 'Tactiek', 'Tactique', 'Tactics', '{tactiek,tactisch,tactische,plaatsing,keuze,tactic,tactique}', null, 'tactical', null, 13),
  ('attack', 'Aanval en afmaken', 'Attaque', 'Attack', '{aanval,aanvallen,afmaken,smash,attack,attaque}', null, null, 'attack', 14),
  ('defense', 'Verdediging', 'Défense', 'Defence', '{verdediging,verdedigen,lob,defense,défense}', null, null, 'defense', 15),
  ('match_play', 'Wedstrijdvorm', 'Forme de match', 'Match play', '{wedstrijd,mentaal,druk,spanning,stress,concentratie,match,mental}', 'uitspelen|vrij', 'tactical', null, 16);

-- Weak aspect → focus.
create function public.aspect_focus(p_aspect text) returns text
language sql immutable as $$
  select case p_aspect when 'technique' then 'control' when 'tactics' then 'tactics'
    when 'physical' then 'footwork' when 'mental' then 'match_play' end
$$;

-- All scores of a player as (aspect, stars, day): one row per rating.
create function public.player_scores(p_player uuid, p_from date)
returns table (aspect text, stars numeric, day date)
language sql stable security definer set search_path = public as $$
  select r.aspect::text, r.stars::numeric, r.rated_on from public.player_aspect_rating r
  where r.player_id = p_player and r.rated_on >= p_from
  union all
  select 'technique', r.stars::numeric, r.rated_at::date from public.player_exercise_rating r
  where r.player_id = p_player and r.rated_at >= p_from
  union all
  select mr.aspect::text, mr.stars::numeric, e.date from public.match_rating mr
  join public.match m on m.id = mr.match_id join public.event e on e.id = m.event_id
  where m.player_id = p_player and e.date >= p_from
  union all
  select a.aspect, a.stars, e.date
  from public.event_review r join public.event e on e.id = r.event_id
  cross join lateral (values ('technique', r.technique), ('tactics', r.tactics), ('physical', r.physical),
                             ('mental', r.mental), ('behaviour', r.behaviour)) as a(aspect, stars)
  where r.player_id = p_player and e.date >= p_from and a.stars is not null
$$;

-- Work point texts of a player since p_from.
create function public.player_work_points(p_player uuid, p_from date)
returns table (text text, day date, source text)
language sql stable security definer set search_path = public as $$
  select n.text, e.date, 'match' from public.match_note n
  join public.match m on m.id = n.match_id join public.event e on e.id = m.event_id
  where m.player_id = p_player and n.kind = 'work_point' and e.date >= p_from
  union all
  select r.work_points, e.date, 'review' from public.event_review r join public.event e on e.id = r.event_id
  where r.player_id = p_player and r.work_points is not null and e.date >= p_from
  union all
  select r.note, r.rated_at::date, 'training' from public.player_exercise_rating r
  where r.player_id = p_player and r.note is not null and r.stars <= 3 and r.rated_at >= p_from
  union all
  select mr.note, e.date, 'match' from public.match_rating mr
  join public.match m on m.id = mr.match_id join public.event e on e.id = m.event_id
  where m.player_id = p_player and mr.note is not null and mr.stars <= 3 and e.date >= p_from
$$;

-- What a player should work on: focus code, weight and why.
create function public.player_focus(p_player uuid, p_days integer default 90)
returns table (code text, weight numeric, reason text, detail text)
language sql stable security definer set search_path = public as $$
  with since as (select current_date - p_days as d),
  words as (
    select w.text, w.day, w.source,
           regexp_split_to_array(lower(w.text), '[^[:alnum:]À-ÿ]+') as tokens
    from public.player_work_points(p_player, (select d from since)) w
  ),
  from_words as (
    select f.code, 3.0 as weight, 'work_point' as reason, w.text as detail
    from words w join public.focus_area f on f.keywords && w.tokens
  ),
  aspects as (
    select s.aspect, avg(s.stars) as avg_stars, count(*) as n
    from public.player_scores(p_player, (select d from since)) s group by s.aspect
  ),
  from_aspects as (
    select public.aspect_focus(a.aspect) as code, (3.5 - a.avg_stars) * 2 as weight, 'weak_aspect' as reason, a.aspect as detail
    from aspects a where a.avg_stars < 3.5 and public.aspect_focus(a.aspect) is not null
  ),
  hard_cards as (
    select e.id, e.card_type, avg(r.stars) as avg_stars,
           coalesce(e.number::text || coalesce(e.variant, ''), e.title) as label
    from public.player_exercise_rating r
    join public.training_exercise te on te.id = r.training_exercise_id
    join public.exercise e on e.id = te.exercise_id
    where r.player_id = p_player and r.rated_at >= (select d from since)
    group by e.id
    having avg(r.stars) <= 2.5
  ),
  from_cards as (
    select f.code, 1.5 as weight, 'hard_exercise' as reason, h.label as detail
    from hard_cards h join public.focus_area f on f.card_type = h.card_type
  )
  select * from from_words union all select * from from_aspects union all select * from from_cards
$$;

-- The analysis shown on the player profile.
create function public.player_analysis(p_player uuid, p_days integer default 90) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_now date := current_date - p_days;
  v_before date := current_date - 2 * p_days;
begin
  if not coalesce(public.can_view_player_details(p_player), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'aspects', coalesce((
      select jsonb_agg(jsonb_build_object('aspect', x.aspect, 'avg', round(x.now_avg, 1), 'before', round(x.before_avg, 1), 'count', x.n)
                       order by x.now_avg)
      from (
        select s.aspect,
               avg(s.stars) filter (where s.day >= v_now) as now_avg,
               avg(s.stars) filter (where s.day < v_now) as before_avg,
               count(*) filter (where s.day >= v_now) as n
        from public.player_scores(p_player, v_before) s group by s.aspect
      ) x where x.n > 0), '[]'),
    'hard_exercises', coalesce((
      select jsonb_agg(jsonb_build_object('id', h.id, 'label', h.label, 'card_type', h.card_type, 'avg', round(h.avg_stars, 1), 'count', h.n)
                       order by h.avg_stars)
      from (
        select e.id, e.card_type, avg(r.stars) as avg_stars, count(*) as n,
               coalesce(e.number::text || coalesce(e.variant, ''), e.title) as label
        from public.player_exercise_rating r
        join public.training_exercise te on te.id = r.training_exercise_id
        join public.exercise e on e.id = te.exercise_id
        where r.player_id = p_player and r.rated_at >= v_now
        group by e.id having avg(r.stars) <= 2.5
        order by avg(r.stars) limit 5
      ) h), '[]'),
    'strong_exercises', coalesce((
      select jsonb_agg(jsonb_build_object('id', h.id, 'label', h.label, 'card_type', h.card_type, 'avg', round(h.avg_stars, 1)))
      from (
        select e.id, e.card_type, avg(r.stars) as avg_stars,
               coalesce(e.number::text || coalesce(e.variant, ''), e.title) as label
        from public.player_exercise_rating r
        join public.training_exercise te on te.id = r.training_exercise_id
        join public.exercise e on e.id = te.exercise_id
        where r.player_id = p_player and r.rated_at >= v_now
        group by e.id having avg(r.stars) >= 4
        order by avg(r.stars) desc limit 5
      ) h), '[]'),
    'focus', coalesce((
      select jsonb_agg(jsonb_build_object('code', f.code, 'weight', round(f.weight, 1), 'reasons', f.reasons) order by f.weight desc)
      from (
        select pf.code, sum(pf.weight) as weight,
               jsonb_agg(distinct jsonb_build_object('reason', pf.reason, 'detail', pf.detail)) as reasons
        from public.player_focus(p_player, p_days) pf group by pf.code
        order by sum(pf.weight) desc limit 5
      ) f), '[]'),
    'work_points', coalesce((
      select jsonb_agg(jsonb_build_object('text', w.text, 'day', w.day, 'source', w.source) order by w.day desc)
      from (select * from public.player_work_points(p_player, v_now) order by day desc limit 8) w), '[]')
  );
end;
$$;

-- Suggested cards for one or more players (a group): cards that train their focus areas,
-- easier variants of cards they struggle with; cards they already master are left out.
create function public.suggest_exercises(p_players uuid[], p_card_type public.card_type default null, p_limit integer default 8)
returns table (exercise_id uuid, number integer, variant text, title text, card_type public.card_type, level smallint,
               focus text, players integer, score numeric)
language sql stable security definer set search_path = public as $$
  with players as (
    select unnest(p_players) as id
  ), allowed as (
    select p.id from players p where public.can_view_player_details(p.id)
  ), focus as (
    select pf.code, sum(pf.weight) as weight, count(distinct a.id)::integer as n
    from allowed a cross join lateral public.player_focus(a.id) pf
    group by pf.code
  ), mastered as (
    select te.exercise_id from public.player_exercise_rating r
    join public.training_exercise te on te.id = r.training_exercise_id
    where r.player_id in (select id from allowed) and r.rated_at >= current_date - 90
    group by te.exercise_id having avg(r.stars) >= 4.5
  ), hard as (
    select te.exercise_id from public.player_exercise_rating r
    join public.training_exercise te on te.id = r.training_exercise_id
    where r.player_id in (select id from allowed) and r.rated_at >= current_date - 90
    group by te.exercise_id having avg(r.stars) <= 2.5
  ), candidates as (
    select e.id, f.code, f.weight, f.n,
           -- vary the order from day to day so trainers see new cards
           ('x' || substr(md5(e.id::text || current_date::text), 1, 8))::bit(32)::int as shuffle
    from public.exercise e
    join public.focus_area fa on
         (fa.card_type is null or fa.card_type = e.card_type)
     and (fa.attack_defense is null or fa.attack_defense = e.attack_defense)
     and (fa.text_pattern is null
          or lower(coalesce(e.ball_paths_text, '') || ' ' || coalesce(e.instruction, '') || ' ' ||
                   coalesce(e.title, '') || ' ' || coalesce(e.variation_text, '')) ~ fa.text_pattern
          or (fa.code = 'serve' and cardinality(e.serves) > 0))
    join focus f on f.code = fa.code
    where e.active and (e.owner_id is null or e.owner_id = auth.uid())
      and (p_card_type is null or e.card_type = p_card_type)
      and e.card_type <> 'warmup'
      and e.id not in (select exercise_id from mastered where exercise_id is not null)
      and e.id not in (select exercise_id from hard where exercise_id is not null)
  ), easier as (
    -- the base card or another variant of a card they struggle with
    select x.id, 'hard_exercise' as code, 2.0 as weight, 1 as n, 0 as shuffle
    from hard h join public.exercise he on he.id = h.exercise_id
    join public.exercise x on x.active and x.id <> he.id
      and (x.id = he.base_exercise_id or x.base_exercise_id = coalesce(he.base_exercise_id, he.id))
      and coalesce(x.level, 1) <= coalesce(he.level, 5)
    where (p_card_type is null or x.card_type = p_card_type)
  ), scored as (
    select c.id, (array_agg(c.code order by c.weight desc))[1] as focus,
           max(c.n) as players, sum(c.weight) as score, min(c.shuffle) as shuffle
    from (select * from candidates union all select * from easier) c
    group by c.id
  )
  select e.id, e.number, e.variant, e.title, e.card_type, e.level, s.focus, s.players, round(s.score, 1)
  from scored s join public.exercise e on e.id = s.id
  order by s.score desc, s.shuffle
  limit greatest(1, least(p_limit, 30))
$$;

-- For the training builder: the group's current players.
create function public.suggest_exercises_for_training(p_training uuid, p_card_type public.card_type default null, p_limit integer default 8)
returns table (exercise_id uuid, number integer, variant text, title text, card_type public.card_type, level smallint,
               focus text, players integer, score numeric)
language sql stable security definer set search_path = public as $$
  select s.* from public.suggest_exercises(
    array(select gm.player_id from public.training t
          join public.group_member gm on gm.group_id = t.group_id
          where t.id = p_training and public.in_range(gm.valid_from, gm.valid_to)),
    p_card_type, p_limit) s
  where public.can_edit_training(p_training)
$$;

-- The group's main focus areas, for the training page.
create function public.training_group_focus(p_training uuid)
returns table (code text, players integer, weight numeric)
language sql stable security definer set search_path = public as $$
  select pf.code, count(distinct gm.player_id)::integer, round(sum(pf.weight), 1)
  from public.training t
  join public.group_member gm on gm.group_id = t.group_id and public.in_range(gm.valid_from, gm.valid_to)
  cross join lateral public.player_focus(gm.player_id) pf
  where t.id = p_training and public.can_edit_training(p_training)
    and public.can_view_player_details(gm.player_id)
  group by pf.code
  order by sum(pf.weight) desc
  limit 5
$$;

revoke execute on function public.player_scores(uuid, date) from public, anon, authenticated;
revoke execute on function public.player_work_points(uuid, date) from public, anon, authenticated;
revoke execute on function public.player_focus(uuid, integer) from public, anon, authenticated;
revoke execute on function public.player_analysis(uuid, integer) from public, anon;
revoke execute on function public.suggest_exercises(uuid[], public.card_type, integer) from public, anon;
revoke execute on function public.suggest_exercises_for_training(uuid, public.card_type, integer) from public, anon;
revoke execute on function public.training_group_focus(uuid) from public, anon;
grant execute on function public.player_analysis(uuid, integer) to authenticated;
grant execute on function public.suggest_exercises(uuid[], public.card_type, integer) to authenticated;
grant execute on function public.suggest_exercises_for_training(uuid, public.card_type, integer) to authenticated;
grant execute on function public.training_group_focus(uuid) to authenticated;
