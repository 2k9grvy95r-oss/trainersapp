-- GDPR phase 2: audit log of sensitive actions and a personal data export.
-- The audit log is kept at least 24 months; nobody can change or delete entries
-- (erasure in phase 3 only anonymises the names in it).

create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid references public.profile (id) on delete set null,
  actor_label text,
  action text not null check (action in (
    'VIEW_INJURY', 'UPDATE_INJURY', 'VIEW_EVALUATION', 'UPDATE_EVALUATION', 'EXPORT_PERSONAL_DATA',
    'DELETE_PLAYER', 'CONSENT_GRANTED', 'CONSENT_REVOKED', 'ERASURE_REQUESTED', 'ERASURE_CONFIRMED',
    'ERASURE_CANCELLED', 'ANONYMIZED')),
  player_id uuid references public.player (id) on delete set null,
  player_label text,
  details jsonb not null default '{}'
);
create index on public.audit_log (player_id, at desc);
create index on public.audit_log (at desc);

create function public.write_audit(p_action text, p_player uuid, p_details jsonb default '{}')
returns void
language sql security definer set search_path = public as $$
  insert into public.audit_log (actor_id, actor_label, action, player_id, player_label, details)
  select auth.uid(),
         (select coalesce(full_name, email) from public.profile where id = auth.uid()),
         p_action, p_player,
         (select first_name || ' ' || last_name from public.player where id = p_player),
         coalesce(p_details, '{}')
$$;
revoke execute on function public.write_audit(text, uuid, jsonb) from public, anon, authenticated;

