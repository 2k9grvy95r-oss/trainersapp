-- Tournament program (Nico, 2026-12-21): the laptop program "tornooiprogramma" moves into the app.
-- A club organises a tournament; its club managers and tournament leaders run it (draw, tables, results).
-- Players and public follow it without login through a link with a token, but only the series
-- that were published ("publiceer live", per series).
--
-- All rows carry tournament_id. The app reads the whole tournament at once (tournament_state) and
-- writes changes in one transaction (tournament_apply), guarded by a revision number so that two
-- laptops never overwrite each other without noticing.

create table public.tournament (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  tabt_id int,
  season int,
  name text not null,
  date_from date,
  date_to date,
  venue text,
  tables int not null default 10 check (tables between 1 and 200),
  auto_tables boolean not null default false,
  rest_minutes int not null default 0 check (rest_minutes between 0 and 60),
  third_place boolean not null default false,       -- kleine finale for places 3 and 4
  officials text[] not null default '{}',           -- umpires that are not players
  print_per_page int not null default 4 check (print_per_page in (4, 6, 8)),
  print_order text not null default 'tafel' check (print_order in ('tafel', 'reeks')),
  public_token text not null unique default encode(gen_random_bytes(12), 'hex'),
  revision int not null default 0,
  imported_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (club_id, tabt_id)
);

create table public.tournament_series (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournament (id) on delete cascade,
  tabt_id int,
  name text not null,
  gender text not null default 'H',
  category text not null default 'SEN',
  start_time timestamptz,
  table_from int,
  table_to int,
  format text not null default 'groups' check (format in ('groups', 'knockout')),
  group_size int not null default 3,
  qualifiers int not null default 2,
  best_of int not null default 5 check (best_of in (3, 5, 7)),
  draw_seed bigint,
  stage text not null default 'registration' check (stage in ('registration', 'groups', 'knockout', 'done')),
  umpire_mode text not null default 'players' check (umpire_mode in ('players', 'officials', 'none')),
  published boolean not null default false,          -- visible on the public live page
  closed_at timestamptz,
  photo_path text,                                   -- podium photo in bucket "tournament-photos"
  sort int not null default 0
);
create index on public.tournament_series (tournament_id);

create table public.tournament_entry (                -- a player in a series
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournament (id) on delete cascade,
  series_id uuid not null references public.tournament_series (id) on delete cascade,
  member_id text,
  first_name text,
  last_name text,
  ranking text,
  club_code text,
  club_name text,
  absent boolean not null default false,
  absent_reason text,
  added_by_hand boolean not null default false
);
create index on public.tournament_entry (tournament_id);

create table public.tournament_group (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournament (id) on delete cascade,
  series_id uuid not null references public.tournament_series (id) on delete cascade,
  number int not null,
  table_no int
);
create index on public.tournament_group (tournament_id);

create table public.tournament_group_entry (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournament (id) on delete cascade,
  group_id uuid not null references public.tournament_group (id) on delete cascade,
  entry_id uuid not null references public.tournament_entry (id) on delete cascade,
  position int not null,
  unique (group_id, entry_id)
);
create index on public.tournament_group_entry (tournament_id);

create table public.tournament_match (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournament (id) on delete cascade,
  series_id uuid not null references public.tournament_series (id) on delete cascade,
  group_id uuid references public.tournament_group (id) on delete cascade,
  round int,                       -- knockout: players left (16, 8, 4, 2); 1 = kleine finale
  position int,
  number int not null,             -- number in the series, as in the VTTL export
  player1_id uuid references public.tournament_entry (id) on delete set null,
  player2_id uuid references public.tournament_entry (id) on delete set null,
  table_no int,
  status text not null default 'waiting' check (status in ('waiting', 'ready', 'playing', 'done')),
  sets jsonb not null default '[]',
  winner_id uuid references public.tournament_entry (id) on delete set null,
  walkover int not null default 0, -- 1 = forfeit, 2 = bye
  wo_reason text,
  umpire_entry_id uuid references public.tournament_entry (id) on delete set null,
  umpire_name text,
  umpire_manual boolean not null default false,
  called_at timestamptz,
  finished_at timestamptz,
  version int not null default 1
);
create index on public.tournament_match (tournament_id);

