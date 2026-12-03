-- Club management: giving people a role by e-mail address.
-- If the person already has a login the role is assigned at once; otherwise an
-- invitation is stored and turned into a role the first time they log in.

create table public.invitation (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  role public.app_role not null,
  federation_id uuid references public.federation (id),
  wing_id uuid references public.wing (id),
  province_id uuid references public.province (id),
  club_id uuid references public.club (id) on delete cascade,
  invited_by uuid references public.profile (id) on delete set null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  constraint invitation_scope check (num_nonnulls(federation_id, wing_id, province_id, club_id) = 1)
);
create unique index invitation_open_unique on public.invitation
  (lower(email), role, coalesce(federation_id, wing_id, province_id, club_id)) where accepted_at is null;
create index on public.invitation (club_id);

-- Same rule as the role_assignment write policy.
create function public.can_assign_role(
  p_role public.app_role, p_federation uuid, p_wing uuid, p_province uuid, p_club uuid
) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
    or (p_club is not null and p_role not in ('national_technical_director', 'technical_director', 'provincial_manager', 'provincial_trainer')
        and public.has_club_role(p_club, array['club_manager']::public.app_role[]))
    or (p_province is not null and p_role = 'provincial_trainer'
        and public.has_province_role(p_province, array['provincial_manager']::public.app_role[]))
$$;

-- Returns 'assigned' (person has a login, role added) or 'invited' (role waits for first login).
create function public.assign_role(
  p_email text, p_role public.app_role,
  p_club uuid default null, p_province uuid default null, p_wing uuid default null, p_federation uuid default null
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(trim(p_email));
  v_user uuid;
begin
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+$' then
    raise exception 'invalid_email' using errcode = '22023';
  end if;
  if not public.can_assign_role(p_role, p_federation, p_wing, p_province, p_club) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select id into v_user from public.profile where lower(email) = v_email;
  if v_user is not null then
    insert into public.role_assignment (user_id, role, federation_id, wing_id, province_id, club_id)
    values (v_user, p_role, p_federation, p_wing, p_province, p_club)
    on conflict do nothing;
    return 'assigned';
  end if;

  insert into public.invitation (email, role, federation_id, wing_id, province_id, club_id, invited_by)
  values (v_email, p_role, p_federation, p_wing, p_province, p_club, auth.uid())
  on conflict do nothing;
  return 'invited';
end;
$$;

-- Turn open invitations into roles when the profile is created (first login).
create function public.claim_invitations() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email is null then
    return new;
  end if;
  insert into public.role_assignment (user_id, role, federation_id, wing_id, province_id, club_id)
  select new.id, i.role, i.federation_id, i.wing_id, i.province_id, i.club_id
  from public.invitation i
  where lower(i.email) = lower(new.email) and i.accepted_at is null
  on conflict do nothing;
  update public.invitation set accepted_at = now()
  where lower(email) = lower(new.email) and accepted_at is null;
  return new;
end;
$$;

create trigger on_profile_created_claim_invitations
  after insert on public.profile
  for each row execute function public.claim_invitations();

alter table public.invitation enable row level security;

create policy invitation_select on public.invitation for select to authenticated using (
  public.can_assign_role(role, federation_id, wing_id, province_id, club_id)
);
-- New invitations only through assign_role(); managers may withdraw them.
create policy invitation_delete on public.invitation for delete to authenticated using (
  public.can_assign_role(role, federation_id, wing_id, province_id, club_id)
);

grant select, delete on public.invitation to authenticated;
revoke execute on function public.assign_role(text, public.app_role, uuid, uuid, uuid, uuid) from public, anon;
revoke execute on function public.can_assign_role(public.app_role, uuid, uuid, uuid, uuid) from public, anon;
revoke execute on function public.claim_invitations() from public, anon, authenticated;
grant execute on function public.assign_role(text, public.app_role, uuid, uuid, uuid, uuid) to authenticated;
grant execute on function public.can_assign_role(public.app_role, uuid, uuid, uuid, uuid) to authenticated;
