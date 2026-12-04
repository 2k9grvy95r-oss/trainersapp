-- Faster club start: one invitation link (or QR code) per group, shared for example via
-- WhatsApp. Whoever opens it logs in and says which player of the group they are, or
-- whose parent they are. Nobody gets access at once: a trainer or the club manager
-- approves each request with one tap. The link shows no names of group members.

create table public.group_invite (
  group_id uuid primary key references public.training_group (id) on delete cascade,
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  created_by uuid references public.profile (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '60 days'
);
alter table public.group_invite enable row level security;
create policy group_invite_staff on public.group_invite for select to authenticated using (public.can_plan_group(group_id));

create table public.join_request (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.training_group (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  user_id uuid not null references public.profile (id) on delete cascade,
  relation text not null check (relation in ('self', 'mother', 'father', 'guardian', 'other')),
  requester_name text,   -- shown to the staff who decide (they cannot read the profile yet)
  requester_email text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  decided_by uuid references public.profile (id) on delete set null,
  decided_at timestamptz
);
create unique index join_request_open on public.join_request (player_id, user_id) where status = 'pending';
create index on public.join_request (group_id, status);
alter table public.join_request enable row level security;
create policy join_request_select on public.join_request for select to authenticated using (
  user_id = auth.uid() or public.can_plan_group(group_id)
);

-- Staff: create the link, or a new one (the old link stops working).
create function public.group_invite_token(p_group uuid, p_reset boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_token text;
begin
  if not coalesce(public.can_plan_group(p_group), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_reset then
    delete from public.group_invite where group_id = p_group;
  end if;
  select token into v_token from public.group_invite where group_id = p_group and expires_at > now();
  if v_token is null then
    insert into public.group_invite (group_id, created_by) values (p_group, auth.uid())
    on conflict (group_id) do update
      set token = replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), created_by = auth.uid(), created_at = now(),
          expires_at = now() + interval '60 days'
    returning token into v_token;
  end if;
  return v_token;
end;
$$;

-- Anyone logged in with the link: which group and club it is for (no member names).
create function public.group_invite_info(p_token text)
returns table (group_name text, owner_name text, valid boolean)
language sql stable security definer set search_path = public as $$
  select g.name, coalesce(c.name, pr.name, w.name), i.expires_at > now()
  from public.group_invite i
  join public.training_group g on g.id = i.group_id
  left join public.club c on c.id = g.club_id
  left join public.province pr on pr.id = g.province_id
  left join public.wing w on w.id = g.wing_id
  where i.token = p_token
$$;

-- The person types the player's name (and birth year when the club knows it); a request
-- is made only when exactly one current member of the group matches.
-- Returns 'requested', 'already_linked', 'not_found' or 'invalid_link'.
create function public.request_group_join(p_token text, p_first_name text, p_last_name text,
                                          p_birth_year integer, p_relation text)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_group uuid;
  v_player uuid;
  v_matches integer;
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not logged in' using errcode = '42501';
  end if;
  if p_relation not in ('self', 'mother', 'father', 'guardian', 'other') then
    raise exception 'bad relation' using errcode = '22023';
  end if;
  select group_id into v_group from public.group_invite where token = p_token and expires_at > now();
  if v_group is null then
    return 'invalid_link';
  end if;
  -- Slow down guessing: at most 10 requests per person per day.
  if (select count(*) from public.join_request where user_id = v_uid and created_at > now() - interval '1 day') >= 10 then
    return 'not_found';
  end if;
  select count(*), min(p.id::text)::uuid into v_matches, v_player
  from public.group_member gm
  join public.player p on p.id = gm.player_id
  where gm.group_id = v_group and public.in_range(gm.valid_from, gm.valid_to)
    and lower(trim(p.first_name)) = lower(trim(p_first_name))
    and lower(trim(p.last_name)) = lower(trim(p_last_name))
    and (p.birth_date is null or extract(year from p.birth_date) = p_birth_year);
  if v_matches <> 1 then
    return 'not_found';
  end if;
  if (p_relation = 'self' and exists (select 1 from public.player where id = v_player and user_id = v_uid))
     or (p_relation <> 'self' and exists (select 1 from public.parent_child where parent_id = v_uid and player_id = v_player)) then
    return 'already_linked';
  end if;
  insert into public.join_request (group_id, player_id, user_id, relation, requester_name, requester_email)
  select v_group, v_player, v_uid, p_relation, pr.full_name, pr.email from public.profile pr where pr.id = v_uid
  on conflict do nothing;

  insert into public.notification (user_id, kind, payload)
  select distinct s.user_id, 'join_request',
         jsonb_build_object('group_id', v_group, 'player', public.player_name(v_player),
                            'requester', (select coalesce(nullif(trim(full_name), ''), email) from public.profile where id = v_uid),
                            'group', (select name from public.training_group where id = v_group))
  from (
    select gt.user_id from public.group_trainer gt
    where gt.group_id = v_group and public.in_range(gt.valid_from, gt.valid_to)
    union
    select ra.user_id from public.role_assignment ra
    join public.training_group g on g.id = v_group and g.club_id = ra.club_id
    where ra.role = 'club_manager'
  ) s
  where s.user_id <> v_uid;
  return 'requested';
end;
$$;

-- Staff approve or reject. Approval links the account: own login, or a parent/guardian
-- record (which also creates the parent link and starts the consent flow for minors).
create function public.decide_join_request(p_request uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  r public.join_request;
  v_email text;
  v_name text;
begin
  select * into r from public.join_request where id = p_request and status = 'pending';
  if not found or not coalesce(public.can_plan_group(r.group_id), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.join_request
    set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now()
    where id = p_request;
  if not p_approve then
    return;
  end if;
  select email, coalesce(nullif(trim(full_name), ''), split_part(email, '@', 1)) into v_email, v_name
  from public.profile where id = r.user_id;
  if r.relation = 'self' then
    update public.player set user_id = r.user_id, login_email = coalesce(login_email, v_email)
    where id = r.player_id and (user_id is null or user_id = r.user_id);
    if not found then
      raise exception 'player already has another login' using errcode = '23505';
    end if;
  else
    insert into public.guardian (player_id, first_name, last_name, email, relationship, user_id, created_by)
    select r.player_id, split_part(v_name, ' ', 1),
           coalesce(nullif(substr(v_name, length(split_part(v_name, ' ', 1)) + 2), ''), '-'),
           v_email, r.relation::public.guardian_relationship, r.user_id, auth.uid()
    where not exists (select 1 from public.guardian g where g.player_id = r.player_id and g.user_id = r.user_id);
    insert into public.parent_child (parent_id, player_id, relation)
    values (r.user_id, r.player_id, r.relation) on conflict do nothing;
  end if;
  insert into public.notification (user_id, kind, payload)
  values (r.user_id, 'join_approved', jsonb_build_object('player', public.player_name(r.player_id),
          'group', (select name from public.training_group where id = r.group_id)));
end;
$$;

revoke execute on function public.group_invite_token(uuid, boolean) from public, anon;
revoke execute on function public.group_invite_info(text) from public, anon;
revoke execute on function public.request_group_join(text, text, text, integer, text) from public, anon;
revoke execute on function public.decide_join_request(uuid, boolean) from public, anon;
grant execute on function public.group_invite_token(uuid, boolean) to authenticated;
grant execute on function public.group_invite_info(text) to authenticated;
grant execute on function public.request_group_join(text, text, text, integer, text) to authenticated;
grant execute on function public.decide_join_request(uuid, boolean) to authenticated;