create table public.tournament_log (
  id bigint generated always as identity primary key,
  tournament_id uuid not null references public.tournament (id) on delete cascade,
  at timestamptz not null default now(),
  user_id uuid references auth.users (id) on delete set null,
  device text,
  what text not null
);
create index on public.tournament_log (tournament_id, id desc);

-- ---------------------------------------------------------------------------
-- Rights
-- ---------------------------------------------------------------------------
create function public.can_manage_club_tournaments(p_club uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_club_role(p_club, array['club_manager', 'tournament_leader']::public.app_role[])
$$;

create function public.can_manage_tournament(p_tournament uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.tournament t where t.id = p_tournament
                 and public.can_manage_club_tournaments(t.club_id))
$$;

alter table public.tournament enable row level security;
alter table public.tournament_series enable row level security;
alter table public.tournament_entry enable row level security;
alter table public.tournament_group enable row level security;
alter table public.tournament_group_entry enable row level security;
alter table public.tournament_match enable row level security;
alter table public.tournament_log enable row level security;

-- Reading: the people who run the tournament. Everything else goes through the functions below.
create policy tournament_read on public.tournament for select to authenticated
  using (public.can_manage_club_tournaments(club_id));
create policy tournament_series_read on public.tournament_series for select to authenticated
  using (public.can_manage_tournament(tournament_id));
create policy tournament_entry_read on public.tournament_entry for select to authenticated
  using (public.can_manage_tournament(tournament_id));
create policy tournament_group_read on public.tournament_group for select to authenticated
  using (public.can_manage_tournament(tournament_id));
create policy tournament_group_entry_read on public.tournament_group_entry for select to authenticated
  using (public.can_manage_tournament(tournament_id));
create policy tournament_match_read on public.tournament_match for select to authenticated
  using (public.can_manage_tournament(tournament_id));
create policy tournament_log_read on public.tournament_log for select to authenticated
  using (public.can_manage_tournament(tournament_id));

-- A new tournament for a club (empty; series and players come with tournament_apply).
create function public.tournament_create(p_club uuid, p_name text, p_fields jsonb default '{}')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.can_manage_club_tournaments(p_club) then
    raise exception 'geen tornooileider van deze club' using errcode = 'insufficient_privilege';
  end if;
  insert into public.tournament (club_id, name, tabt_id, season, date_from, date_to, venue, created_by)
  values (p_club, p_name, (p_fields->>'tabt_id')::int, (p_fields->>'season')::int, (p_fields->>'date_from')::date,
          (p_fields->>'date_to')::date, p_fields->>'venue', auth.uid())
  returning id into v_id;
  insert into public.tournament_log (tournament_id, user_id, what) values (v_id, auth.uid(), 'Tornooi aangemaakt');
  return v_id;
end $$;

-- The whole tournament as one JSON document, for the screens of the tournament leaders.
create function public.tournament_state(p_tournament uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_manage_tournament(p_tournament) then
    raise exception 'geen toegang tot dit tornooi' using errcode = 'insufficient_privilege';
  end if;
  return jsonb_build_object(
    'tournament', (select to_jsonb(t) from public.tournament t where t.id = p_tournament),
    'series', coalesce((select jsonb_agg(to_jsonb(s) order by s.sort, s.start_time, s.name) from public.tournament_series s where s.tournament_id = p_tournament), '[]'),
    'entries', coalesce((select jsonb_agg(to_jsonb(e)) from public.tournament_entry e where e.tournament_id = p_tournament), '[]'),
    'groups', coalesce((select jsonb_agg(to_jsonb(g) order by g.number) from public.tournament_group g where g.tournament_id = p_tournament), '[]'),
    'group_entries', coalesce((select jsonb_agg(to_jsonb(x) order by x.position) from public.tournament_group_entry x where x.tournament_id = p_tournament), '[]'),
    'matches', coalesce((select jsonb_agg(to_jsonb(m) order by m.number) from public.tournament_match m where m.tournament_id = p_tournament), '[]'));
end $$;

-- Apply a list of changes in one transaction: [{ "t": "<table>", "op": "upsert" | "delete", "row": {...} }].
-- `p_revision` must be the revision the changes were computed from; otherwise someone else changed
-- the tournament in between, and the app reloads and computes again (error code 40001).
-- Rows are always forced into this tournament. Returns the new revision.
create function public.tournament_apply(p_tournament uuid, p_revision int, p_changes jsonb, p_what text default null, p_device text default null)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_rev int;
  c jsonb;
  v_table text;
  v_row jsonb;
  v_cols text;
  v_set text;
begin
  if not public.can_manage_tournament(p_tournament) then
    raise exception 'geen toegang tot dit tornooi' using errcode = 'insufficient_privilege';
  end if;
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
      v_row := v_row - 'club_id' - 'public_token' - 'revision' - 'created_by' - 'created_at' || jsonb_build_object('id', p_tournament);
      if c->>'op' <> 'upsert' then raise exception 'een tornooi verwijder je niet zo'; end if;
    else
      v_row := v_row || jsonb_build_object('tournament_id', p_tournament);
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
end $$;

-- Delete a whole tournament.
create function public.tournament_delete(p_tournament uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_manage_tournament(p_tournament) then
    raise exception 'geen toegang tot dit tornooi' using errcode = 'insufficient_privilege';
  end if;
  delete from public.tournament where id = p_tournament;
end $$;

-- The public live page (no login): only published series, without member numbers.
create function public.tournament_public(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  with t as (select * from public.tournament where public_token = p_token),
       s as (select * from public.tournament_series where tournament_id = (select id from t) and published)
  select case when exists (select 1 from t) then jsonb_build_object(
    'tournament', (select jsonb_build_object('id', id, 'name', name, 'date_from', date_from, 'date_to', date_to,
                                             'venue', venue, 'tables', tables, 'revision', revision) from t),
    'series', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'start_time', start_time, 'format', format,
                          'qualifiers', qualifiers, 'best_of', best_of, 'stage', stage, 'photo_path', photo_path, 'closed_at', closed_at)
                          order by sort, start_time, name) from s), '[]'),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'series_id', e.series_id, 'first_name', e.first_name,
                          'last_name', e.last_name, 'ranking', e.ranking, 'club_name', e.club_name, 'absent', e.absent))
                          from public.tournament_entry e where e.series_id in (select id from s)), '[]'),
    'groups', coalesce((select jsonb_agg(to_jsonb(g) order by g.number) from public.tournament_group g where g.series_id in (select id from s)), '[]'),
    'group_entries', coalesce((select jsonb_agg(to_jsonb(x) order by x.position) from public.tournament_group_entry x
                                join public.tournament_group g on g.id = x.group_id where g.series_id in (select id from s)), '[]'),
    'matches', coalesce((select jsonb_agg(to_jsonb(m) - 'wo_reason' order by m.number) from public.tournament_match m where m.series_id in (select id from s)), '[]'))
  end
