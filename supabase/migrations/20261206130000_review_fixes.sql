-- Fixes from the review of the live app (Nico, 2026-12-06, "Nazicht app").

-- 1. Club report always said "Niet gevonden". The report ran with the rights of the caller,
--    so every row of every subquery (61 players x their matches, ratings, attendance) went
--    through the row security checks: seconds per call, past the time limit of the
--    database, and the error was shown as "not found". The report checks who may see it
--    itself (can_view_club_report: admin, or club manager / head trainer of this club in the
--    chosen profile) and only returns figures of this one club, so it can run with the
--    rights of the owner like the club statistics do. Locally with 61 players and 960
--    games: 3.3 s -> 25 ms.
alter function public.club_report(uuid, date, date) security definer;

-- 2. Cijfers said "0/1 beoordeeld" for a training with scores. A training counts as rated
--    when it has any score: a quick score, a player score or the group score of an exercise.
--    Like the club statistics, the dashboard counts within the groups it picked itself, so
--    it no longer depends on which single ratings the row checks let through.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.staff_dashboard(uuid)'::regprocedure);
  n := replace(d,
    'or exists (select 1 from public.training_exercise te join public.player_exercise_rating r on r.training_exercise_id = te.id',
    'or exists (select 1 from public.training_exercise te join public.exercise_rating er on er.training_exercise_id = te.id
                        join public.training_block b on b.id = te.block_id where b.training_id = t.id and er.stars is not null)
             or exists (select 1 from public.training_exercise te join public.player_exercise_rating r on r.training_exercise_id = te.id');
  if n = d then raise exception 'staff_dashboard: text not found'; end if;
  execute n;
end $$;
alter function public.staff_dashboard(uuid) security definer;

-- 3. Games of cancelled interclub matches ("0-0 (af)") and forfeits ("16-0 ff", "fg") were
--    counted as won or lost games (St.-Truiden C - Lommel A: 16 games "won" against an
--    unknown opponent). They were never played: remove the imported games of those matches
--    that nobody worked on. The nightly import no longer stores them (and also removes
--    single forfeited games inside a played match).
delete from public.match m
using public.event e
where e.id = m.event_id and e.kind = 'interclub' and e.score ~* '\m(af|ff|fg)\M'
  and m.tabt_position is not null
  and not exists (select 1 from public.match_rating x where x.match_id = m.id)
  and not exists (select 1 from public.match_note x where x.match_id = m.id)
  and not exists (select 1 from public.staff_note x where x.match_id = m.id)
  and not exists (select 1 from public.match_point x where x.match_id = m.id)
  and not exists (select 1 from public.tactic_board x where x.match_id = m.id);

-- 4. Live: a cancelled match showed as "0-0". It now comes as score 'af' (shown as
--    "afgelast") and never as won or lost.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.live_matchdays()'::regprocedure);
  n := replace(d,
    'case when e.score ~ ''^\d+\s*-\s*\d+'' then
           case when e.is_home',
    'case when e.score ~* ''\m(af)\M'' then ''af''
              when e.score ~ ''^\d+\s*-\s*\d+'' then
           case when e.is_home');
  n := replace(n,
    'case when e.score ~ ''^\d+\s*-\s*\d+''
                   and substring',
    'case when e.score ~ ''^\d+\s*-\s*\d+'' and e.score !~* ''\m(af)\M''
                   and substring');
  if n = d or position('''af''' in n) = 0 or position('!~*' in n) = 0 then
    raise exception 'live_matchdays: text not found';
  end if;
  execute n;
end $$;

notify pgrst, 'reload schema';
