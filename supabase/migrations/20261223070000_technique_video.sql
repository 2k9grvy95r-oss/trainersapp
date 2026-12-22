-- Package 5 of the review of 2026-12-22: a real film next to the pictures of a stroke (link to YouTube or Vimeo).
create table public.technique_video (
  id uuid primary key default gen_random_uuid(),
  stroke text not null check (stroke ~ '^[a-zA-Z]{3,20}$'),
  provider text not null check (provider in ('youtube', 'vimeo')),
  provider_video_id text not null check (char_length(provider_video_id) between 5 and 40),
  created_at timestamptz not null default now(),
  unique (stroke, provider, provider_video_id)
);
alter table public.technique_video enable row level security;
create policy technique_video_read on public.technique_video for select to authenticated using (true);
create policy technique_video_insert on public.technique_video for insert to authenticated with check (public.is_admin());
create policy technique_video_delete on public.technique_video for delete to authenticated using (public.is_admin());
revoke all on public.technique_video from anon;
