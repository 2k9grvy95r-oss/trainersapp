-- The faster lists (20261223090000) must give the same answer as the check per row, for every
-- user in the fixtures, with and without the profile header.
\set ON_ERROR_STOP on
create function pg_temp.same(label text, a uuid[], b uuid[]) returns void language plpgsql as $$
begin
  if (select array_agg(x order by x) from unnest(a) x) is distinct from (select array_agg(x order by x) from unnest(b) x) then
    raise exception 'FAILED: % (got %, expected %)', label, a, b;
  end if;
end $$;
do $$
declare u record; h text;
begin
  for u in select id from auth.users loop
    foreach h in array array['', '{"x-profile":"-"}', '{"x-profile":"-","x-hats":"1"}'] loop
      perform set_config('request.jwt.claim.sub', u.id::text, true);
      perform set_config('request.headers', h, true);
      perform pg_temp.same('chats', array(select public.my_chat_channels()), array(select id from public.chat_channel where public.can_use_channel(id)));
      perform pg_temp.same('plannable groups', public.my_plannable_group_ids(),
        array(select g.id from public.training_group g join public.season s on s.id = g.season_id and s.is_current where public.can_plan_group(g.id)));
      perform pg_temp.same('trained groups', public.my_trained_groups(), array(select id from public.training_group where public.is_group_trainer(id)));
      perform pg_temp.same('voice', public.my_voice_players(), array(select id from public.player where public.speaks_for_player(id)));
      perform pg_temp.same('clubs in scope', array(select distinct x from unnest(public.my_scope_clubs('matches')) x),
        array(select id from public.club where public.vis('matches') = 'scope' and (public.has_regional_access_to_club(id)
              or public.has_club_role(id, array['club_manager', 'head_trainer', 'trainer', 'coach']::public.app_role[]))));
      perform pg_temp.same('events', array(select id from public.my_events()),
        array(select e.id from public.event e where public.can_view_event(e.id) or (e.created_by = auth.uid() and public.ctx_covers_club(e.club_id))
              order by e.date desc, e.name limit 300));
      perform pg_temp.same('comments', array(select public.commentable_matches(e.id) from public.event e), array(select id from public.match where public.can_comment_match(id)));
    end loop;
  end loop;
end $$;
\echo speed test ok