$$;

revoke execute on function public.tournament_create(uuid, text, jsonb), public.tournament_state(uuid),
  public.tournament_apply(uuid, int, jsonb, text, text), public.tournament_delete(uuid) from public, anon;
grant execute on function public.tournament_create(uuid, text, jsonb), public.tournament_state(uuid),
  public.tournament_apply(uuid, int, jsonb, text, text), public.tournament_delete(uuid) to authenticated;
grant execute on function public.tournament_public(text) to anon, authenticated;

-- Podium photos: public bucket, path "<tournament id>/<series id>.jpg", written by who runs the tournament.
insert into storage.buckets (id, name, public) values ('tournament-photos', 'tournament-photos', true)
on conflict (id) do nothing;
create policy tournament_photos_read on storage.objects for select using (bucket_id = 'tournament-photos');
create policy tournament_photos_write on storage.objects for insert to authenticated
  with check (bucket_id = 'tournament-photos' and split_part(name, '/', 1) ~ '^[0-9a-f-]{36}$'
              and public.can_manage_tournament(split_part(name, '/', 1)::uuid));
create policy tournament_photos_update on storage.objects for update to authenticated
  using (bucket_id = 'tournament-photos' and split_part(name, '/', 1) ~ '^[0-9a-f-]{36}$'
         and public.can_manage_tournament(split_part(name, '/', 1)::uuid));
create policy tournament_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'tournament-photos' and split_part(name, '/', 1) ~ '^[0-9a-f-]{36}$'
         and public.can_manage_tournament(split_part(name, '/', 1)::uuid));

notify pgrst, 'reload schema';
