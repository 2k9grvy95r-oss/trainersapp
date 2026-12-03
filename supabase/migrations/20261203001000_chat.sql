-- Chat: one channel per group, and 1-on-1 channels between a trainer (staff) and a player.
-- Parents and guardians of a minor always read along in the minor's chats (Nico, 2026-12-03).
-- Messages are kept: nobody can edit or delete them (only erasure of a person, GDPR phase 3).

create table public.chat_channel (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('group', 'direct')),
  group_id uuid references public.training_group (id) on delete cascade,
  player_id uuid references public.player (id) on delete cascade,
  staff_id uuid references public.profile (id) on delete cascade,
  created_at timestamptz not null default now(),
  check ((kind = 'group' and group_id is not null and player_id is null and staff_id is null)
      or (kind = 'direct' and group_id is null and player_id is not null and staff_id is not null))
);
create unique index chat_channel_group on public.chat_channel (group_id) where kind = 'group';
create unique index chat_channel_direct on public.chat_channel (player_id, staff_id) where kind = 'direct';

create table public.chat_message (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.chat_channel (id) on delete cascade,
  author_id uuid references public.profile (id) on delete set null,
  body text not null check (length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index on public.chat_message (channel_id, created_at desc);

create table public.chat_read (
  channel_id uuid not null references public.chat_channel (id) on delete cascade,
  user_id uuid not null references public.profile (id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (channel_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Who is in a chat
-- ---------------------------------------------------------------------------
-- The player's own login, or (for a minor) a parent or guardian.
create function public.speaks_for_player(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.player where id = p_player and user_id = auth.uid())
    or (public.is_minor(p_player) and (
      exists (select 1 from public.parent_child where player_id = p_player and parent_id = auth.uid())
      or exists (select 1 from public.guardian where player_id = p_player and user_id = auth.uid())))
$$;

create function public.can_use_channel(p_channel uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.chat_channel c
    where c.id = p_channel and auth.uid() is not null and (
      (c.kind = 'group' and (
         public.is_group_trainer(c.group_id)
         or public.can_manage_group(c.group_id)
         or exists (
           select 1 from public.group_member gm
           where gm.group_id = c.group_id and public.in_range(gm.valid_from, gm.valid_to)
             and public.speaks_for_player(gm.player_id))))
      or (c.kind = 'direct' and (c.staff_id = auth.uid() or public.speaks_for_player(c.player_id)))
    )
  )
$$;

-- The group chat (created on first use) for someone who belongs to the group.
create function public.group_channel(p_group uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  select id into v_id from public.chat_channel where kind = 'group' and group_id = p_group;
  if v_id is null then
    insert into public.chat_channel (kind, group_id) values ('group', p_group)
    on conflict do nothing;
    select id into v_id from public.chat_channel where kind = 'group' and group_id = p_group;
  end if;
  if not public.can_use_channel(v_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return v_id;
end;
$$;

-- A 1-on-1 chat with a player, started by someone with full (staff) access to the player.
create function public.direct_channel(p_player uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if coalesce(public.player_access(p_player), '') <> 'staff' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.chat_channel (kind, player_id, staff_id) values ('direct', p_player, auth.uid())
  on conflict do nothing;
  select id into v_id from public.chat_channel where kind = 'direct' and player_id = p_player and staff_id = auth.uid();
  return v_id;
end;
$$;

-- The chats of the current user, newest activity first, with unread counts.
create function public.my_channels()
returns table (id uuid, kind text, title text, subtitle text, last_body text, last_at timestamptz, unread bigint, group_id uuid)
language sql stable security definer set search_path = public as $$
  with mine as (
    select c.* from public.chat_channel c where public.can_use_channel(c.id)
    union
    -- group chats not opened yet: groups the user trains, manages or plays in this season
    select null::uuid, 'group', g.id, null, null, null
    from public.training_group g
    join public.season s on s.id = g.season_id and s.is_current
    where not exists (select 1 from public.chat_channel c where c.kind = 'group' and c.group_id = g.id)
      and (public.is_group_trainer(g.id)
        or exists (select 1 from public.group_member gm where gm.group_id = g.id
                   and public.in_range(gm.valid_from, gm.valid_to) and public.speaks_for_player(gm.player_id)))
  )
  select m.id, m.kind,
         case when m.kind = 'group' then g.name
              when m.staff_id = auth.uid() then p.first_name || ' ' || p.last_name
              else coalesce(st.full_name, st.email) end,
         case when m.kind = 'group' then coalesce(cl.name, pr.name, w.name)
              when m.staff_id = auth.uid() then null
              else p.first_name || ' ' || p.last_name end,
         lm.body, lm.created_at,
         (select count(*) from public.chat_message x
          where x.channel_id = m.id and x.author_id is distinct from auth.uid()
            and x.created_at > coalesce((select last_read_at from public.chat_read r
                                         where r.channel_id = m.id and r.user_id = auth.uid()), '-infinity')),
         m.group_id
  from mine m
  left join public.training_group g on g.id = m.group_id
  left join public.club cl on cl.id = g.club_id
  left join public.province pr on pr.id = g.province_id
  left join public.wing w on w.id = g.wing_id
  left join public.player p on p.id = m.player_id
  left join public.profile st on st.id = m.staff_id
  left join lateral (select body, created_at from public.chat_message x where x.channel_id = m.id
                     order by created_at desc limit 1) lm on true
  order by lm.created_at desc nulls last, 3
$$;

-- ---------------------------------------------------------------------------
-- Row level security: read and write only in your own chats; no edits, no deletes.
-- ---------------------------------------------------------------------------
alter table public.chat_channel enable row level security;
alter table public.chat_message enable row level security;
alter table public.chat_read enable row level security;

create policy chat_channel_select on public.chat_channel for select to authenticated
  using (public.can_use_channel(id));
create policy chat_message_select on public.chat_message for select to authenticated
  using (public.can_use_channel(channel_id));
create policy chat_message_insert on public.chat_message for insert to authenticated
  with check (author_id = auth.uid() and public.can_use_channel(channel_id));
create policy chat_read_own on public.chat_read for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.can_use_channel(channel_id));

grant select on public.chat_channel to authenticated;
grant select, insert on public.chat_message to authenticated;
grant select, insert, update on public.chat_read to authenticated;

revoke execute on function public.group_channel(uuid) from public, anon;
revoke execute on function public.direct_channel(uuid) from public, anon;
revoke execute on function public.my_channels() from public, anon;
grant execute on function public.group_channel(uuid) to authenticated;
grant execute on function public.direct_channel(uuid) to authenticated;
grant execute on function public.my_channels() to authenticated;
