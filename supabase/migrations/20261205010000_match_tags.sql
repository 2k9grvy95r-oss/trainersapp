-- Match tagging (option A of the video proposal): per point the coach taps the last stroke
-- of our player and what happened. Live at the table or while watching a video on the
-- coach's own device: the video itself never leaves that device, only the tags are stored
-- (with the second in the video, so a tag can jump back to that moment).
-- The tags feed the existing rule-based analysis (player_focus): strokes with many errors
-- become work points with suggested exercises, also in the training builder and in the
-- interclub preparation. The day before an interclub match the player (and parents) get
-- their work points as a notification.

create table public.match_point (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.match (id) on delete cascade,
  seq integer not null check (seq > 0),
  set_no smallint not null default 1 check (set_no between 1 and 7),
  stroke text not null check (stroke in ('serve', 'return', 'push', 'flip', 'short', 'topspin_fh', 'topspin_bh',
                                         'block', 'counter', 'smash', 'defense', 'other')),
  outcome text not null check (outcome in ('won', 'error_net', 'error_out', 'lost')),
  video_sec numeric(8, 1) check (video_sec >= 0),
  created_by uuid references public.profile (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (match_id, seq)
);
create index match_point_created_by_idx on public.match_point (created_by);

alter table public.match_point enable row level security;
-- Same people who see the match ratings (staff, the player, the parents).
create policy match_point_select on public.match_point for select to authenticated
  using (public.can_view_player_details(public.player_of_match(match_id)));
-- Same people who may rate or comment the match.
create policy match_point_write on public.match_point for all to authenticated
  using (public.can_comment_match(match_id))
  with check (public.can_comment_match(match_id));
grant select, insert, update, delete on public.match_point to authenticated;

-- Stroke → focus areas of the exercise bank (first one is the main one).
create or replace function public.stroke_focus(p_stroke text) returns text[]
language sql immutable as $$
  select case p_stroke
    when 'serve' then array['serve']
    when 'return' then array['return']
    when 'push' then array['push']
    when 'flip' then array['flip']
    when 'short' then array['short_game']
    when 'topspin_fh' then array['topspin', 'forehand']
    when 'topspin_bh' then array['topspin', 'backhand']
    when 'block' then array['block']
    when 'counter' then array['counter']
    when 'smash' then array['attack']
    when 'defense' then array['defense']
    else array[]::text[] end
$$;

-- Rule for a work point: played at least 5 times and more than 30% own errors.
create or replace function public.tag_is_work_point(p_played integer, p_errors integer) returns boolean
language sql immutable as $$ select p_played >= 5 and p_errors::numeric / p_played > 0.30 $$;

-- Per stroke over a set of matches. Internal: no access check.
create or replace function public.tag_stats_internal(p_matches uuid[])
returns table (stroke text, played integer, errors integer, won integer, lost integer, matches integer, work_point boolean)
language sql stable security definer set search_path = public as $$
  select mp.stroke,
         count(*)::int,
         count(*) filter (where mp.outcome in ('error_net', 'error_out'))::int,
         count(*) filter (where mp.outcome = 'won')::int,
         count(*) filter (where mp.outcome = 'lost')::int,
         count(distinct mp.match_id)::int,
         public.tag_is_work_point(count(*)::int, count(*) filter (where mp.outcome in ('error_net', 'error_out'))::int)
  from public.match_point mp
  where mp.match_id = any (p_matches) and mp.stroke <> 'other'
  group by mp.stroke
$$;
revoke all on function public.tag_stats_internal(uuid[]) from public, anon, authenticated;

-- The last p_last tagged matches of a player (within p_days), newest first.
create or replace function public.tagged_matches_internal(p_player uuid, p_last integer default 3, p_days integer default 365)
returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(x.id order by x.date desc), '{}') from (
    select m.id, e.date from public.match m join public.event e on e.id = m.event_id
    where m.player_id = p_player and e.date >= current_date - p_days
      and exists (select 1 from public.match_point mp where mp.match_id = m.id)
    order by e.date desc, m.created_at desc
    limit greatest(1, p_last)
  ) x
