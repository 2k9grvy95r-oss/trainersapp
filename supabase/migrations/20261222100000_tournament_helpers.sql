-- Tournaments, part of proposal B (Nico, 2026-12-21):
-- 1. a province, a wing (VTTL, AFTT) and the federation (KBTTB) can organise a tournament too;
-- 2. a helper enters results for one tournament through a link, without account and only until a date;
-- 3. the umpire of a match can enter its result on the own phone;
-- 4. players see their tournaments in the agenda.

-- ---------------------------------------------------------------------------
-- 1. Who organises
-- ---------------------------------------------------------------------------
alter table public.tournament
  add column org_type text not null default 'club' check (org_type in ('club', 'province', 'wing', 'federation')),
  add column org_id uuid;
update public.tournament set org_id = club_id;
alter table public.tournament
  alter column org_id set not null,
  alter column club_id drop not null,
  add constraint tournament_org check (case when org_type = 'club' then club_id is not null and club_id = org_id else club_id is null end),
  add constraint tournament_org_tabt unique (org_type, org_id, tabt_id);

-- "Tornooileider" as a task of a province, wing or the federation (in a club it is a role).
alter table public.org_function drop constraint org_function_org_type_check, drop constraint org_function_function_check;
alter table public.org_function
  add constraint org_function_org_type_check check (org_type in ('province', 'wing', 'federation')),
  add constraint org_function_function_check check (function in ('chair', 'secretary', 'treasurer', 'board_member', 'tournament_leader')
    and (org_type <> 'province' or function = 'tournament_leader'));
alter table public.function_invitation drop constraint function_invitation_scope_type_check;
alter table public.function_invitation add constraint function_invitation_scope_type_check
  check (scope_type in ('club', 'province', 'wing', 'federation'));

create or replace function public.org_name(p_type text, p_org uuid) returns text
language sql stable security definer set search_path = public as $$
  select case p_type when 'club' then (select name from public.club where id = p_org)
                     when 'province' then (select name from public.province where id = p_org)
                     when 'wing' then (select name from public.wing where id = p_org)
                     when 'federation' then (select name from public.federation where id = p_org) end
$$;

create or replace function public.place_tasks(p_type text, p_id uuid)
returns table (task text, is_role boolean, can_edit boolean)
language sql stable security definer set search_path = public as $$
  select r, true, public.can_assign_role(r::public.app_role,
           case when p_type = 'federation' then p_id end, case when p_type = 'wing' then p_id end,
           case when p_type = 'province' then p_id end, case when p_type = 'club' then p_id end)
  from unnest(case p_type
    when 'club' then array['trainer', 'head_trainer', 'coach', 'sparring', 'club_manager', 'tournament_leader']
    when 'province' then array['provincial_trainer', 'provincial_manager']
    when 'wing' then array['technical_director']
    when 'federation' then array['national_technical_director'] end) r
  union all
  select f, false, case p_type when 'club' then public.can_manage_club_functions(p_id)
                               when 'province' then public.can_assign_role('provincial_trainer', null, null, p_id, null)
                               else public.org_can_admin(p_type, p_id) end
  from unnest(case p_type
    when 'club' then array['chair', 'secretary', 'treasurer', 'board_member', 'volunteer_coordinator', 'event_manager',
                           'interclub_manager', 'captain', 'materials', 'integrity_officer']
    when 'province' then array['tournament_leader']
    when 'wing' then array['chair', 'secretary', 'treasurer', 'board_member', 'tournament_leader']
    when 'federation' then array['chair', 'secretary', 'treasurer', 'board_member', 'tournament_leader'] end) f
$$;

