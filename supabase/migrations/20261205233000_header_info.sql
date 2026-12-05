-- Speed: the app's top bar (name, badges for notifications, chat and LIVE) and the
-- last chosen profile came from five separate calls on every page load, one of them
-- (my_channels) building the whole chat list just to add up its unread counts.
-- header_info() returns all of it in one call, and counts unread chat messages only
-- in the channels one may use, without building the chat list.
create or replace function public.header_info() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'full_name', p.full_name,
    'email', p.email,
    'last_context', p.last_context,
    'notifications', (select count(*) from public.notification n where n.user_id = auth.uid() and n.read_at is null),
    'live', public.live_count(),
    'chat', (
      with mine as materialized (
        select c.id from public.chat_channel c where public.can_use_channel(c.id)
      )
      select count(*) from mine m
      join public.chat_message x on x.channel_id = m.id
      where x.author_id is distinct from auth.uid()
        and x.created_at > coalesce((select r.last_read_at from public.chat_read r
                                     where r.channel_id = m.id and r.user_id = auth.uid()), '-infinity')
    )
  )
  from public.profile p
  where p.id = auth.uid()
$$;
revoke execute on function public.header_info() from public, anon;
grant execute on function public.header_info() to authenticated;