$$;
revoke all on function public.tagged_matches_internal(uuid, integer, integer) from public, anon, authenticated;

-- For the player profile and the match page: stats of the last tagged matches.
create or replace function public.player_tag_stats(p_player uuid, p_last integer default 3)
returns table (stroke text, played integer, errors integer, won integer, lost integer, matches integer, work_point boolean)
language sql stable security definer set search_path = public as $$
  select s.* from public.tag_stats_internal(public.tagged_matches_internal(p_player, p_last)) s
  where public.can_view_player_details(p_player)
$$;
grant execute on function public.player_tag_stats(uuid, integer) to authenticated;

-- Exercises for one stroke: cards that match all its focus areas first.
create or replace function public.exercises_for_stroke(p_stroke text, p_limit integer default 3)
returns table (exercise_id uuid, number integer, variant text, title text, card_type public.card_type, level smallint)
language sql stable security definer set search_path = public as $$
  with codes as (select unnest(public.stroke_focus(p_stroke)) as code),
  hits as (
    select e.id, count(*) as n,
           ('x' || substr(md5(e.id::text || current_date::text), 1, 8))::bit(32)::int as shuffle
    from public.exercise e
    join public.focus_area fa on
         (fa.card_type is null or fa.card_type = e.card_type)
     and (fa.attack_defense is null or fa.attack_defense = e.attack_defense)
     and (fa.text_pattern is null
          or lower(coalesce(e.ball_paths_text, '') || ' ' || coalesce(e.instruction, '') || ' ' ||
                   coalesce(e.title, '') || ' ' || coalesce(e.variation_text, '')) ~ fa.text_pattern
          or (fa.code = 'serve' and cardinality(e.serves) > 0))
    join codes c on c.code = fa.code
    where e.active and (e.owner_id is null or e.owner_id = auth.uid()) and e.card_type <> 'warmup'
    group by e.id
  )
  select e.id, e.number, e.variant, e.title, e.card_type, e.level
  from hits h join public.exercise e on e.id = h.id
  order by h.n desc, h.shuffle
  limit greatest(1, least(p_limit, 10))
$$;
grant execute on function public.exercises_for_stroke(text, integer) to authenticated;

-- Analysis: add work points from tagged matches (latest version of 20261204000100 + from_tags).
create or replace function public.player_focus(p_player uuid, p_days integer default 90)
returns table (code text, weight numeric, reason text, detail text)
language sql stable security definer set search_path = public as $$
  with since as (select current_date - p_days as d),
  acc as (select public.rating_access(p_player) as a),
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
    cross join acc
    where r.player_id = p_player and r.rated_at >= (select d from since)
      and public.rating_visible(acc.a, r.show_player, r.show_parents)
    group by e.id
    having avg(r.stars) <= 2.5
  ),
  from_cards as (
    select f.code, 1.5 as weight, 'hard_exercise' as reason, h.label as detail
    from hard_cards h join public.focus_area f on f.card_type = h.card_type
  ),
  from_tags as (
    select (public.stroke_focus(s.stroke))[1] as code,
           (2.0 + least(3.0, 10.0 * s.errors / s.played - 3.0))::numeric as weight,
           'match_tags' as reason, s.stroke || ':' || s.errors || '/' || s.played as detail
    from public.tag_stats_internal(public.tagged_matches_internal(p_player, 3, p_days)) s
    where s.work_point and cardinality(public.stroke_focus(s.stroke)) > 0
  )
  select * from from_words union all select * from from_aspects union all select * from from_cards
  union all select * from from_tags
$$;