create function public.can_manage_org_tournaments(p_type text, p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or case p_type
    when 'club' then public.can_manage_club_tournaments(p_org)
    when 'province' then public.can_lead_province(p_org) or public.org_has_function(p_type, p_org, array['tournament_leader'])
    when 'wing' then public.can_lead_wing(p_org) or public.org_has_function(p_type, p_org, array['chair', 'secretary', 'tournament_leader'])
    when 'federation' then exists (select 1 from public.role_assignment ra where ra.user_id = auth.uid() and ra.role = 'national_technical_director'
        and ra.federation_id = p_org and public.in_range(ra.valid_from, ra.valid_to)
        and public.ra_ok(ra.role, ra.club_id, ra.province_id, ra.wing_id, ra.federation_id)) or public.org_has_function(p_type, p_org, array['chair', 'secretary', 'tournament_leader'])
    else false end
$$;

create or replace function public.can_manage_tournament(p_tournament uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.tournament t where t.id = p_tournament
                 and public.can_manage_org_tournaments(t.org_type, t.org_id))
$$;
drop policy tournament_read on public.tournament;
create policy tournament_read on public.tournament for select to authenticated
  using (public.can_manage_org_tournaments(org_type, org_id));

-- For whom may I organise, with the hat I wear now?
create function public.my_tournament_orgs() returns table (org_type text, id uuid, name text)
language sql stable security definer set search_path = public as $$
  select 'club', c.id, c.name from public.my_tournament_clubs() c
  union all
  select o.t, o.id, public.org_name(o.t, o.id)
  from (select 'province' t, id from public.province union all select 'wing', id from public.wing
        union all select 'federation', id from public.federation) o
  where public.can_manage_org_tournaments(o.t, o.id)
  order by 1, 3
$$;

create function public.tournament_create_for(p_type text, p_org uuid, p_name text, p_fields jsonb default '{}')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.can_manage_org_tournaments(p_type, p_org) or public.org_name(p_type, p_org) is null then
    raise exception 'geen tornooileider van deze organisatie' using errcode = 'insufficient_privilege';
  end if;
  insert into public.tournament (org_type, org_id, club_id, name, tabt_id, season, date_from, date_to, venue, created_by)
  values (p_type, p_org, case when p_type = 'club' then p_org end, p_name, (p_fields->>'tabt_id')::int, (p_fields->>'season')::int,
          (p_fields->>'date_from')::date, (p_fields->>'date_to')::date, p_fields->>'venue', auth.uid())
  returning id into v_id;
  insert into public.tournament_log (tournament_id, user_id, what) values (v_id, auth.uid(), 'Tornooi aangemaakt');
  return v_id;
end $$;
-- The old call, still used by the app that is live while this runs.
create or replace function public.tournament_create(p_club uuid, p_name text, p_fields jsonb default '{}')
returns uuid language sql security definer set search_path = public as $$
  select public.tournament_create_for('club', p_club, p_name, p_fields)
$$;

-- ---------------------------------------------------------------------------
-- 2. Saving, also for people who may only enter results
-- ---------------------------------------------------------------------------
-- The part that writes. Not callable from outside: each function below checks who is asking.
create function public.tournament_write(p_tournament uuid, p_revision integer, p_changes jsonb, p_what text, p_device text, p_limited boolean, p_match uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_rev int;
  c jsonb;
  v_table text;
  v_row jsonb;
  v_cols text;
  v_set text;
begin
  select revision into v_rev from public.tournament where id = p_tournament for update;
  if v_rev <> p_revision then
    raise exception 'tornooi intussen gewijzigd (%, verwacht %)', v_rev, p_revision using errcode = '40001';
  end if;
  for c in select * from jsonb_array_elements(coalesce(p_changes, '[]')) loop
    v_table := c->>'t';
    if v_table not in ('tournament', 'tournament_series', 'tournament_entry', 'tournament_group', 'tournament_group_entry', 'tournament_match') then
      raise exception 'onbekende tabel %', v_table;
    end if;
    v_row := c->'row';
    if v_table = 'tournament' then
      -- Only the settings of this tournament itself; club, token and revision stay.
      v_row := v_row - 'club_id' - 'org_type' - 'org_id' - 'public_token' - 'revision' - 'created_by' - 'created_at' || jsonb_build_object('id', p_tournament);
      if c->>'op' <> 'upsert' then raise exception 'een tornooi verwijder je niet zo'; end if;
    else
      v_row := v_row || jsonb_build_object('tournament_id', p_tournament);
    end if;
    -- A helper or umpire saves a result: matches (also the next round) and the stage of a series, nothing else.
    if p_limited then
      if c->>'op' <> 'upsert' or v_table not in ('tournament_match', 'tournament_series') then
        raise exception 'enkel uitslagen ingeven' using errcode = 'insufficient_privilege';
      end if;
      if v_table = 'tournament_series' then
        update public.tournament_series set stage = v_row->>'stage' where id = (v_row->>'id')::uuid and tournament_id = p_tournament;
        continue;
      end if;
      -- The umpire of one match cannot touch another result.
      if p_match is not null and (v_row->>'id')::uuid <> p_match
         and (exists (select 1 from public.tournament_match m where m.id = (v_row->>'id')::uuid and m.status = 'done')
              or (v_row->>'status' = 'done' and coalesce((v_row->>'walkover')::int, 0) <> 2)) then
        raise exception 'enkel je eigen wedstrijd' using errcode = 'insufficient_privilege';
      end if;
    end if;
    if c->>'op' = 'delete' then
      execute format('delete from public.%I where id = $1 and tournament_id = $2', v_table)
        using (v_row->>'id')::uuid, p_tournament;
    elsif c->>'op' = 'upsert' then
      select string_agg(quote_ident(k), ', '), string_agg(format('%I = excluded.%I', k, k), ', ')
        into v_cols, v_set
        from jsonb_object_keys(v_row) k
        where k in (select column_name from information_schema.columns
                    where table_schema = 'public' and table_name = v_table and column_name <> 'id');
      if v_table = 'tournament' then
        execute format('update public.tournament t set (%s) = (select %s from jsonb_populate_record(null::public.tournament, $1)) where t.id = $2',
                       v_cols, v_cols) using v_row, p_tournament;
      else
        execute format('insert into public.%I (id, %s) select id, %s from jsonb_populate_record(null::public.%I, $1)
                        on conflict (id) do update set %s where public.%I.tournament_id = $2',
                       v_table, v_cols, v_cols, v_table, v_set, v_table) using v_row, p_tournament;
      end if;
    else
      raise exception 'onbekende actie %', c->>'op';
    end if;
  end loop;
  update public.tournament set revision = revision + 1 where id = p_tournament returning revision into v_rev;
  if p_what is not null then
    insert into public.tournament_log (tournament_id, user_id, device, what) values (p_tournament, auth.uid(), left(p_device, 40), left(p_what, 500));
  end if;
  return v_rev;
end $function$;

create or replace function public.tournament_apply(p_tournament uuid, p_revision int, p_changes jsonb, p_what text default null, p_device text default null)
returns int language plpgsql security definer set search_path = public as $$
begin
  if not public.can_manage_tournament(p_tournament) then
    raise exception 'geen toegang tot dit tornooi' using errcode = 'insufficient_privilege';
  end if;
  return public.tournament_write(p_tournament, p_revision, p_changes, p_what, p_device, false, null);
end $$;

create function public.tournament_document(p_tournament uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  return jsonb_build_object(
    'tournament', (select to_jsonb(t) from public.tournament t where t.id = p_tournament),
    'series', coalesce((select jsonb_agg(to_jsonb(s) order by s.sort, s.start_time, s.name) from public.tournament_series s where s.tournament_id = p_tournament), '[]'),
    'entries', coalesce((select jsonb_agg(to_jsonb(e)) from public.tournament_entry e where e.tournament_id = p_tournament), '[]'),
    'groups', coalesce((select jsonb_agg(to_jsonb(g) order by g.number) from public.tournament_group g where g.tournament_id = p_tournament), '[]'),
    'group_entries', coalesce((select jsonb_agg(to_jsonb(x) order by x.position) from public.tournament_group_entry x where x.tournament_id = p_tournament), '[]'),
    'matches', coalesce((select jsonb_agg(to_jsonb(m) order by m.number) from public.tournament_match m where m.tournament_id = p_tournament), '[]'));
end $$;

create or replace function public.tournament_state(p_tournament uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_manage_tournament(p_tournament) then
    raise exception 'geen toegang tot dit tornooi' using errcode = 'insufficient_privilege';
  end if;
  return public.tournament_document(p_tournament);
end $$;

-- The same for helpers and umpires, without member numbers and reasons of absence.
create function public.tournament_document_limited(p_tournament uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select d || jsonb_build_object('entries', coalesce((select jsonb_agg(x || '{"member_id": null, "absent_reason": null}') from jsonb_array_elements(d->'entries') x), '[]'))
  from public.tournament_document(p_tournament) d
$$;

-- ---------------------------------------------------------------------------
-- 3. Helpers: a link per person, for one tournament, until a date
-- ---------------------------------------------------------------------------
create table public.tournament_helper (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournament (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  token text not null unique default encode(gen_random_bytes(16), 'hex'),
  valid_until date not null,
  last_used_at timestamptz,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.tournament_helper (tournament_id);
alter table public.tournament_helper enable row level security;
create policy tournament_helper_all on public.tournament_helper for all to authenticated
  using (public.can_manage_tournament(tournament_id)) with check (public.can_manage_tournament(tournament_id));
revoke all on public.tournament_helper from anon, authenticated;
grant select, insert, delete on public.tournament_helper to authenticated;

create function public.tournament_helper_of(p_token text) returns public.tournament_helper
language sql stable security definer set search_path = public as $$
  select * from public.tournament_helper
  where token = p_token and valid_until >= (now() at time zone 'Europe/Brussels')::date
$$;

create function public.tournament_helper_state(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h public.tournament_helper := public.tournament_helper_of(p_token);
begin
  if h.id is null then
    raise exception 'link niet meer geldig' using errcode = 'insufficient_privilege';
  end if;
  return public.tournament_document_limited(h.tournament_id) || jsonb_build_object('helper', h.name);
end $$;

create function public.tournament_helper_apply(p_token text, p_revision int, p_changes jsonb, p_what text default null)
returns int language plpgsql security definer set search_path = public as $$
declare h public.tournament_helper := public.tournament_helper_of(p_token);
begin
  if h.id is null then
    raise exception 'link niet meer geldig' using errcode = 'insufficient_privilege';
  end if;
  update public.tournament_helper set last_used_at = now() where id = h.id;
  return public.tournament_write(h.tournament_id, p_revision, p_changes, p_what, 'helper ' || h.name, true, null);
end $$;

-- ---------------------------------------------------------------------------
-- 4. Players: my tournaments, and the result of a match I umpire
-- ---------------------------------------------------------------------------
-- Tournaments of the chosen player (or child) from two days ago on. The match at a table shows
-- only for a series that is live, as on the public page; umpiring always.
create function public.my_tournaments() returns table (
  id uuid, name text, date_from date, date_to date, venue text, token text, series text[],
  playing jsonb, umpiring jsonb)
language sql stable security definer set search_path = public as $$
  with me as (
    select p.member_number from public.player p
    where nullif(p.member_number, '') is not null
      and ((p.user_id = auth.uid() and public.self_ok(p.id))
           or (public.family_ok(p.id) and exists (select 1 from public.parent_child pc where pc.player_id = p.id and pc.parent_id = auth.uid())))
  ), mine as (
    select e.id, e.tournament_id, e.series_id from public.tournament_entry e join me on me.member_number = e.member_id where not e.absent
  ), called as (
    select m.*, s.name as series_name, s.published,
           concat_ws(' ', a.first_name, a.last_name) as p1, concat_ws(' ', b.first_name, b.last_name) as p2
    from public.tournament_match m join public.tournament_series s on s.id = m.series_id
    left join public.tournament_entry a on a.id = m.player1_id left join public.tournament_entry b on b.id = m.player2_id
    where m.status = 'playing' and m.tournament_id in (select tournament_id from mine)
  )
  select t.id, t.name, t.date_from, t.date_to, t.venue, t.public_token,
    array(select distinct s.name from mine join public.tournament_series s on s.id = mine.series_id where mine.tournament_id = t.id order by 1),
    (select jsonb_build_object('table', c.table_no, 'players', c.p1 || ' – ' || c.p2, 'series', c.series_name) from called c
      where c.tournament_id = t.id and c.published and (c.player1_id in (select id from mine) or c.player2_id in (select id from mine)) limit 1),
    (select jsonb_build_object('match_id', c.id, 'table', c.table_no, 'players', c.p1 || ' – ' || c.p2, 'series', c.series_name) from called c
      where c.tournament_id = t.id and c.umpire_entry_id in (select id from mine) order by c.called_at desc limit 1)
  from public.tournament t
  where t.id in (select tournament_id from mine) and coalesce(t.date_to, t.date_from, current_date) >= current_date - 2
  order by t.date_from nulls last
$$;

-- The match a user umpires right now (as player, or as parent of the player who does).
create function public.umpires_match(p_match uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select m.tournament_id from public.tournament_match m
  where m.id = p_match and m.status = 'playing' and m.umpire_entry_id is not null
    and auth.uid() in (select user_id from public.tournament_entry_users(m.umpire_entry_id))
$$;

create function public.tournament_umpire_state(p_match uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v uuid := public.umpires_match(p_match);
begin
  if v is null then
    raise exception 'je bent geen scheidsrechter van deze wedstrijd' using errcode = 'insufficient_privilege';
  end if;
  return public.tournament_document_limited(v);
end $$;

create function public.tournament_umpire_apply(p_match uuid, p_revision int, p_changes jsonb, p_what text default null)
returns int language plpgsql security definer set search_path = public as $$
declare v uuid := public.umpires_match(p_match);
begin
  if v is null then
    raise exception 'je bent geen scheidsrechter van deze wedstrijd' using errcode = 'insufficient_privilege';
  end if;
  return public.tournament_write(v, p_revision, p_changes, p_what, 'scheidsrechter', true, p_match);
end $$;

-- The message "you are umpire" opens the screen to enter the result.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.tournament_match_called()'::regprocedure);
  n := replace(d, '''number'', new.number,', '''number'', new.number, ''match_id'', new.id,');
  if n = d then raise exception 'tournament_match_called: text not found'; end if;
  execute n;
end $$;

-- ---------------------------------------------------------------------------
revoke execute on function
  public.tournament_write(uuid, int, jsonb, text, text, boolean, uuid), public.tournament_document(uuid),
  public.tournament_document_limited(uuid), public.tournament_helper_of(text), public.umpires_match(uuid)
  from public, anon, authenticated;
revoke execute on function
  public.my_tournament_orgs(), public.tournament_create_for(text, uuid, text, jsonb), public.my_tournaments(),
  public.tournament_umpire_state(uuid), public.tournament_umpire_apply(uuid, int, jsonb, text) from public, anon;
grant execute on function
  public.my_tournament_orgs(), public.tournament_create_for(text, uuid, text, jsonb), public.my_tournaments(),
  public.tournament_umpire_state(uuid), public.tournament_umpire_apply(uuid, int, jsonb, text) to authenticated;
revoke execute on function public.tournament_helper_state(text), public.tournament_helper_apply(text, int, jsonb, text) from public;
grant execute on function public.tournament_helper_state(text), public.tournament_helper_apply(text, int, jsonb, text) to anon, authenticated;

notify pgrst, 'reload schema';
