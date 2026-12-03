-- Chat messages are pushed to open chats (Supabase Realtime) instead of polling.
-- Realtime applies the same row level security: only members of the chat receive them.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_message') then
    alter publication supabase_realtime add table public.chat_message;
  end if;
end $$;