-- The app logs what someone looked at; only viewing actions, and only for players they may see.
create function public.log_view(p_action text, p_player uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_action not in ('VIEW_INJURY', 'VIEW_EVALUATION') or public.player_access(p_player) is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform public.write_audit(p_action, p_player);
end;
$$;

-- Changes are logged by triggers, whoever makes them.
create function public.audit_injury() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.write_audit('UPDATE_INJURY', coalesce(new.player_id, old.player_id),
    jsonb_build_object('operation', lower(tg_op), 'injury_id', coalesce(new.id, old.id)));
  return coalesce(new, old);
end;
$$;
create trigger audit_injury after insert or update or delete on public.injury
  for each row execute function public.audit_injury();

create function public.audit_evaluation() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.write_audit('UPDATE_EVALUATION', coalesce(new.player_id, old.player_id),
    jsonb_build_object('operation', lower(tg_op), 'table', tg_table_name));
  return coalesce(new, old);
end;
$$;
create trigger audit_aspect_rating after insert or update or delete on public.player_aspect_rating
  for each row execute function public.audit_evaluation();
create trigger audit_exercise_rating after insert or update or delete on public.player_exercise_rating
  for each row execute function public.audit_evaluation();

create function public.audit_consent() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.write_audit(case when new.granted then 'CONSENT_GRANTED' else 'CONSENT_REVOKED' end,
    new.player_id, jsonb_build_object('consent_type', new.consent_type, 'version', new.consent_version));
  return new;
end;
$$;
create trigger audit_consent after insert on public.parent_consent
  for each row execute function public.audit_consent();

create function public.audit_player_delete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (actor_id, actor_label, action, player_id, player_label)
  values (auth.uid(), (select coalesce(full_name, email) from public.profile where id = auth.uid()),
          'DELETE_PLAYER', null, old.first_name || ' ' || old.last_name);
  return old;
end;
$$;
create trigger audit_player_delete before delete on public.player
  for each row execute function public.audit_player_delete();

-- Who may see a player's audit trail and export the data: the player (own login),
-- parents and guardians, and the club manager. Admins too.
create function public.can_access_personal_data(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
    or exists (select 1 from public.player where id = p_player and user_id = auth.uid())
    or exists (select 1 from public.parent_child where player_id = p_player and parent_id = auth.uid())
    or exists (select 1 from public.guardian where player_id = p_player and user_id = auth.uid())
    or public.is_club_manager_of_player(p_player)
$$;

alter table public.audit_log enable row level security;
create policy audit_log_select on public.audit_log for select to authenticated
  using (public.is_admin() or (player_id is not null and public.can_access_personal_data(player_id)));
grant select on public.audit_log to authenticated;

-- ---------------------------------------------------------------------------
-- Export of everything the app keeps about a player, one JSON object per part.
-- ---------------------------------------------------------------------------
create function public.personal_data_export(p_player uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v jsonb;
begin
  if not public.can_access_personal_data(p_player) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform public.write_audit('EXPORT_PERSONAL_DATA', p_player);
  select jsonb_build_object(
    'profiel', (select to_jsonb(p) - 'user_id' from public.player p where p.id = p_player),
    'club', (select jsonb_build_object('naam', c.name, 'tabt_code', c.tabt_code, 'provincie', pr.name)
             from public.player p join public.club c on c.id = p.club_id
             join public.province pr on pr.id = c.province_id where p.id = p_player),
    'klassement', (select jsonb_build_object('klassement', ranking, 'lidnummer', member_number)
                   from public.player where id = p_player),
    'ouders_voogden', coalesce((select jsonb_agg(to_jsonb(g) - 'user_id') from public.guardian g where g.player_id = p_player), '[]'),
    'groepen', coalesce((select jsonb_agg(jsonb_build_object(
                  'groep', g.name, 'seizoen', s.name, 'van', gm.valid_from, 'tot', gm.valid_to,
                  'van_club', c.name, 'provincie', pr.name, 'vleugel', w.name) order by gm.valid_from)
                from public.group_member gm
                join public.training_group g on g.id = gm.group_id
                join public.season s on s.id = g.season_id
                left join public.club c on c.id = g.club_id
                left join public.province pr on pr.id = g.province_id
                left join public.wing w on w.id = g.wing_id
                where gm.player_id = p_player), '[]'),
    'aanwezigheden', coalesce((select jsonb_agg(jsonb_build_object(
                  'datum', t.date, 'groep', g.name, 'status', a.status, 'opmerking', a.remark) order by t.date)
                from public.attendance a join public.training t on t.id = a.training_id
                join public.training_group g on g.id = t.group_id
                where a.player_id = p_player), '[]'),
    'afmeldingen', coalesce((select jsonb_agg(to_jsonb(x) - 'reported_by' order by x.from_date)
                from public.absence x where x.player_id = p_player), '[]'),
    'evaluaties', jsonb_build_object(
       'per_oefening', coalesce((select jsonb_agg(jsonb_build_object(
                  'datum', t.date, 'sterren', r.stars, 'notitie', r.note) order by t.date)
                from public.player_exercise_rating r
                join public.training_exercise te on te.id = r.training_exercise_id
                join public.training_block b on b.id = te.block_id
                join public.training t on t.id = b.training_id
                where r.player_id = p_player), '[]'),
       'per_aspect', coalesce((select jsonb_agg(jsonb_build_object(
                  'datum', r.rated_on, 'aspect', r.aspect, 'criterium', cr.name_nl, 'sterren', r.stars, 'notitie', r.note)
                  order by r.rated_on)
                from public.player_aspect_rating r left join public.criterion cr on cr.id = r.criterion_id
                where r.player_id = p_player), '[]'),
       'wedstrijden', coalesce((select jsonb_agg(jsonb_build_object(
                  'tegenstander', m.opponent_name, 'sets', m.sets, 'gewonnen', m.won,
                  'beoordelingen', (select jsonb_agg(jsonb_build_object('aspect', mr.aspect, 'sterren', mr.stars, 'notitie', mr.note))
                                    from public.match_rating mr where mr.match_id = m.id)) order by m.created_at)
                from public.match m where m.player_id = p_player), '[]')),
    'blessures', coalesce((select jsonb_agg(to_jsonb(i) - 'created_by' order by i.start_date)
                from public.injury i where i.player_id = p_player), '[]'),
    'toestemmingen', coalesce((select jsonb_agg(jsonb_build_object(
                  'type', c.consent_type, 'gegeven', c.granted, 'versie', c.consent_version,
                  'op', c.granted_at, 'ingetrokken', c.revoked_at, 'vervalt', c.expires_at) order by c.granted_at)
                from public.parent_consent c where c.player_id = p_player), '[]'),
    'audit', coalesce((select jsonb_agg(jsonb_build_object(
                  'wanneer', l.at, 'actie', l.action, 'door', l.actor_label) order by l.at)
                from public.audit_log l where l.player_id = p_player), '[]')
  ) into v;
  return v;
end;
$$;

revoke execute on function public.log_view(text, uuid) from public, anon;
revoke execute on function public.personal_data_export(uuid) from public, anon;
grant execute on function public.log_view(text, uuid) to authenticated;
grant execute on function public.personal_data_export(uuid) to authenticated;