-- Interclub preparation: per own player the work points from the last tagged matches, and
-- per opposing player how the tagged matches against them went.
create or replace function public.interclub_tag_focus(p_event uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v jsonb;
begin
  if not public.can_prepare_event(p_event) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  with ev as (select * from public.event where id = p_event),
  ours as (
    select p.id from public.player p
    left join public.team_players(p_event) tp on tp.player_id = p.id
    left join public.event_availability a on a.event_id = p_event and a.player_id = p.id
    where p.club_id = (select club_id from ev) and (tp.player_id is not null or a.player_id is not null)
  )
  select coalesce(jsonb_agg(x), '[]') into v from (
    select o.id as player_id,
      coalesce((select jsonb_agg(jsonb_build_object('stroke', s.stroke, 'played', s.played, 'errors', s.errors)
                                 order by s.errors::numeric / s.played desc)
                from public.tag_stats_internal(public.tagged_matches_internal(o.id, 3)) s where s.work_point), '[]') as focus,
      coalesce((select jsonb_agg(jsonb_build_object('member', vs.member, 'matches', vs.n, 'strokes', vs.strokes))
                from (
                  select eo.member, cardinality(ids) as n,
                         (select jsonb_agg(jsonb_build_object('stroke', s.stroke, 'played', s.played, 'errors', s.errors, 'won', s.won))
                          from public.tag_stats_internal(ids) s) as strokes
                  from public.event_opponent eo
                  cross join lateral (
                    select array_agg(m.id) as ids from public.match m
                    where m.player_id = o.id and m.opponent_member = eo.member
                      and exists (select 1 from public.match_point mp where mp.match_id = m.id)
                  ) t
                  where eo.event_id = p_event and t.ids is not null
                ) vs), '[]') as vs
    from ours o
  ) x
  where jsonb_array_length(x.focus) > 0 or jsonb_array_length(x.vs) > 0;
  return v;
end;
$$;
grant execute on function public.interclub_tag_focus(uuid) to authenticated;

-- The day before an interclub match: each selected or available player with work points
-- from tagged matches gets them as a notification, and so do the parents with a login.
create or replace function public.notify_match_focus() returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_tomorrow date := (now() at time zone 'Europe/Brussels')::date + 1;
  v_count integer;
begin
  with ev as (
    select e.* from public.event e where e.kind = 'interclub' and e.date = v_tomorrow
  ),
  players as (
    select ev.id as event_id, ev.name, ev.date, ep.player_id from ev join public.event_player ep on ep.event_id = ev.id
    union
    select ev.id, ev.name, ev.date, a.player_id from ev join public.event_availability a on a.event_id = ev.id and a.status = 'yes'
  ),
  focus as (
    select p.*, pl.first_name || ' ' || pl.last_name as player_name,
           (select string_agg(s.stroke, ',' order by s.errors::numeric / s.played desc)
            from public.tag_stats_internal(public.tagged_matches_internal(p.player_id, 3)) s where s.work_point) as strokes
    from players p join public.player pl on pl.id = p.player_id
  ),
  recipients as (
    select f.*, pl.user_id from focus f join public.player pl on pl.id = f.player_id where pl.user_id is not null
    union
    select f.*, g.user_id from focus f join public.guardian g on g.player_id = f.player_id where g.user_id is not null
  ),
  ins as (
    insert into public.notification (user_id, kind, payload)
    select r.user_id, 'match_focus',
           jsonb_build_object('event_id', r.event_id, 'event', r.name, 'date', r.date, 'player', r.player_name,
                              'player_id', r.player_id, 'strokes', r.strokes)
    from recipients r
    where r.strokes is not null
      and not exists (select 1 from public.notification n
                      where n.user_id = r.user_id and n.kind = 'match_focus'
                        and n.payload ->> 'event_id' = r.event_id::text and n.payload ->> 'player_id' = r.player_id::text)
    returning 1
  )
  select count(*) into v_count from ins;
  return v_count;
end;
$$;
revoke execute on function public.notify_match_focus() from public, anon, authenticated;

-- Every day at 16:00 UTC (17:00 winter / 18:00 summer in Belgium).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      create extension if not exists pg_cron;
      perform cron.schedule('match-focus', '0 16 * * *', 'select public.notify_match_focus()');
    exception when others then
      raise notice 'pg_cron not available (%): no day-before work points', sqlerrm;
    end;
  end if;
end $$;
