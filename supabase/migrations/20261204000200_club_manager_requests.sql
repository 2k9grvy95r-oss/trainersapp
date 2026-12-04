-- "Ik ben clubverantwoordelijke": TabT does not say who runs a club, so a person asks for
-- the role themselves. An admin, the national technical director or the technical director
-- of the club's wing approves or rejects with one tap (Nico, 2026-12-04).

create table public.club_manager_request (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  user_id uuid not null references public.profile (id) on delete cascade,
  requester_name text,   -- snapshot for the approvers (they cannot read the profile)
  requester_email text,
  message text check (length(message) <= 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  decided_by uuid references public.profile (id) on delete set null,
  decided_at timestamptz
);
create unique index club_manager_request_open on public.club_manager_request (club_id, user_id) where status = 'pending';
create index on public.club_manager_request (status, created_at);

-- Admin, national TD of the federation or TD of the club's wing.
create function public.can_approve_club_manager(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1
    from public.club c
    join public.province pr on pr.id = c.province_id
    join public.wing w on w.id = pr.wing_id
    join public.role_assignment ra on ra.user_id = auth.uid() and public.in_range(ra.valid_from, ra.valid_to)
    where c.id = p_club
      and ((ra.role = 'national_technical_director' and ra.federation_id = w.federation_id)
           or (ra.role = 'technical_director' and ra.wing_id = w.id))
  )
$$;
revoke execute on function public.can_approve_club_manager(uuid) from public, anon;
grant execute on function public.can_approve_club_manager(uuid) to authenticated;

-- Does this person approve requests for any club (shows the link in Meer)?
create function public.is_club_manager_approver() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.role_assignment ra
    where ra.user_id = auth.uid() and public.in_range(ra.valid_from, ra.valid_to)
      and ra.role in ('national_technical_director', 'technical_director')
  )
$$;
revoke execute on function public.is_club_manager_approver() from public, anon;
grant execute on function public.is_club_manager_approver() to authenticated;

alter table public.club_manager_request enable row level security;
create policy club_manager_request_select on public.club_manager_request for select to authenticated using (
  user_id = auth.uid() or public.can_approve_club_manager(club_id)
);

-- Returns 'requested', 'already_manager', 'already_requested' or 'too_many'.
create function public.request_club_manager(p_club uuid, p_message text default null) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_email text;
  v_club text;
begin
  if v_uid is null then
    raise exception 'not logged in' using errcode = '42501';
  end if;
  select name into v_club from public.club where id = p_club and active;
  if v_club is null then
    raise exception 'unknown club' using errcode = '22023';
  end if;
  if public.has_club_role(p_club, array['club_manager']::public.app_role[]) then
    return 'already_manager';
  end if;
  if exists (select 1 from public.club_manager_request where club_id = p_club and user_id = v_uid and status = 'pending') then
    return 'already_requested';
  end if;
  if (select count(*) from public.club_manager_request where user_id = v_uid and created_at > now() - interval '1 day') >= 5 then
    return 'too_many';
  end if;
  select coalesce(nullif(trim(full_name), ''), split_part(email, '@', 1)), email into v_name, v_email
  from public.profile where id = v_uid;
  insert into public.club_manager_request (club_id, user_id, requester_name, requester_email, message)
  values (p_club, v_uid, v_name, v_email, nullif(left(trim(p_message), 500), ''));

  insert into public.notification (user_id, kind, payload)
  select distinct a.user_id, 'club_manager_request',
         jsonb_build_object('club_id', p_club, 'club', v_club, 'requester', v_name)
  from (
    select p.id as user_id from public.profile p where p.is_admin
    union
    select ra.user_id
    from public.club c
    join public.province pr on pr.id = c.province_id
    join public.wing w on w.id = pr.wing_id
    join public.role_assignment ra on public.in_range(ra.valid_from, ra.valid_to)
      and ((ra.role = 'national_technical_director' and ra.federation_id = w.federation_id)
           or (ra.role = 'technical_director' and ra.wing_id = w.id))
    where c.id = p_club
  ) a
  where a.user_id <> v_uid;
  return 'requested';
end;
$$;
revoke execute on function public.request_club_manager(uuid, text) from public, anon;
grant execute on function public.request_club_manager(uuid, text) to authenticated;

create function public.decide_club_manager_request(p_request uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  r public.club_manager_request;
begin
  select * into r from public.club_manager_request where id = p_request and status = 'pending';
  if not found or not public.can_approve_club_manager(r.club_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.club_manager_request
    set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now()
    where id = p_request;
  if p_approve and not exists (
    select 1 from public.role_assignment
    where user_id = r.user_id and club_id = r.club_id and role = 'club_manager' and public.in_range(valid_from, valid_to)
  ) then
    insert into public.role_assignment (user_id, role, club_id) values (r.user_id, 'club_manager', r.club_id);
  end if;
  insert into public.notification (user_id, kind, payload)
  values (r.user_id, case when p_approve then 'club_manager_approved' else 'club_manager_rejected' end,
          jsonb_build_object('club_id', r.club_id, 'club', (select name from public.club where id = r.club_id)));
end;
$$;
revoke execute on function public.decide_club_manager_request(uuid, boolean) from public, anon;
grant execute on function public.decide_club_manager_request(uuid, boolean) to authenticated;

-- E-mail by default for these too (see 20261203002300_notification_delivery.sql).
create or replace function public.default_email(p_kind text) returns boolean
language sql immutable as $$
  select p_kind in ('consent_requested', 'consent_expiring', 'join_request', 'join_approved',
                    'erasure_requested', 'selected', 'training_cancelled', 'training_planned', 'app_error',
                    'club_manager_request', 'club_manager_approved', 'club_manager_rejected')
$$;
