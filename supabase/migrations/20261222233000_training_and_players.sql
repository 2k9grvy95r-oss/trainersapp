-- Package 2 of the review of 2026-12-22 (Nico: "los op"): "ik kom / ik kom niet" for trainings,
-- physical tests, self-evaluation, lifts, polls in the chat. And the second half of the shielding
-- of e-mail addresses: the app no longer reads profile.email.

-- 1. E-mail addresses ---------------------------------------------------------------------------
-- Column rights instead of the whole table. Functions of the database still use the address.
revoke select on public.profile from anon, authenticated;
grant select (id, full_name, display_name, locale, is_admin, last_context, created_at) on public.profile to authenticated;

-- 2. "Ik kom / ik kom niet" ---------------------------------------------------------------------
create table public.training_rsvp (
  training_id uuid not null references public.training (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  coming boolean not null,
  answered_by uuid references public.profile (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (training_id, player_id)
);
create index training_rsvp_player_idx on public.training_rsvp (player_id);
create index training_rsvp_answered_by_idx on public.training_rsvp (answered_by);
alter table public.training_rsvp enable row level security;
create policy training_rsvp_read on public.training_rsvp for select to authenticated
  using (public.can_view_player_details(player_id));
revoke insert, update, delete, truncate on public.training_rsvp from anon, authenticated;

alter table public.training add column rsvp_reminded_at timestamptz;
-- The trainers of a group choose whether who did not answer hears it the day before.
alter table public.training_group add column rsvp_reminder boolean not null default false;

create function public.answer_training(p_training uuid, p_player uuid, p_coming boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.training;
  v_before boolean;
begin
  select * into t from public.training where id = p_training;
  if not found or coalesce(public.player_access(p_player), '') not in ('self', 'family')
     or not exists (select 1 from public.group_member gm where gm.group_id = t.group_id and gm.player_id = p_player
                    and public.in_range(gm.valid_from, gm.valid_to)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if t.status <> 'planned' or t.date < (now() at time zone 'Europe/Brussels')::date or p_coming is null then
    raise exception 'not open' using errcode = '22023';
  end if;
  select coming into v_before from public.training_rsvp where training_id = p_training and player_id = p_player;
  insert into public.training_rsvp (training_id, player_id, coming, answered_by)
  values (p_training, p_player, p_coming, auth.uid())
  on conflict (training_id, player_id) do update set coming = excluded.coming, answered_by = excluded.answered_by, updated_at = now();
  -- The trainers hear a "no" like any other absence.
  if not p_coming and v_before is distinct from false then
    insert into public.notification (user_id, kind, payload)
    select u.id, 'absence', jsonb_build_object('player_id', p_player, 'player', public.player_name(p_player), 'from', t.date, 'to', t.date)
    from (select t.trainer_id as id union select t.co_trainer_id union
          select gt.user_id from public.group_trainer gt where gt.group_id = t.group_id and public.in_range(gt.valid_from, gt.valid_to)) u
    where u.id is not null and u.id is distinct from auth.uid();
  end if;
end;
$$;

-- Another day: the answers no longer count.
create function public.clear_training_rsvp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.training_rsvp where training_id = new.id;
  return new;
end;
$$;
create trigger training_rsvp_date after update of date on public.training
  for each row when (old.date is distinct from new.date) execute function public.clear_training_rsvp();

-- Players without an answer (a reported absence is an answer), and who speaks for them.
create function public.send_rsvp_reminders(p_training uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_n integer;
begin
  insert into public.notification (user_id, kind, payload)
  select distinct f.user_id, 'training_rsvp',
         jsonb_build_object('training_id', t.id, 'player', public.player_name(gm.player_id), 'date', t.date,
                            'time', to_char(t.start_time, 'HH24:MI'), 'group', g.name)
  from public.training t
  join public.training_group g on g.id = t.group_id
  join public.group_member gm on gm.group_id = g.id and public.in_range(gm.valid_from, gm.valid_to)
  cross join lateral public.player_followers(gm.player_id) f
  where t.id = p_training and f.user_id is not null
    and not exists (select 1 from public.training_rsvp r where r.training_id = t.id and r.player_id = gm.player_id)
    and not exists (select 1 from public.absence a where a.player_id = gm.player_id and t.date between a.from_date and a.to_date);
  get diagnostics v_n = row_count;
  update public.training set rsvp_reminded_at = now() where id = p_training;
  return v_n;
end;
$$;

create function public.remind_rsvp(p_training uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  t public.training;
begin
  select * into t from public.training where id = p_training;
  if not found or not public.can_edit_training(p_training) then raise exception 'not allowed' using errcode = '42501'; end if;
  if t.status <> 'planned' or t.date < (now() at time zone 'Europe/Brussels')::date or t.rsvp_reminded_at > now() - interval '1 day' then
    raise exception 'cannot remind now' using errcode = '22023';
  end if;
  return public.send_rsvp_reminders(p_training);
end;
$$;

create function public.set_group_rsvp_reminder(p_group uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_plan_group(p_group) then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.training_group set rsvp_reminder = coalesce(p_on, false) where id = p_group;
end;
$$;

create function public.queue_rsvp_reminders() returns integer
language sql security definer set search_path = public as $$
  select coalesce(sum(public.send_rsvp_reminders(t.id)), 0)::integer
  from public.training t join public.training_group g on g.id = t.group_id
  where g.rsvp_reminder and t.status = 'planned' and t.date = (now() at time zone 'Europe/Brussels')::date + 1
    and (t.rsvp_reminded_at is null or t.rsvp_reminded_at < now() - interval '12 hours')
$$;
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('rsvp-reminders', '15 16 * * *', 'select public.queue_rsvp_reminders()');
  end if;
end;
$$;

-- 3. Physical tests -----------------------------------------------------------------------------
create table public.fitness_test (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name_nl text not null,
  name_fr text not null,
  name_en text not null,
  unit text not null,
  lower_is_better boolean not null default false,
  sort smallint not null default 0
);
alter table public.fitness_test enable row level security;
create policy fitness_test_read on public.fitness_test for select to authenticated using (true);
revoke insert, update, delete, truncate on public.fitness_test from anon, authenticated;
insert into public.fitness_test (code, name_nl, name_fr, name_en, unit, lower_is_better, sort) values
  ('broad_jump', 'Verspringen uit stand', 'Saut en longueur sans élan', 'Standing long jump', 'cm', false, 1),
  ('vertical_jump', 'Hoogtesprong uit stand', 'Détente verticale', 'Vertical jump', 'cm', false, 2),
  ('sprint_20m', 'Sprint 20 meter', 'Sprint 20 mètres', '20 metre sprint', 's', true, 3),
  ('side_step', 'Zijwaartse passen in 30 seconden', 'Pas latéraux en 30 secondes', 'Side steps in 30 seconds', 'x', false, 4),
  ('rope_30s', 'Touwspringen in 30 seconden', 'Corde à sauter en 30 secondes', 'Rope skipping in 30 seconds', 'x', false, 5),
  ('shuttle_run', 'Conditie: shuttle run (trap)', 'Endurance : navette (palier)', 'Endurance: shuttle run (level)', '', false, 6),
  ('plank', 'Plank', 'Gainage (planche)', 'Plank', 's', false, 7),
  ('sit_reach', 'Lenigheid: zittend reiken', 'Souplesse assis', 'Sit and reach', 'cm', false, 8);

create table public.fitness_result (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.player (id) on delete cascade,
  test_id uuid not null references public.fitness_test (id),
  tested_on date not null default current_date,
  value numeric(7, 2) not null check (value > -100 and value < 10000),
  created_by uuid default auth.uid() references public.profile (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (player_id, test_id, tested_on)
);
create index fitness_result_test_idx on public.fitness_result (test_id);
create index fitness_result_created_by_idx on public.fitness_result (created_by);
alter table public.fitness_result enable row level security;
create policy fitness_result_read on public.fitness_result for select to authenticated using (public.can_view_player_details(player_id));
create policy fitness_result_insert on public.fitness_result for insert to authenticated with check (public.can_rate_player(player_id));
create policy fitness_result_update on public.fitness_result for update to authenticated
  using (public.can_rate_player(player_id)) with check (public.can_rate_player(player_id));
create policy fitness_result_delete on public.fitness_result for delete to authenticated using (public.can_rate_player(player_id));

-- 4. Self-evaluation ----------------------------------------------------------------------------
create table public.self_rating (
  training_id uuid not null references public.training (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  technique smallint check (technique between 1 and 5),
  physical smallint check (physical between 1 and 5),
  mental smallint check (mental between 1 and 5),
  behaviour smallint check (behaviour between 1 and 5),
  note text check (length(note) <= 500),
  updated_at timestamptz not null default now(),
  primary key (training_id, player_id)
);
create index self_rating_player_idx on public.self_rating (player_id);
alter table public.self_rating enable row level security;
create policy self_rating_read on public.self_rating for select to authenticated using (public.can_view_player_details(player_id));
revoke insert, update, delete, truncate on public.self_rating from anon, authenticated;

-- By the player; by a parent only for a child without an account of its own.
create function public.may_self_rate(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.player_access(p_player) = 'self'
    or (public.player_access(p_player) = 'family' and exists (select 1 from public.player where id = p_player and user_id is null))
$$;

create function public.save_self_rating(p_training uuid, p_player uuid, p_technique integer, p_physical integer,
                                        p_mental integer, p_behaviour integer, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.training;
  v_today date := (now() at time zone 'Europe/Brussels')::date;
begin
  select * into t from public.training where id = p_training;
  if not found or not coalesce(public.may_self_rate(p_player), false)
     or not exists (select 1 from public.group_member where group_id = t.group_id and player_id = p_player) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if t.status not in ('planned', 'given') or t.date > v_today or t.date < v_today - 14
     or coalesce(p_technique, p_physical, p_mental, p_behaviour) is null then
    raise exception 'not open' using errcode = '22023';
  end if;
  insert into public.self_rating (training_id, player_id, technique, physical, mental, behaviour, note)
  values (p_training, p_player, p_technique, p_physical, p_mental, p_behaviour, nullif(left(trim(coalesce(p_note, '')), 500), ''))
  on conflict (training_id, player_id) do update
    set technique = excluded.technique, physical = excluded.physical, mental = excluded.mental,
        behaviour = excluded.behaviour, note = excluded.note, updated_at = now();
end;
$$;

-- Trainings of the last two weeks the player can still look back on.
create function public.self_rating_open(p_player uuid)
returns table (training_id uuid, date date, group_name text, technique smallint, physical smallint, mental smallint, behaviour smallint, note text)
language sql stable security definer set search_path = public as $$
  select t.id, t.date, g.name, s.technique, s.physical, s.mental, s.behaviour, s.note
  from public.training t
  join public.training_group g on g.id = t.group_id
  join public.group_member gm on gm.group_id = g.id and gm.player_id = p_player and public.in_range(gm.valid_from, gm.valid_to)
  left join public.self_rating s on s.training_id = t.id and s.player_id = p_player
  left join public.attendance a on a.training_id = t.id and a.player_id = p_player
  where public.may_self_rate(p_player) and t.status = 'given'
    and t.date between (now() at time zone 'Europe/Brussels')::date - 14 and (now() at time zone 'Europe/Brussels')::date
    and coalesce(a.status::text, 'present') in ('present', 'late')
  order by t.date desc limit 5
$$;

-- Averages of the last 90 days side by side. Runs as the user: only stars this person may see.
create function public.self_vs_trainer(p_player uuid)
returns table (aspect text, self_avg numeric, self_count bigint, trainer_avg numeric, trainer_count bigint)
language sql stable set search_path = public as $$
  with s as (
    select x.aspect, x.stars from public.self_rating r join public.training t on t.id = r.training_id
    cross join lateral (values ('technique', r.technique), ('physical', r.physical), ('mental', r.mental), ('behaviour', r.behaviour)) x (aspect, stars)
    where r.player_id = p_player and x.stars is not null and t.date >= current_date - 90),
  tr as (
    select a.aspect::text as aspect, a.stars from public.player_aspect_rating a where a.player_id = p_player and a.rated_on >= current_date - 90
    union all
    select 'technique', e.stars from public.player_exercise_rating e where e.player_id = p_player and e.rated_at >= current_date - 90)
  select n.aspect,
         (select round(avg(stars), 1) from s where s.aspect = n.aspect), (select count(*) from s where s.aspect = n.aspect),
         (select round(avg(stars), 1) from tr where tr.aspect = n.aspect), (select count(*) from tr where tr.aspect = n.aspect)
  from unnest(array['technique', 'physical', 'mental', 'behaviour']) with ordinality n (aspect, sort)
  order by n.sort
$$;

-- 5. Lifts --------------------------------------------------------------------------------------
create table public.ride (
  id uuid primary key default gen_random_uuid(),
  training_id uuid references public.training (id) on delete cascade,
  event_id uuid references public.event (id) on delete cascade,
  user_id uuid not null references public.profile (id) on delete cascade,
  player_id uuid references public.player (id) on delete cascade,
  kind text not null check (kind in ('offer', 'ask')),
  seats smallint not null default 1 check (seats between 1 and 8),
  note text check (length(note) <= 300),
  created_at timestamptz not null default now(),
  check (num_nonnulls(training_id, event_id) = 1)
);
create index ride_training_idx on public.ride (training_id);
create index ride_event_idx on public.ride (event_id);
create index ride_user_idx on public.ride (user_id);
create index ride_player_idx on public.ride (player_id);
-- Who rides along with an offer, or who takes the person who asks.
create table public.ride_reply (
  ride_id uuid not null references public.ride (id) on delete cascade,
  user_id uuid not null references public.profile (id) on delete cascade,
  player_id uuid references public.player (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (ride_id, user_id)
);
create index ride_reply_user_idx on public.ride_reply (user_id);
create index ride_reply_player_idx on public.ride_reply (player_id);
-- Only through the functions below: they show names to people of the same training or match.
alter table public.ride enable row level security;
alter table public.ride_reply enable row level security;
revoke all on public.ride, public.ride_reply from anon, authenticated;

create function public.can_see_rides(p_training uuid, p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(case when p_training is not null then public.can_view_training(p_training)
                       when p_event is not null then public.can_view_event(p_event) end, false)
$$;
create function public.ride_person(p_user uuid, p_player uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(public.player_name(p_player), (select display_name from public.profile where id = p_user), '?')
$$;

create function public.ride_board(p_training uuid, p_event uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_see_rides(p_training, p_event) then return null; end if;
  return jsonb_build_object(
    'title', coalesce((select g.name from public.training t join public.training_group g on g.id = t.group_id where t.id = p_training),
                      (select e.name from public.event e where e.id = p_event)),
    'date', coalesce((select t.date from public.training t where t.id = p_training), (select e.date from public.event e where e.id = p_event)),
    'time', coalesce((select to_char(t.start_time, 'HH24:MI') from public.training t where t.id = p_training),
                     (select to_char(e.start_time, 'HH24:MI') from public.event e where e.id = p_event)),
    'location', (select e.location from public.event e where e.id = p_event),
    'rides', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'kind', r.kind, 'name', public.ride_person(r.user_id, r.player_id), 'seats', r.seats, 'note', r.note,
        'mine', r.user_id = auth.uid(),
        'joined', exists (select 1 from public.ride_reply x where x.ride_id = r.id and x.user_id = auth.uid()),
        'replies', coalesce((select jsonb_agg(public.ride_person(x.user_id, x.player_id) order by x.created_at) from public.ride_reply x where x.ride_id = r.id), '[]'))
        order by r.kind desc, r.created_at)
      from public.ride r
      where (p_training is not null and r.training_id = p_training) or (p_event is not null and r.event_id = p_event)), '[]'));
end;
$$;

create function public.add_ride(p_training uuid, p_event uuid, p_kind text, p_seats integer, p_note text, p_player uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if num_nonnulls(p_training, p_event) <> 1 then raise exception 'one of both' using errcode = '22023'; end if;
  if not public.can_see_rides(p_training, p_event)
     or (p_player is not null and coalesce(public.player_access(p_player), '') not in ('self', 'family')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.ride (training_id, event_id, user_id, player_id, kind, seats, note)
  values (p_training, p_event, auth.uid(), p_player, p_kind, case when p_kind = 'ask' then 1 else p_seats end, nullif(left(trim(coalesce(p_note, '')), 300), ''));
end;
$$;

create function public.ride_note(p_ride uuid, p_to uuid, p_status text, p_author text) returns void
language sql security definer set search_path = public as $$
  insert into public.notification (user_id, kind, payload)
  select p_to, 'ride', jsonb_build_object('status', p_status, 'author', p_author,
           'event', coalesce(g.name, e.name), 'date', coalesce(t.date, e.date),
           'path', '/rides/' || case when r.training_id is not null then 'training/' || r.training_id else 'event/' || r.event_id end)
  from public.ride r
  left join public.training t on t.id = r.training_id
  left join public.training_group g on g.id = t.group_id
  left join public.event e on e.id = r.event_id
  where r.id = p_ride and p_to is distinct from auth.uid()
$$;

create function public.reply_ride(p_ride uuid, p_join boolean, p_player uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  r public.ride;
  v_player uuid;
  v_n integer;
begin
  select * into r from public.ride where id = p_ride for update;
  if not found or not public.can_see_rides(r.training_id, r.event_id) or r.user_id = auth.uid()
     or (p_player is not null and coalesce(public.player_access(p_player), '') not in ('self', 'family')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_join then
    if (select count(*) from public.ride_reply where ride_id = p_ride) >= r.seats then
      raise exception 'full' using errcode = '22023';
    end if;
    insert into public.ride_reply (ride_id, user_id, player_id) values (p_ride, auth.uid(), p_player) on conflict do nothing;
    get diagnostics v_n = row_count;
    if v_n > 0 then
      perform public.ride_note(p_ride, r.user_id, case r.kind when 'offer' then 'join' else 'take' end, public.ride_person(auth.uid(), p_player));
    end if;
  else
    delete from public.ride_reply where ride_id = p_ride and user_id = auth.uid() returning player_id into v_player;
    if found then
      perform public.ride_note(p_ride, r.user_id, 'leave', public.ride_person(auth.uid(), v_player));
    end if;
  end if;
end;
$$;

create function public.remove_ride(p_ride uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  r public.ride;
begin
  select * into r from public.ride where id = p_ride;
  if not found or (r.user_id is distinct from auth.uid() and not public.is_admin()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform public.ride_note(p_ride, x.user_id, 'gone', public.ride_person(r.user_id, r.player_id)) from public.ride_reply x where x.ride_id = p_ride;
  delete from public.ride where id = p_ride;
end;
$$;

-- 6. Polls in the chat --------------------------------------------------------------------------
create table public.chat_poll (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.chat_channel (id) on delete cascade,
  author_id uuid references public.profile (id) on delete set null,
  question text not null check (length(question) between 1 and 300),
  options text[] not null check (cardinality(options) between 2 and 10),
  multiple boolean not null default false,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create index chat_poll_channel_idx on public.chat_poll (channel_id);
create index chat_poll_author_idx on public.chat_poll (author_id);
create table public.chat_poll_vote (
  poll_id uuid not null references public.chat_poll (id) on delete cascade,
  user_id uuid not null references public.profile (id) on delete cascade,
  option smallint not null,
  primary key (poll_id, user_id, option)
);
create index chat_poll_vote_user_idx on public.chat_poll_vote (user_id);
alter table public.chat_poll enable row level security;
alter table public.chat_poll_vote enable row level security;
revoke all on public.chat_poll, public.chat_poll_vote from anon, authenticated;
alter table public.chat_message add column poll_id uuid references public.chat_poll (id) on delete set null;
create index chat_message_poll_idx on public.chat_message (poll_id);

create function public.create_poll(p_channel uuid, p_question text, p_options text[], p_multiple boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_options text[];
begin
  if not public.can_use_channel(p_channel) then raise exception 'not allowed' using errcode = '42501'; end if;
  select array_agg(left(trim(o), 100) order by n) into v_options from unnest(p_options) with ordinality u (o, n) where trim(coalesce(o, '')) <> '';
  if coalesce(trim(p_question), '') = '' or coalesce(cardinality(v_options), 0) not between 2 and 10 then
    raise exception 'question and two options' using errcode = '22023';
  end if;
  insert into public.chat_poll (channel_id, author_id, question, options, multiple)
  values (p_channel, auth.uid(), left(trim(p_question), 300), v_options, coalesce(p_multiple, false)) returning id into v_id;
  insert into public.chat_message (channel_id, author_id, body, poll_id) values (p_channel, auth.uid(), '📊 ' || left(trim(p_question), 300), v_id);
  return v_id;
end;
$$;

-- Counts for everybody in the chat; who voted what stays between the voter and the database.
create function public.chat_polls(p_channel uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.can_use_channel(p_channel) then coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'question', p.question, 'options', p.options, 'multiple', p.multiple, 'closed', p.closed_at is not null,
      'own', p.author_id is not distinct from auth.uid(),
      'counts', (select jsonb_agg((select count(*) from public.chat_poll_vote v where v.poll_id = p.id and v.option = i) order by i)
                 from generate_series(1, cardinality(p.options)) i),
      'voters', (select count(distinct v.user_id) from public.chat_poll_vote v where v.poll_id = p.id),
      'mine', coalesce((select jsonb_agg(v.option) from public.chat_poll_vote v where v.poll_id = p.id and v.user_id = auth.uid()), '[]')))
    from public.chat_poll p where p.channel_id = p_channel), '[]') end
$$;

create function public.vote_poll(p_poll uuid, p_options integer[]) returns void
language plpgsql security definer set search_path = public as $$
declare
  p public.chat_poll;
begin
  select * into p from public.chat_poll where id = p_poll;
  if not found or not public.can_use_channel(p.channel_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p.closed_at is not null or (not p.multiple and coalesce(cardinality(p_options), 0) > 1)
     or exists (select 1 from unnest(p_options) o where o is null or o < 1 or o > cardinality(p.options)) then
    raise exception 'not possible' using errcode = '22023';
  end if;
  delete from public.chat_poll_vote where poll_id = p_poll and user_id = auth.uid();
  insert into public.chat_poll_vote (poll_id, user_id, option) select distinct p_poll, auth.uid(), o from unnest(p_options) o;
end;
$$;

create function public.close_poll(p_poll uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.chat_poll set closed_at = now() where id = p_poll and author_id = auth.uid() and closed_at is null;
  if not found then raise exception 'not allowed' using errcode = '42501'; end if;
end;
$$;

-- 7. Rights, default e-mail and the export of personal data ---------------------------------------
revoke execute on function
  public.answer_training(uuid, uuid, boolean), public.clear_training_rsvp(), public.send_rsvp_reminders(uuid), public.remind_rsvp(uuid),
  public.set_group_rsvp_reminder(uuid, boolean), public.queue_rsvp_reminders(), public.may_self_rate(uuid),
  public.save_self_rating(uuid, uuid, integer, integer, integer, integer, text), public.self_rating_open(uuid), public.self_vs_trainer(uuid),
  public.can_see_rides(uuid, uuid), public.ride_person(uuid, uuid), public.ride_board(uuid, uuid),
  public.add_ride(uuid, uuid, text, integer, text, uuid), public.ride_note(uuid, uuid, text, text), public.reply_ride(uuid, boolean, uuid),
  public.remove_ride(uuid), public.create_poll(uuid, text, text[], boolean), public.chat_polls(uuid), public.vote_poll(uuid, integer[]), public.close_poll(uuid)
  from public, anon, authenticated;
grant execute on function
  public.answer_training(uuid, uuid, boolean), public.remind_rsvp(uuid), public.set_group_rsvp_reminder(uuid, boolean),
  public.save_self_rating(uuid, uuid, integer, integer, integer, integer, text), public.self_rating_open(uuid), public.self_vs_trainer(uuid),
  public.ride_board(uuid, uuid), public.add_ride(uuid, uuid, text, integer, text, uuid), public.reply_ride(uuid, boolean, uuid), public.remove_ride(uuid),
  public.create_poll(uuid, text, text[], boolean), public.chat_polls(uuid), public.vote_poll(uuid, integer[]), public.close_poll(uuid)
  to authenticated;

do $$
declare
  v_def text := pg_get_functiondef('public.default_email(text)'::regprocedure);
begin
  if v_def not like '%training_rsvp%' then
    execute replace(v_def, 'p_kind in (', 'p_kind in (''training_rsvp'', ''ride'', ');
  end if;
end;
$$;

create or replace function public.personal_data_export(p_player uuid) returns jsonb
language sql security definer set search_path = public as $$
  select public.personal_data_export_v2(p_player) || jsonb_build_object(
    'interne_notas', coalesce((
      select jsonb_agg(jsonb_build_object('datum', n.updated_at, 'tekst', n.text) order by n.updated_at)
      from public.staff_note n where n.player_id = p_player), '[]'),
    'aanwezigheid_doorgegeven', coalesce((
      select jsonb_agg(jsonb_build_object('datum', t.date, 'komt', r.coming) order by t.date)
      from public.training_rsvp r join public.training t on t.id = r.training_id where r.player_id = p_player), '[]'),
    'fysieke_testen', coalesce((
      select jsonb_agg(jsonb_build_object('datum', f.tested_on, 'test', x.name_nl, 'resultaat', f.value, 'eenheid', x.unit) order by f.tested_on)
      from public.fitness_result f join public.fitness_test x on x.id = f.test_id where f.player_id = p_player), '[]'),
    'zelfbeoordelingen', coalesce((
      select jsonb_agg(jsonb_build_object('datum', t.date, 'techniek', s.technique, 'fysiek', s.physical, 'mentaal', s.mental,
                                          'gedrag', s.behaviour, 'opmerking', s.note) order by t.date)
      from public.self_rating s join public.training t on t.id = s.training_id where s.player_id = p_player), '[]'),
    'meerijden', coalesce((
      select jsonb_agg(jsonb_build_object('datum', r.created_at, 'soort', r.kind, 'opmerking', r.note) order by r.created_at)
      from public.ride r where r.player_id = p_player), '[]'))
$$;
