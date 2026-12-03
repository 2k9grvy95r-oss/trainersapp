-- GDPR phase 1: parents/guardians, consent per type (versioned, with IP and
-- user agent), invitation links for parents, and the access rules that follow
-- from consent. Spec: Nico's "GDPR-uitbreiding voor TrainersApp" (2026-12-03).
--
-- Existing tables are reused: parent_child stays the link between a parent's
-- login and a player; a guardian with an account is linked to it automatically.

create type public.guardian_relationship as enum ('mother', 'father', 'guardian', 'other');
create type public.consent_type as enum (
  'profile_visibility',
  'medical_information',
  'training_evaluations',
  'cross_club_visibility',
  'photos_and_media',
  'videos_and_recordings',
  'performance_tracking',
  'provincial_selection_sharing',
  'national_selection_sharing'
);

-- A player gets an own login (separate from the parents'): the club manager
-- enters the player's e-mail address, and the first login with it is linked.
alter table public.player add column login_email text;
create index on public.player (lower(login_email));

-- Version of the privacy text a consent was given on.
create table public.privacy_text (
  version integer primary key,
  published_at timestamptz not null default now(),
  summary_nl text not null,
  summary_fr text,
  summary_en text
);
insert into public.privacy_text (version, summary_nl, summary_fr, summary_en) values (
  1,
  'Eerste versie van de privacyverklaring van TrainersApp.',
  'Première version de la déclaration de confidentialité de TrainersApp.',
  'First version of the TrainersApp privacy statement.'
);

create table public.guardian (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.player (id) on delete cascade,
  first_name text not null,
  last_name text not null,
  email text not null,
  relationship public.guardian_relationship not null default 'other',
  is_primary boolean not null default false,
  user_id uuid references public.profile (id) on delete set null, -- set when the guardian has a login
  created_by uuid references public.profile (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.guardian (player_id);
create index on public.guardian (lower(email));
create index on public.guardian (user_id);
create trigger guardian_touch before update on public.guardian
  for each row execute function public.touch_updated_at();

-- Append-only history: every change is a new row. The current state of a type
-- is the latest row for (player, type).
create table public.parent_consent (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.player (id) on delete cascade,
  guardian_id uuid references public.guardian (id) on delete set null, -- null when the adult player decides
  given_by uuid references public.profile (id) on delete set null,      -- login that decided, if any
  consent_type public.consent_type not null,
  granted boolean not null,
  consent_version integer not null references public.privacy_text (version),
  granted_at timestamptz,
  revoked_at timestamptz,
  expires_at timestamptz,
  ip_address inet,
  user_agent text,
  created_at timestamptz not null default now()
);
create index on public.parent_consent (player_id, consent_type, created_at desc);

create view public.current_consent with (security_invoker = true) as
select distinct on (player_id, consent_type)
  player_id, consent_type, granted, consent_version, granted_at, revoked_at, expires_at, guardian_id, created_at,
  granted and (expires_at is null or expires_at > now()) as active
from public.parent_consent
order by player_id, consent_type, created_at desc;

-- Invitation link for a guardian. Only the SHA-256 hash of the token is stored.
create table public.consent_invitation (
  token_hash text primary key,
  guardian_id uuid not null references public.guardian (id) on delete cascade,
  created_by uuid references public.profile (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  used_at timestamptz
);
create index on public.consent_invitation (guardian_id);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create function public.current_privacy_version() returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(max(version), 1) from public.privacy_text
$$;

-- Active consent of this type for the player (granted, not expired, latest row).
create function public.has_consent(p_player uuid, p_type public.consent_type) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select granted and (expires_at is null or expires_at > now())
    from public.parent_consent
    where player_id = p_player and consent_type = p_type
    order by created_at desc
    limit 1
  ), false)
$$;

-- Who may decide on the consents of a player: a guardian with this login,
-- a linked parent, or the player (16+) themself. Admins too (for support).
create function public.can_decide_consent(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    exists (select 1 from public.guardian g where g.player_id = p_player and g.user_id = auth.uid())
    or exists (select 1 from public.parent_child pc where pc.player_id = p_player and pc.parent_id = auth.uid())
    or exists (
      select 1 from public.player p
      where p.id = p_player and p.user_id = auth.uid()
        and p.birth_date is not null and p.birth_date <= current_date - interval '16 years'
    )
  )
$$;

create function public.is_club_manager_of_player(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
    or public.has_club_role((select club_id from public.player where id = p_player), array['club_manager']::public.app_role[])
$$;

-- Store a set of choices ({"photos_and_media": true, ...}). Only rows that change are written.
create function public.record_consents(
  p_player uuid, p_guardian uuid, p_choices jsonb, p_ip text, p_user_agent text
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  k text;
  v_granted boolean;
  v_type public.consent_type;
  v_count integer := 0;
  v_version integer := public.current_privacy_version();
begin
  for k in select jsonb_object_keys(p_choices) loop
    begin
      v_type := k::public.consent_type;
    exception when invalid_text_representation then
      continue;
    end;
    v_granted := (p_choices ->> k)::boolean;
    if v_granted is distinct from (
      select granted and (expires_at is null or expires_at > now()) from public.parent_consent
      where player_id = p_player and consent_type = v_type order by created_at desc limit 1
    ) or (v_granted and not exists (
      select 1 from public.parent_consent
      where player_id = p_player and consent_type = v_type and consent_version = v_version
    )) then
      insert into public.parent_consent (player_id, guardian_id, given_by, consent_type, granted, consent_version,
                                         granted_at, revoked_at, expires_at, ip_address, user_agent)
      values (p_player, p_guardian, auth.uid(), v_type, v_granted, v_version,
              case when v_granted then now() end,
              case when not v_granted then now() end,
              case when v_granted then now() + interval '365 days' end,
              nullif(p_ip, '')::inet, left(p_user_agent, 500));
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

-- Logged-in parent, guardian or player (16+).
create function public.set_consents(p_player uuid, p_choices jsonb, p_ip text default null, p_user_agent text default null)
returns integer
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_decide_consent(p_player) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return public.record_consents(
    p_player,
    (select id from public.guardian where player_id = p_player and user_id = auth.uid() limit 1),
    p_choices, p_ip, p_user_agent);
end;
$$;

-- Club manager (or admin) creates an invitation link for a guardian. Returns the token once.
create function public.create_consent_invitation(p_guardian uuid) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_token text := encode(gen_random_bytes(16), 'hex'); -- 128 bit
  v_player uuid;
begin
  select player_id into v_player from public.guardian where id = p_guardian;
  if v_player is null or not public.is_club_manager_of_player(v_player) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- One open link per guardian: older open links stop working.
  update public.consent_invitation set used_at = now() where guardian_id = p_guardian and used_at is null;
  insert into public.consent_invitation (token_hash, guardian_id, created_by)
  values (encode(digest(v_token, 'sha256'), 'hex'), p_guardian, auth.uid());
  return v_token;
end;
$$;

-- Public consent page: what the link is about (no login needed, the token is the key).
create function public.consent_invitation_info(p_token text)
returns table (player_first_name text, club_name text, guardian_name text, expires_at timestamptz,
               privacy_version integer, consent_type text, granted boolean)
language sql stable security definer set search_path = public, extensions as $$
  with inv as (
    select i.*, g.player_id, g.first_name || ' ' || g.last_name as guardian_name
    from public.consent_invitation i join public.guardian g on g.id = i.guardian_id
    where i.token_hash = encode(digest(p_token, 'sha256'), 'hex') and i.used_at is null and i.expires_at > now()
  )
  select p.first_name, c.name, inv.guardian_name, inv.expires_at, public.current_privacy_version(),
         t.consent_type::text, public.has_consent(p.id, t.consent_type)
  from inv
  join public.player p on p.id = inv.player_id
  join public.club c on c.id = p.club_id
  cross join unnest(enum_range(null::public.consent_type)) as t(consent_type)
$$;

-- Public consent page: store the choices. The link works once.
create function public.submit_consent_invitation(p_token text, p_choices jsonb, p_ip text default null, p_user_agent text default null)
returns integer
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_inv public.consent_invitation;
  v_player uuid;
  v_count integer;
begin
  select * into v_inv from public.consent_invitation
  where token_hash = encode(digest(p_token, 'sha256'), 'hex') and used_at is null and expires_at > now()
  for update;
  if not found then
    raise exception 'invalid or expired link' using errcode = '42501';
  end if;
  select player_id into v_player from public.guardian where id = v_inv.guardian_id;
  v_count := public.record_consents(v_player, v_inv.guardian_id, p_choices, p_ip, p_user_agent);
  update public.consent_invitation set used_at = now() where token_hash = v_inv.token_hash;
  return v_count;
end;
$$;

-- Link a guardian to a login with the same e-mail address (and the parent_child link).
create function public.link_guardian_accounts() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'guardian' then
    if new.user_id is null then
      select id into new.user_id from public.profile where lower(email) = lower(new.email) limit 1;
    end if;
    if new.user_id is not null then
      insert into public.parent_child (parent_id, player_id, relation)
      values (new.user_id, new.player_id, new.relationship::text) on conflict do nothing;
    end if;
    return new;
  end if;
  -- profile created: claim guardian records and the player's own login with this e-mail
  if new.email is not null then
    update public.player set user_id = new.id
    where lower(login_email) = lower(new.email) and user_id is null;
    update public.guardian set user_id = new.id where lower(email) = lower(new.email) and user_id is null;
    insert into public.parent_child (parent_id, player_id, relation)
    select new.id, g.player_id, g.relationship::text from public.guardian g
    where g.user_id = new.id on conflict do nothing;
  end if;
  return new;
end;
$$;
create trigger guardian_link_account before insert or update of email on public.guardian
  for each row execute function public.link_guardian_accounts();
-- Player login entered after the person already has an account.
create function public.link_player_account() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.login_email is not null and new.user_id is null then
    select id into new.user_id from public.profile where lower(email) = lower(new.login_email) limit 1;
  end if;
  return new;
end;
$$;
create trigger player_link_account before insert or update of login_email on public.player
  for each row execute function public.link_player_account();
revoke execute on function public.link_player_account() from public, anon, authenticated;

create trigger profile_link_guardians after insert on public.profile
  for each row execute function public.link_guardian_accounts();

-- Overview for the privacy portal: who can see this player's data and why.
create function public.player_access_overview(p_player uuid)
returns table (role text, person text, scope text)
language sql stable security definer set search_path = public as $$
  select ra.role::text, coalesce(pr.full_name, pr.email), c.name
  from public.player p
  join public.club c on c.id = p.club_id
  join public.role_assignment ra on ra.club_id = p.club_id
    and ra.role in ('club_manager', 'head_trainer', 'coach') and public.in_range(ra.valid_from, ra.valid_to)
  join public.profile pr on pr.id = ra.user_id
  where p.id = p_player and (public.can_decide_consent(p_player) or public.is_club_manager_of_player(p_player))
  union
  select 'trainer', coalesce(pr.full_name, pr.email), g.name
  from public.group_member gm
  join public.training_group g on g.id = gm.group_id
  join public.group_trainer gt on gt.group_id = g.id and public.in_range(gt.valid_from, gt.valid_to)
  join public.profile pr on pr.id = gt.user_id
  where gm.player_id = p_player and public.in_range(gm.valid_from, gm.valid_to)
    and (public.can_decide_consent(p_player) or public.is_club_manager_of_player(p_player))
$$;

-- ---------------------------------------------------------------------------
-- Access rules that follow from consent
-- ---------------------------------------------------------------------------
-- Outside the club, a minor's details need consent: the older per-person request
-- (consent table), or cross-club visibility, or provincial selection sharing
-- for trainers of a provincial selection the player is in.
create or replace function public.player_access(p_player uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_player public.player;
  v_regional boolean;
  v_selection boolean;
  v_event boolean;
begin
  if v_uid is null then
    return null;
  end if;
  select * into v_player from public.player where id = p_player;
  if not found then
    return null;
  end if;
  if public.is_admin() then
    return 'staff';
  end if;
  if v_player.user_id = v_uid then
    return 'self';
  end if;
  if exists (select 1 from public.parent_child where parent_id = v_uid and player_id = p_player)
     or exists (select 1 from public.guardian where user_id = v_uid and player_id = p_player) then
    return 'family';
  end if;

  if public.has_club_role(v_player.club_id, array['club_manager', 'head_trainer', 'coach']::public.app_role[])
     or exists (
       select 1
       from public.group_member gm
       join public.training_group g on g.id = gm.group_id
       join public.group_trainer gt on gt.group_id = g.id
       where gm.player_id = p_player and g.club_id = v_player.club_id
         and gt.user_id = v_uid
         and public.in_range(gm.valid_from, gm.valid_to)
         and public.in_range(gt.valid_from, gt.valid_to)
     ) then
    return 'staff';
  end if;

  v_regional := public.has_regional_access_to_club(v_player.club_id);
  v_selection := exists (
      select 1
      from public.group_member gm
      join public.training_group g on g.id = gm.group_id
      join public.group_trainer gt on gt.group_id = g.id
      where gm.player_id = p_player and g.province_id is not null
        and gt.user_id = v_uid
        and public.in_range(gm.valid_from, gm.valid_to)
        and public.in_range(gt.valid_from, gt.valid_to)
    );
  v_event := exists (
      select 1
      from public.event_player ep
      join public.event_coach ec on ec.event_id = ep.event_id
      where ep.player_id = p_player and ec.user_id = v_uid
    );

  if v_regional or v_selection or v_event then
    if not public.is_minor(p_player)
       or exists (
         select 1 from public.consent
         where player_id = p_player and requester_id = v_uid and status = 'approved'
       )
       or public.has_consent(p_player, 'cross_club_visibility')
       or ((v_selection or v_regional) and public.has_consent(p_player, 'provincial_selection_sharing')) then
      return 'staff';
    end if;
    return 'basic';
  end if;

  if public.has_club_role(v_player.club_id, array['trainer']::public.app_role[]) then
    return 'basic';
  end if;

  return null;
end;
$$;

-- Injuries: the player, the parents, and inside the club the player's own
-- trainers, the head trainer and the club manager. For a minor the staff
-- also need active consent for medical information; revoking it ends access at once.
-- Never other clubs, provincial trainers or coaches.
create or replace function public.can_view_injury(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.player_access(p_player) in ('self', 'family')
    or (
      (not public.is_minor(p_player) or public.has_consent(p_player, 'medical_information'))
      and (
        public.has_club_role((select club_id from public.player where id = p_player),
                             array['club_manager', 'head_trainer']::public.app_role[])
        or exists (
          select 1
          from public.group_member gm
          join public.training_group g on g.id = gm.group_id and g.club_id = (select club_id from public.player where id = p_player)
          join public.group_trainer gt on gt.group_id = gm.group_id
          where gm.player_id = p_player and gt.user_id = auth.uid()
            and public.in_range(gm.valid_from, gm.valid_to)
            and public.in_range(gt.valid_from, gt.valid_to)
        )
      )
    )
$$;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
alter table public.privacy_text enable row level security;
alter table public.guardian enable row level security;
alter table public.parent_consent enable row level security;
alter table public.consent_invitation enable row level security;

create policy privacy_text_read on public.privacy_text for select to anon, authenticated using (true);
create policy privacy_text_admin on public.privacy_text for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy guardian_select on public.guardian for select to authenticated using (
  user_id = auth.uid() or public.is_club_manager_of_player(player_id) or public.can_decide_consent(player_id)
);
create policy guardian_write on public.guardian for all to authenticated
  using (public.is_club_manager_of_player(player_id))
  with check (public.is_club_manager_of_player(player_id));

-- Consents: read by the decision makers and the club staff; written only through the functions.
create policy parent_consent_select on public.parent_consent for select to authenticated using (
  public.can_decide_consent(player_id) or public.player_access(player_id) = 'staff'
);

create policy consent_invitation_select on public.consent_invitation for select to authenticated using (
  public.is_club_manager_of_player((select player_id from public.guardian where id = guardian_id))
);

grant select on public.current_consent to authenticated;
revoke insert, update, delete on public.parent_consent from authenticated;
revoke insert, update, delete on public.consent_invitation from authenticated;

revoke execute on function public.record_consents(uuid, uuid, jsonb, text, text) from public, anon, authenticated;
revoke execute on function public.link_guardian_accounts() from public, anon, authenticated;
revoke execute on function public.set_consents(uuid, jsonb, text, text) from public, anon;
revoke execute on function public.create_consent_invitation(uuid) from public, anon;
revoke execute on function public.player_access_overview(uuid) from public, anon;
revoke execute on function public.has_consent(uuid, public.consent_type) from public, anon;
revoke execute on function public.can_decide_consent(uuid) from public, anon;
revoke execute on function public.is_club_manager_of_player(uuid) from public, anon;
revoke execute on function public.current_privacy_version() from public;
grant execute on function public.set_consents(uuid, jsonb, text, text) to authenticated;
grant execute on function public.create_consent_invitation(uuid) to authenticated;
grant execute on function public.player_access_overview(uuid) to authenticated;
grant execute on function public.has_consent(uuid, public.consent_type) to authenticated;
grant execute on function public.can_decide_consent(uuid) to authenticated;
grant execute on function public.is_club_manager_of_player(uuid) to authenticated;
grant execute on function public.current_privacy_version() to anon, authenticated;
-- The public consent page works without a login; the token is the key.
grant execute on function public.consent_invitation_info(text) to anon, authenticated;
grant execute on function public.submit_consent_invitation(text, jsonb, text, text) to anon, authenticated;
