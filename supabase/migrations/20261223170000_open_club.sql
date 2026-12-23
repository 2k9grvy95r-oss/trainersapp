-- Open to everyone: book a trial training, a camp for people who are no member, club news with photos,
-- and the club ladder.

-- 1. A trial training -------------------------------------------------------------------------------
-- The group says how many newcomers may try each training. They book on the public sign-up page of the club
-- and stand on the application list; the trainer sees them at the training.
alter table public.training_group add column trial_spots smallint not null default 0 check (trial_spots between 0 and 20);
alter table public.member_application
  add column trial_training_id uuid references public.training (id) on delete set null,
  add column trial_came boolean,
  add column locale text not null default 'nl' check (locale in ('nl', 'fr', 'en'));
create index member_application_trial_idx on public.member_application (trial_training_id);

create function public.set_group_trial_spots(p_group uuid, p_spots integer) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_plan_group(p_group) then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.training_group set trial_spots = coalesce(p_spots, 0) where id = p_group and club_id is not null;
end;
$$;
revoke execute on function public.set_group_trial_spots(uuid, integer) from public, anon;
grant execute on function public.set_group_trial_spots(uuid, integer) to authenticated;

-- The trainings of the next four weeks with a place left. Public, with the token of the sign-up page.
create function public.signup_trainings(p_token text)
returns table (training_id uuid, group_name text, day date, start_time time, end_time time, venue text, free integer)
language sql stable security definer set search_path = public as $$
  select t.id, g.name, t.date, t.start_time, t.end_time, t.venue, (g.trial_spots - x.taken)::int
  from public.club_signup s
  join public.training_group g on g.club_id = s.club_id and g.trial_spots > 0
  join public.training t on t.group_id = g.id and t.status = 'planned'
    and (t.date + coalesce(t.start_time, time '00:00')) at time zone 'Europe/Brussels' > now()
    and t.date <= public.brussels_today() + 28
  cross join lateral (select count(*) taken from public.member_application a where a.trial_training_id = t.id and a.status <> 'rejected') x
  where s.token = p_token and s.open and x.taken < g.trial_spots
  order by t.date, t.start_time, g.name
$$;
revoke execute on function public.signup_trainings(text) from public;
grant execute on function public.signup_trainings(text) to anon, authenticated;

-- "12 januari om 19:00": a day for a mail, in the language of the reader.
create function public.mail_day(p_day date, p_time time, p_locale text) returns text
language sql immutable set search_path = public as $$
  select extract(day from p_day)::int || ' '
    || (case p_locale
          when 'fr' then array['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre']
          when 'en' then array['January','February','March','April','May','June','July','August','September','October','November','December']
          else array['januari','februari','maart','april','mei','juni','juli','augustus','september','oktober','november','december'] end)[extract(month from p_day)::int]
    || coalesce(case p_locale when 'fr' then ' à ' when 'en' then ' at ' else ' om ' end || to_char(p_time, 'HH24:MI'), '')
$$;
revoke execute on function public.mail_day(date, time, text) from public, anon, authenticated;

-- A mail to somebody without an account about a trial training. Nothing the visitor typed is in it: the form is
-- public, so it may never carry a text of a stranger to an address of a stranger.
create function public.mail_trial(p_application uuid, p_what text) returns void
language plpgsql security definer set search_path = public as $$
declare
  a record;
  v_when text;
begin
  select m.email, m.locale, m.club_id, c.name club, g.name grp, t.date, t.start_time, coalesce(t.venue, c.city) venue into a
  from public.member_application m
  join public.club c on c.id = m.club_id
  join public.training t on t.id = m.trial_training_id
  join public.training_group g on g.id = t.group_id
  where m.id = p_application;
  if not found then return; end if;
  v_when := public.mail_day(a.date, a.start_time, a.locale);
  insert into public.guest_mail (club_id, to_email, subject, body)
  values (a.club_id, a.email,
    case p_what
      when 'booked' then case a.locale when 'fr' then 'Votre entraînement d''essai chez ' when 'en' then 'Your trial training at ' else 'Je proeftraining bij ' end || a.club
      when 'moved' then case a.locale when 'fr' then 'Entraînement d''essai déplacé, ' when 'en' then 'Trial training moved, ' else 'Proeftraining verplaatst, ' end || a.club
      else case a.locale when 'fr' then 'Entraînement d''essai annulé, ' when 'en' then 'Trial training cancelled, ' else 'Proeftraining gaat niet door, ' end || a.club end,
    case a.locale
      when 'fr' then E'Bonjour,\n\n' || case p_what
        when 'booked' then 'Votre entraînement d''essai est réservé : ' || a.grp || ', ' || v_when || coalesce(', ' || a.venue, '') || E'.\nPrenez des chaussures de sport d''intérieur. Pas de raquette ? Demandez-en une sur place.'
        when 'moved' then 'Votre entraînement d''essai (' || a.grp || ') est déplacé au ' || v_when || coalesce(', ' || a.venue, '') || '.'
        else 'L''entraînement (' || a.grp || ') du ' || v_when || ' n''a pas lieu. Réservez un autre moment ou contactez le club.' end
        || E'\n\nEmpêché ? Prévenez le club.\n\nSportivement,\n' || a.club
      when 'en' then E'Hello,\n\n' || case p_what
        when 'booked' then 'Your trial training is booked: ' || a.grp || ', ' || v_when || coalesce(', ' || a.venue, '') || E'.\nBring indoor sports shoes. No bat? Ask for one when you arrive.'
        when 'moved' then 'Your trial training (' || a.grp || ') moves to ' || v_when || coalesce(', ' || a.venue, '') || '.'
        else 'The training (' || a.grp || ') on ' || v_when || ' is cancelled. Book another moment or contact the club.' end
        || E'\n\nCannot make it? Let the club know.\n\nKind regards,\n' || a.club
      else E'Dag,\n\n' || case p_what
        when 'booked' then 'Je proeftraining staat vast: ' || a.grp || ', ' || v_when || coalesce(', ' || a.venue, '') || E'.\nBreng sportschoenen voor binnen mee. Geen palet? Vraag er ter plaatse een.'
        when 'moved' then 'Je proeftraining (' || a.grp || ') is verplaatst naar ' || v_when || coalesce(', ' || a.venue, '') || '.'
        else 'De training (' || a.grp || ') van ' || v_when || ' gaat niet door. Boek een ander moment of neem contact op met de club.' end
        || E'\n\nKan je niet komen? Laat het de club weten.\n\nSportieve groeten,\n' || a.club end);
end;
$$;
revoke execute on function public.mail_trial(uuid, text) from public, anon, authenticated;

drop function public.submit_member_application(text, text, text, integer, text, text, text);
create function public.submit_member_application(p_token text, p_first text, p_last text, p_birth_year integer, p_email text, p_phone text, p_wish text,
                                                 p_training uuid default null, p_locale text default 'nl')
returns void
language plpgsql security definer set search_path = public as $$
declare
  s public.club_signup;
  g public.training_group;
  t public.training;
  v_id uuid;
  v_name text := trim(p_first) || ' ' || trim(p_last);
begin
  select * into s from public.club_signup where token = p_token and open;
  if not found then raise exception 'closed' using errcode = 'P0002'; end if;
  -- Simple flood guard: at most 20 applications per club per hour.
  if (select count(*) from public.member_application where club_id = s.club_id and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'too many' using errcode = '54000';
  end if;
  if p_training is not null then
    -- One booking at a time per group, so two people cannot take the last place together.
    select gr.* into g from public.training_group gr join public.training tr on tr.group_id = gr.id where tr.id = p_training for update of gr;
    if not exists (select 1 from public.signup_trainings(p_token) x where x.training_id = p_training) then
      raise exception 'full' using errcode = '22023';
    end if;
    select * into t from public.training where id = p_training;
  end if;
  insert into public.member_application (club_id, first_name, last_name, birth_year, email, phone, wish, trial_training_id, locale)
  values (s.club_id, trim(p_first), trim(p_last), p_birth_year, lower(trim(p_email)), nullif(trim(coalesce(p_phone, '')), ''),
          nullif(trim(coalesce(p_wish, '')), ''), p_training, case when p_locale in ('nl', 'fr', 'en') then p_locale else 'nl' end)
  returning id into v_id;
  insert into public.notification (user_id, kind, payload)
  select distinct u.user_id, 'member_application',
         jsonb_build_object('club_id', s.club_id, 'club', (select name from public.club where id = s.club_id), 'player', v_name)
  from (select ra.user_id from public.role_assignment ra
        where ra.club_id = s.club_id and ra.role = 'club_manager' and public.in_range(ra.valid_from, ra.valid_to)
        union
        select cf.user_id from public.club_function cf
        where cf.club_id = s.club_id and cf.function in ('chair', 'secretary') and public.in_range(cf.valid_from, cf.valid_to)) u;
  if p_training is not null then
    perform public.mail_trial(v_id, 'booked');
    insert into public.notification (user_id, kind, payload)
    select distinct x.u, 'trial_booked', jsonb_build_object('training_id', t.id, 'group', g.name, 'date', t.date, 'player', v_name)
    from (select t.trainer_id u union select t.co_trainer_id
          union select gt.user_id from public.group_trainer gt
          where t.trainer_id is null and gt.group_id = g.id and public.in_range(gt.valid_from, gt.valid_to)) x
    where x.u is not null;
  end if;
end;
$$;
revoke execute on function public.submit_member_application(text, text, text, integer, text, text, text, uuid, text) from public;
grant execute on function public.submit_member_application(text, text, text, integer, text, text, text, uuid, text) to anon, authenticated;

-- For the trainer, on the training itself. A month later the names are no longer shown here.
create function public.training_trials(p_training uuid)
returns table (id uuid, name text, birth_year smallint, phone text, wish text, came boolean)
language sql stable security definer set search_path = public as $$
  select a.id, a.first_name || ' ' || a.last_name, a.birth_year, a.phone, a.wish, a.trial_came
  from public.member_application a join public.training t on t.id = a.trial_training_id
  where t.id = p_training and a.status <> 'rejected' and t.date > public.brussels_today() - 31
    and (select public.can_edit_training(p_training))
  order by a.created_at
$$;
revoke execute on function public.training_trials(uuid) from public, anon;
grant execute on function public.training_trials(uuid) to authenticated;

create function public.set_trial_came(p_application uuid, p_came boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.member_application set trial_came = p_came where id = p_application and public.can_edit_training(trial_training_id);
  if not found then raise exception 'not allowed' using errcode = '42501'; end if;
end;
$$;
revoke execute on function public.set_trial_came(uuid, boolean) from public, anon;
grant execute on function public.set_trial_came(uuid, boolean) to authenticated;

-- Cancelled, moved or removed: whoever booked gets a mail, because they have no app to look in.
create function public.trial_training_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if old.date >= public.brussels_today() and old.status <> 'cancelled' then
    for v_id in select id from public.member_application where trial_training_id = old.id and status <> 'rejected' loop
      if tg_op = 'DELETE' or new.status = 'cancelled' then
        perform public.mail_trial(v_id, 'cancelled');
      elsif new.date is distinct from old.date or new.start_time is distinct from old.start_time then
        perform public.mail_trial(v_id, 'moved');
      end if;
    end loop;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke execute on function public.trial_training_changed() from public, anon, authenticated;
create trigger trial_training_changed after update of status, date, start_time on public.training
  for each row execute function public.trial_training_changed();
create trigger trial_training_deleted before delete on public.training
  for each row execute function public.trial_training_changed();

-- 2. Camps for people who are no member ---------------------------------------------------------------
alter table public.camp
  add column open_to_public boolean not null default false,
  add column public_token text not null unique default encode(gen_random_bytes(12), 'hex');

create table public.camp_guest (
  id uuid primary key default gen_random_uuid(),
  camp_id uuid not null references public.camp (id) on delete cascade,
  token text not null unique default encode(gen_random_bytes(16), 'hex'),       -- the guest's own page
  first_name text not null check (char_length(first_name) between 1 and 80),
  last_name text not null check (char_length(last_name) between 1 and 80),
  birth_year smallint check (birth_year between 1900 and 2100),
  email text not null check (char_length(email) between 3 and 200 and email like '%@%'),
  phone text check (char_length(phone) <= 40),
  club text check (char_length(club) <= 120),
  note text check (char_length(note) <= 500),
  locale text not null default 'nl' check (locale in ('nl', 'fr', 'en')),
  status text not null default 'registered' check (status in ('registered', 'waitlist', 'cancelled')),
  reference text not null unique default public.structured_message(nextval('public.payment_reference_seq')),
  paid_at date,
  paid_cents integer not null default 0 check (paid_cents >= 0),
  paid_hand_cents integer not null default 0 check (paid_hand_cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index camp_guest_camp_idx on public.camp_guest (camp_id, status);
create unique index camp_guest_once_idx on public.camp_guest (camp_id, lower(email), lower(first_name), lower(last_name)) where status <> 'cancelled';
alter table public.camp_guest enable row level security;
create policy camp_guest_read on public.camp_guest for select to authenticated using (public.camp_manager(camp_id));
create policy camp_guest_update on public.camp_guest for update to authenticated using (public.camp_manager(camp_id)) with check (public.camp_manager(camp_id));
create policy camp_guest_delete on public.camp_guest for delete to authenticated using (public.camp_manager(camp_id));
revoke all on public.camp_guest from anon, authenticated;
grant select, delete on public.camp_guest to authenticated;
grant update (status, paid_at, paid_hand_cents, updated_at) on public.camp_guest to authenticated;

alter table public.fin_entry add column camp_guest_id uuid references public.camp_guest (id) on delete set null;
create index fin_entry_camp_guest_idx on public.fin_entry (camp_guest_id);

-- How many places are taken (or how many wait), members and guests together.
create function public.camp_count(p_camp uuid, p_status text, p_but uuid default null) returns integer
language sql stable security definer set search_path = public as $$
  select (select count(*) from public.camp_participant where camp_id = p_camp and status = p_status and player_id is distinct from p_but)::int
       + (select count(*) from public.camp_guest where camp_id = p_camp and status = p_status and id is distinct from p_but)::int
$$;
revoke execute on function public.camp_count(uuid, text, uuid) from public, anon, authenticated;

create or replace function public.answer_camp(p_camp uuid, p_player uuid, p_yes boolean, p_note text) returns text
language plpgsql security definer set search_path = public as $$
declare
  c public.camp;
  v_status text;
  v_old text;
begin
  select * into c from public.camp where id = p_camp;
  if not found or not public.speaks_for_player(p_player) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.camp_participant where camp_id = p_camp and player_id = p_player)
     and not (c.org_kind = 'club' and c.open_to_club and exists (select 1 from public.player where id = p_player and club_id = c.org_id)) then
    raise exception 'not invited' using errcode = '42501';
  end if;
  if p_yes and c.deadline is not null and c.deadline < public.brussels_today() then
    raise exception 'closed' using errcode = '22023';
  end if;
  -- One registration at a time per camp, so two people cannot take the last place together.
  select * into c from public.camp where id = p_camp for update;
  select status into v_old from public.camp_participant where camp_id = p_camp and player_id = p_player;
  v_status := case when not p_yes then 'declined'
                   when v_old = 'registered' then 'registered'
                   when c.max_participants is not null and (public.camp_count(p_camp, 'waitlist', p_player) > 0
                        or public.camp_count(p_camp, 'registered', p_player) >= c.max_participants) then 'waitlist'
                   else 'registered' end;
  insert into public.camp_participant (camp_id, player_id, status, note)
  values (p_camp, p_player, v_status, nullif(trim(coalesce(p_note, '')), ''))
  on conflict (camp_id, player_id) do update
  set status = excluded.status, note = coalesce(excluded.note, camp_participant.note), updated_at = now();
  return v_status;
end;
$$;

-- A mail to a guest: nothing they typed is in it (see mail_trial).
create function public.mail_camp_guest(p_guest uuid, p_what text) returns void
language plpgsql security definer set search_path = public as $$
declare
  g public.camp_guest;
  c record;
  v_site text := (select value from public.app_setting where key = 'site_url');
  v_when text;
  v_pay text := '';
  v_open integer;
begin
  select * into g from public.camp_guest where id = p_guest;
  select ca.*, coalesce(cl.name, pr.name, wi.name) organiser, coalesce(ca.iban, fi.iban) pay_iban, coalesce(ca.account_name, fi.account_name, cl.name, pr.name, wi.name) pay_name into c
  from public.camp ca
  left join public.club cl on ca.org_kind = 'club' and cl.id = ca.org_id
  left join public.province pr on ca.org_kind = 'province' and pr.id = ca.org_id
  left join public.wing wi on ca.org_kind = 'wing' and wi.id = ca.org_id
  left join public.club_finance fi on ca.org_kind = 'club' and fi.club_id = ca.org_id
  where ca.id = g.camp_id;
  if not found then return; end if;
  v_when := public.mail_day(c.starts_on, null, g.locale) || case when c.ends_on > c.starts_on then ' – ' || public.mail_day(c.ends_on, null, g.locale) else '' end;
  v_open := c.price_cents - g.paid_cents;
  if p_what = 'registered' and v_open > 0 and c.pay_iban is not null then
    v_pay := E'\n\n' || case g.locale
      when 'fr' then 'À payer par virement : ' || replace(to_char(v_open / 100.0, 'FM999990.00'), '.', ',') || ' euros sur ' || c.pay_iban || ' au nom de ' || c.pay_name || ', communication ' || g.reference || '.'
      when 'en' then 'To pay by bank transfer: ' || to_char(v_open / 100.0, 'FM999990.00') || ' euro to ' || c.pay_iban || ' in the name of ' || c.pay_name || ', reference ' || g.reference || '.'
      else 'Te betalen met een overschrijving: ' || replace(to_char(v_open / 100.0, 'FM999990.00'), '.', ',') || ' euro op ' || c.pay_iban || ' op naam van ' || c.pay_name || ', mededeling ' || g.reference || '.' end;
  end if;
  insert into public.guest_mail (club_id, to_email, subject, body)
  values (case when c.org_kind = 'club' then c.org_id end, g.email, c.title || ' (' || c.organiser || ')',
    case g.locale
      when 'fr' then E'Bonjour,\n\n' || case p_what
        when 'registered' then 'L''inscription est confirmée : ' when 'waitlist' then 'Le stage est complet. Vous êtes sur la liste d''attente : ' else 'L''inscription est annulée : ' end
      when 'en' then E'Hello,\n\n' || case p_what
        when 'registered' then 'You are registered: ' when 'waitlist' then 'The camp is full. You are on the waiting list: ' else 'The registration is cancelled: ' end
      else E'Dag,\n\n' || case p_what
        when 'registered' then 'De inschrijving is in orde: ' when 'waitlist' then 'De stage is volzet. Je staat op de wachtlijst: ' else 'De inschrijving is geannuleerd: ' end end
    || c.title || ', ' || v_when || coalesce(', ' || c.location, '') || '.' || v_pay
    || case when p_what <> 'cancelled' and v_site is not null then E'\n\n' || case g.locale when 'fr' then 'Voir ou annuler l''inscription : ' when 'en' then 'See or cancel the registration: ' else 'De inschrijving bekijken of annuleren: ' end
         || v_site || '/camp/' || c.public_token || '?g=' || g.token else '' end
    || E'\n\n' || case g.locale when 'fr' then 'Sportivement,' when 'en' then 'Kind regards,' else 'Sportieve groeten,' end || E'\n' || c.organiser);
end;
$$;
revoke execute on function public.mail_camp_guest(uuid, text) from public, anon, authenticated;

-- The public page of a camp, and the guest's own registration on it.
create function public.camp_public(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('title', c.title, 'details', c.details, 'starts_on', c.starts_on, 'ends_on', c.ends_on, 'location', c.location,
    'price_cents', c.price_cents, 'deadline', c.deadline,
    'organiser', case c.org_kind when 'club' then (select name from public.club where id = c.org_id)
                                 when 'province' then (select name from public.province where id = c.org_id)
                                 else (select name from public.wing where id = c.org_id) end,
    'free', case when c.max_participants is null then null
                 when public.camp_count(c.id, 'waitlist') > 0 then 0
                 else greatest(c.max_participants - public.camp_count(c.id, 'registered'), 0) end,
    'closed', not c.open_to_public or coalesce(c.deadline, c.starts_on) < public.brussels_today())
  from public.camp c
  where c.public_token = p_token and c.ends_on >= public.brussels_today()
    and (c.open_to_public or exists (select 1 from public.camp_guest g where g.camp_id = c.id))
$$;
revoke execute on function public.camp_public(text) from public;
grant execute on function public.camp_public(text) to anon, authenticated;

create function public.register_camp_guest(p_token text, p_first text, p_last text, p_birth_year integer, p_email text, p_phone text, p_club text,
                                           p_note text, p_locale text default 'nl')
returns text
language plpgsql security definer set search_path = public as $$
declare
  c public.camp;
  g public.camp_guest;
begin
  select * into c from public.camp where public_token = p_token and open_to_public and coalesce(deadline, starts_on) >= public.brussels_today() for update;
  if not found then raise exception 'closed' using errcode = 'P0002'; end if;
  if (select count(*) from public.camp_guest where camp_id = c.id and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'too many' using errcode = '54000';
  end if;
  insert into public.camp_guest (camp_id, first_name, last_name, birth_year, email, phone, club, note, locale, status)
  values (c.id, trim(p_first), trim(p_last), p_birth_year, lower(trim(p_email)), nullif(trim(coalesce(p_phone, '')), ''), nullif(trim(coalesce(p_club, '')), ''),
          nullif(trim(coalesce(p_note, '')), ''), case when p_locale in ('nl', 'fr', 'en') then p_locale else 'nl' end,
          case when c.max_participants is not null and (public.camp_count(c.id, 'waitlist') > 0 or public.camp_count(c.id, 'registered') >= c.max_participants)
               then 'waitlist' else 'registered' end)
  returning * into g;
  perform public.mail_camp_guest(g.id, g.status);
  insert into public.notification (user_id, kind, payload)
  select o, 'camp_guest', jsonb_build_object('camp_id', c.id, 'event', c.title, 'player', g.first_name || ' ' || g.last_name)
  from public.camp_organisers(c.id) o;
  return g.token;
end;
$$;
revoke execute on function public.register_camp_guest(text, text, text, integer, text, text, text, text, text) from public;
grant execute on function public.register_camp_guest(text, text, text, integer, text, text, text, text, text) to anon, authenticated;

create function public.camp_guest_info(p_guest text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', g.first_name || ' ' || g.last_name, 'status', g.status, 'reference', g.reference, 'paid_at', g.paid_at,
    'open_cents', greatest(c.price_cents - g.paid_cents, 0), 'iban', coalesce(c.iban, fi.iban), 'account_name', coalesce(c.account_name, fi.account_name),
    'camp', c.public_token)
  from public.camp_guest g join public.camp c on c.id = g.camp_id
  left join public.club_finance fi on c.org_kind = 'club' and fi.club_id = c.org_id
  where g.token = p_guest
$$;
revoke execute on function public.camp_guest_info(text) from public;
grant execute on function public.camp_guest_info(text) to anon, authenticated;

create function public.cancel_camp_guest(p_guest text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.camp_guest g set status = 'cancelled', updated_at = now()
  from public.camp c where g.token = p_guest and c.id = g.camp_id and c.starts_on > public.brussels_today() and g.status <> 'cancelled';
  if not found then raise exception 'closed' using errcode = 'P0002'; end if;
end;
$$;
revoke execute on function public.cancel_camp_guest(text) from public;
grant execute on function public.cancel_camp_guest(text) to anon, authenticated;

-- A place comes free, or the organiser moves somebody: tell who has to know.
create or replace function public.camp_waitlist_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  c public.camp;
  v_waiting integer;
begin
  select * into c from public.camp where id = old.camp_id;
  -- Not found: the camp itself is being deleted.
  if not found or c.starts_on < public.brussels_today() then return null; end if;

  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if tg_table_name = 'camp_guest' then
      perform public.mail_camp_guest(new.id, new.status);
    elsif old.status = 'waitlist' and new.status = 'registered' then
      insert into public.notification (user_id, kind, payload)
      select x.u, 'camp_place', jsonb_build_object('camp_id', c.id, 'event', c.title, 'date', c.starts_on, 'player', p.first_name)
      from public.player p
      cross join lateral (select p.user_id u union select pc.parent_id from public.parent_child pc where pc.player_id = p.id) x
      where p.id = (to_jsonb(new) ->> 'player_id')::uuid and x.u is not null and x.u is distinct from auth.uid();
    end if;
  end if;

  if old.status = 'registered' and (tg_op = 'DELETE' or new.status <> 'registered') and c.max_participants is not null then
    v_waiting := public.camp_count(c.id, 'waitlist', coalesce(to_jsonb(old) ->> 'player_id', to_jsonb(old) ->> 'id')::uuid);
    if v_waiting > 0 and public.camp_count(c.id, 'registered') < c.max_participants then
      insert into public.notification (user_id, kind, payload)
      select o, 'camp_spot', jsonb_build_object('camp_id', c.id, 'event', c.title, 'date', c.starts_on, 'number', v_waiting)
      from public.camp_organisers(c.id) o where o is distinct from auth.uid();
    end if;
  end if;
  return null;
end;
$$;
create trigger camp_guest_waitlist after update of status or delete on public.camp_guest
  for each row execute function public.camp_waitlist_notify();

-- Paying works as for a member: the bank statement finds the structured message, or the organiser ticks it.
create or replace function public.camp_price_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.camp_participant set camp_id = camp_id where camp_id = new.id;
  update public.camp_guest set camp_id = camp_id where camp_id = new.id;
  return null;
end;
$$;
create trigger work_paid_sync before update on public.camp_guest for each row execute function public.work_paid_sync();

do $$
declare
  v_def text;
  procedure_name text;
  v_old text;
  v_new text;
begin
  for procedure_name, v_old, v_new in values
    ('work_paid_sync()',
     E'  elsif tg_table_name = ''apparel_order'' then\n',
     E'  elsif tg_table_name = ''camp_guest'' then\n'
     || E'    select price_cents into v_total from public.camp where id = new.camp_id;\n'
     || E'    select coalesce(sum(amount_cents), 0), max(entry_date) into v_booked, v_last from public.fin_entry where camp_guest_id = new.id;\n'
     || E'  elsif tg_table_name = ''apparel_order'' then\n'),
    ('fin_entry_work_changed()',
     E'    update public.camp_participant set camp_id = camp_id where camp_id = old.camp_id and player_id = old.camp_player_id;\n',
     E'    update public.camp_participant set camp_id = camp_id where camp_id = old.camp_id and player_id = old.camp_player_id;\n'
     || E'    update public.camp_guest set camp_id = camp_id where id = old.camp_guest_id;\n'),
    ('fin_entry_work_changed()',
     E'    update public.camp_participant set camp_id = camp_id where camp_id = new.camp_id and player_id = new.camp_player_id;\n',
     E'    update public.camp_participant set camp_id = camp_id where camp_id = new.camp_id and player_id = new.camp_player_id;\n'
     || E'    update public.camp_guest set camp_id = camp_id where id = new.camp_guest_id;\n'),
    ('fin_entry_check_work()',
     E'  return new;\n',
     E'  if new.camp_guest_id is not null and (new.kind <> ''income'' or not exists (\n'
     || E'       select 1 from public.camp_guest g join public.camp c on c.id = g.camp_id\n'
     || E'       where g.id = new.camp_guest_id and c.org_kind = new.org_type and c.org_id = new.org_id)) then\n'
     || E'    raise exception ''camp of another organiser'' using errcode = ''42501'';\n'
     || E'  end if;\n  return new;\n'),
    ('import_bank_lines(text, uuid, jsonb)',
     E'      v_matched := v_matched + 1;\n    end if;\n  end loop;',
     E'      v_matched := v_matched + 1;\n      continue;\n    end if;\n'
     || E'    select g.id, g.first_name || '' '' || g.last_name who, c.title into v_order\n'
     || E'    from public.camp_guest g join public.camp c on c.id = g.camp_id\n'
     || E'    where c.org_kind = p_type and c.org_id = p_org and g.paid_cents - g.paid_hand_cents < c.price_cents\n'
     || E'      and regexp_replace(g.reference, ''\\D'', '''', ''g'') = v_digits;\n'
     || E'    if found then\n'
     || E'      insert into public.fin_entry (org_type, org_id, entry_date, description, kind, amount_cents, account, camp_guest_id)\n'
     || E'      values (p_type, p_org, l.d, left(''Stage '' || v_order.who || '' ('' || v_order.title || '')'', 300), ''income'', l.a, ''bank'', v_order.id)\n'
     || E'      returning id into v_entry;\n'
     || E'      update public.bank_line set status = ''matched'', fin_entry_id = v_entry where id = v_id;\n'
     || E'      v_matched := v_matched + 1;\n    end if;\n  end loop;')
  loop
    v_def := pg_get_functiondef(('public.' || procedure_name)::regprocedure);
    if position(v_old in v_def) = 0 then raise exception 'not found in %: %', procedure_name, v_old; end if;
    execute replace(v_def, v_old, v_new);
  end loop;
end;
$$;

-- The details of a guest go away a year after the camp (GDPR). What was paid stays in the journal.
create function public.purge_camp_guests() returns integer
language sql security definer set search_path = public as $$
  with d as (delete from public.camp_guest g using public.camp c
             where c.id = g.camp_id and c.ends_on < public.brussels_today() - 365 returning 1)
  select count(*)::int from d
$$;
revoke execute on function public.purge_camp_guests() from public, anon, authenticated;

-- 3. Club news with photos -----------------------------------------------------------------------------
create table public.club_news (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 150),
  body text not null default '' check (char_length(body) <= 5000),
  public boolean not null default false,             -- also on the public club page
  created_by uuid default auth.uid() references public.profile (id) on delete set null,
  created_at timestamptz not null default now()
);
create index club_news_club_idx on public.club_news (club_id, created_at desc);
create index club_news_created_by_idx on public.club_news (created_by);

create table public.club_news_photo (
  id uuid primary key default gen_random_uuid(),
  news_id uuid not null references public.club_news (id) on delete cascade,
  path text not null unique check (path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'),   -- <club>/<name>.jpg in bucket club-photos
  caption text check (char_length(caption) <= 200),
  checked boolean not null default false,            -- the maker told which young members are on it
  created_at timestamptz not null default now()
);
create index club_news_photo_news_idx on public.club_news_photo (news_id);

-- The young members on a photo. A row without a player is somebody whose data was erased: that photo stays hidden.
create table public.club_news_person (
  id uuid primary key default gen_random_uuid(),
  photo_id uuid not null references public.club_news_photo (id) on delete cascade,
  player_id uuid references public.player (id) on delete set null,
  unique (photo_id, player_id)
);
create index club_news_person_player_idx on public.club_news_person (player_id);

-- Shown only while every young member on it has the consent of a parent. Taking the consent back hides the photo at once.
create function public.club_photo_ok(p_photo uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists (select 1 from public.club_news_photo where id = p_photo and checked)
    and not exists (
      select 1 from public.club_news_person n left join public.player p on p.id = n.player_id and p.deleted_at is null
      where n.photo_id = p_photo and (p.id is null or not public.has_consent(p.id, 'photos_and_media')));
end;
$$;
revoke execute on function public.club_photo_ok(uuid) from public, anon;
grant execute on function public.club_photo_ok(uuid) to authenticated;

alter table public.club_news enable row level security;
alter table public.club_news_photo enable row level security;
alter table public.club_news_person enable row level security;
create policy club_news_read on public.club_news for select to authenticated using (public.in_club(club_id) or public.club_admin(club_id));
create policy club_news_write on public.club_news for all to authenticated using (public.club_admin(club_id)) with check (public.club_admin(club_id));
create policy club_news_photo_read on public.club_news_photo for select to authenticated
  using (exists (select 1 from public.club_news n where n.id = news_id and (public.club_admin(n.club_id) or (public.in_club(n.club_id) and public.club_photo_ok(club_news_photo.id)))));
create policy club_news_photo_write on public.club_news_photo for all to authenticated
  using (exists (select 1 from public.club_news n where n.id = news_id and public.club_admin(n.club_id)))
  with check (exists (select 1 from public.club_news n where n.id = news_id and public.club_admin(n.club_id) and split_part(path, '/', 1) = n.club_id::text));
create policy club_news_person_read on public.club_news_person for select to authenticated
  using (exists (select 1 from public.club_news_photo f join public.club_news n on n.id = f.news_id where f.id = photo_id and public.club_admin(n.club_id)));
revoke all on public.club_news, public.club_news_photo, public.club_news_person from anon, authenticated;
grant select, insert, update, delete on public.club_news to authenticated;
grant select, insert, delete on public.club_news_photo to authenticated;
grant update (caption) on public.club_news_photo to authenticated;
grant select on public.club_news_person to authenticated;

-- The young members of the club, and whether their parents allow photos. Without a date of birth (the federation
-- does not give it) a member of a youth group counts as young.
create function public.club_photo_youth(p_club uuid) returns table (player_id uuid, name text, allowed boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.first_name || ' ' || p.last_name, public.has_consent(p.id, 'photos_and_media')
  from public.player p
  where p.club_id = p_club and p.active and p.deleted_at is null and (select public.club_admin(p_club))
    and (p.birth_date > public.brussels_today() - interval '18 years'
         or (p.birth_date is null and exists (select 1 from public.group_member m join public.training_group g on g.id = m.group_id and g.kind = 'youth'
                                              where m.player_id = p.id and public.in_range(m.valid_from, m.valid_to))))
  order by p.first_name, p.last_name
$$;
revoke execute on function public.club_photo_youth(uuid) from public, anon;
grant execute on function public.club_photo_youth(uuid) to authenticated;

-- "These young members are on it, and nobody else under 18": only then the photo is shown.
create function public.check_club_photo(p_photo uuid, p_players uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_club uuid := (select n.club_id from public.club_news_photo f join public.club_news n on n.id = f.news_id where f.id = p_photo);
begin
  if v_club is null or not public.club_admin(v_club) then raise exception 'not allowed' using errcode = '42501'; end if;
  if exists (select 1 from unnest(p_players) x where not exists (select 1 from public.player p where p.id = x and p.club_id = v_club and p.deleted_at is null)
                                                    or not public.has_consent(x, 'photos_and_media')) then
    raise exception 'no consent' using errcode = '22023';
  end if;
  delete from public.club_news_person where photo_id = p_photo and (player_id is null or player_id <> all (p_players));
  insert into public.club_news_person (photo_id, player_id) select p_photo, x from unnest(p_players) x on conflict do nothing;
  update public.club_news_photo set checked = true where id = p_photo;
end;
$$;
revoke execute on function public.check_club_photo(uuid, uuid[]) from public, anon;
grant execute on function public.check_club_photo(uuid, uuid[]) to authenticated;

-- The file itself: the same rule, also for the public club page (without an account).
create function public.club_photo_path(p_photo uuid) returns text
language plpgsql stable security definer set search_path = public as $$
begin
  return (select f.path from public.club_news_photo f join public.club_news n on n.id = f.news_id
          where f.id = p_photo and (public.club_admin(n.club_id) or (public.club_photo_ok(f.id)
            and (public.in_club(n.club_id) or (n.public and exists (select 1 from public.club_public cp where cp.club_id = n.club_id and cp.enabled))))));
end;
$$;
revoke execute on function public.club_photo_path(uuid) from public;
grant execute on function public.club_photo_path(uuid) to anon, authenticated;

create function public.club_photo_file(p_name text, p_write boolean) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if p_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$' then return false; end if;
  if auth.uid() is not null and public.club_admin(split_part(p_name, '/', 1)::uuid) then return true; end if;
  return not p_write and exists (select 1 from public.club_news_photo f where f.path = p_name and public.club_photo_path(f.id) is not null);
end;
$$;
revoke execute on function public.club_photo_file(text, boolean) from public;
grant execute on function public.club_photo_file(text, boolean) to anon, authenticated;

insert into storage.buckets (id, name, public) values ('club-photos', 'club-photos', false) on conflict (id) do nothing;
create policy club_photos_read on storage.objects for select using (bucket_id = 'club-photos' and public.club_photo_file(name, false));
create policy club_photos_insert on storage.objects for insert to authenticated with check (bucket_id = 'club-photos' and public.club_photo_file(name, true));
create policy club_photos_delete on storage.objects for delete to authenticated using (bucket_id = 'club-photos' and public.club_photo_file(name, true));

create function public.public_club_news(p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'title', n.title, 'body', n.body, 'day', (n.created_at at time zone 'Europe/Brussels')::date,
           'photos', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'caption', f.caption) order by f.created_at), '[]')
                      from public.club_news_photo f where f.news_id = n.id and public.club_photo_ok(f.id))) order by n.created_at desc), '[]')
  from (select * from public.club_news where club_id = p_club and public order by created_at desc limit 10) n
  where exists (select 1 from public.club_public cp where cp.club_id = p_club and cp.enabled)
$$;
revoke execute on function public.public_club_news(uuid) from public;
grant execute on function public.public_club_news(uuid) to anon, authenticated;

-- For the public club page: how to join, and the camps anyone may join.
create function public.public_club_links(p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'signup', (select s.token from public.club_signup s where s.club_id = p_club and s.open),
    'camps', (select coalesce(jsonb_agg(jsonb_build_object('title', c.title, 'starts_on', c.starts_on, 'ends_on', c.ends_on, 'token', c.public_token) order by c.starts_on), '[]')
              from public.camp c where c.org_kind = 'club' and c.org_id = p_club and c.open_to_public and coalesce(c.deadline, c.starts_on) >= public.brussels_today()))
  from public.club_public cp where cp.club_id = p_club and cp.enabled
$$;
revoke execute on function public.public_club_links(uuid) from public;
grant execute on function public.public_club_links(uuid) to anon, authenticated;

-- A message to every member that there is news (the maker chooses this; once per news item).
create function public.announce_club_news(p_news uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  n public.club_news;
  v_n integer;
begin
  select * into n from public.club_news where id = p_news;
  if not found or not public.club_admin(n.club_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if exists (select 1 from public.notification where kind = 'club_news' and payload ->> 'news_id' = p_news::text) then return 0; end if;
  insert into public.notification (user_id, kind, payload)
  select u, 'club_news', jsonb_build_object('club_id', n.club_id, 'club', (select name from public.club where id = n.club_id), 'news_id', n.id, 'event', n.title)
  from public.club_mailing_users(n.club_id, '{}', '{}', '{}', true) u where u is distinct from auth.uid();
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke execute on function public.announce_club_news(uuid) from public, anon;
grant execute on function public.announce_club_news(uuid) to authenticated;

-- 4. The club ladder -----------------------------------------------------------------------------------
create table public.ladder (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  reach smallint not null default 3 check (reach between 1 and 20),   -- how many places higher you may challenge
  days smallint not null default 14 check (days between 3 and 90),    -- how long a challenge stays open
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index ladder_club_idx on public.ladder (club_id);

-- `position` only gives the order; gaps are fine (somebody left).
create table public.ladder_player (
  ladder_id uuid not null references public.ladder (id) on delete cascade,
  player_id uuid not null references public.player (id) on delete cascade,
  position integer not null,
  joined_at timestamptz not null default now(),
  primary key (ladder_id, player_id)
);
create index ladder_player_player_idx on public.ladder_player (player_id);

create table public.ladder_match (
  id uuid primary key default gen_random_uuid(),
  ladder_id uuid not null references public.ladder (id) on delete cascade,
  challenger_id uuid not null references public.player (id) on delete cascade,
  opponent_id uuid not null references public.player (id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'played', 'cancelled')),
  created_at timestamptz not null default now(),
  play_by date not null,                                              -- after this day the challenge no longer counts
  played_on date,
  sets_challenger smallint check (sets_challenger between 0 and 4),
  sets_opponent smallint check (sets_opponent between 0 and 4),
  entered_by uuid references public.profile (id) on delete set null,
  check (challenger_id <> opponent_id),
  check (status <> 'played' or (played_on is not null and sets_challenger <> sets_opponent and greatest(sets_challenger, sets_opponent) >= 2))
);
create index ladder_match_ladder_idx on public.ladder_match (ladder_id, status);
create index ladder_match_challenger_idx on public.ladder_match (challenger_id);
create index ladder_match_opponent_idx on public.ladder_match (opponent_id);
create index ladder_match_entered_by_idx on public.ladder_match (entered_by);

alter table public.ladder enable row level security;
alter table public.ladder_player enable row level security;
alter table public.ladder_match enable row level security;
create policy ladder_read on public.ladder for select to authenticated using (public.in_club(club_id) or public.club_admin(club_id));
create policy ladder_write on public.ladder for all to authenticated using (public.club_admin(club_id)) with check (public.club_admin(club_id));
revoke all on public.ladder, public.ladder_player, public.ladder_match from anon, authenticated;
grant select, insert, update, delete on public.ladder to authenticated;
-- The players and matches are read and changed through the functions below only.

-- Everything about the ladders of a club for one of its members: the order, the open challenges, the last results.
create function public.club_ladders(p_club uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with voice as materialized (select unnest(public.my_voice_players()) id),
  ranked as materialized (
    select lp.ladder_id, p.id, p.first_name || ' ' || p.last_name as name, p.ranking, row_number() over (partition by lp.ladder_id order by lp.position, lp.joined_at) as place
    from public.ladder l join public.ladder_player lp on lp.ladder_id = l.id
    join public.player p on p.id = lp.player_id and p.active and p.deleted_at is null and p.club_id = l.club_id
    where l.club_id = p_club)
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'name', l.name, 'reach', l.reach, 'days', l.days, 'active', l.active,
      'players', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'ranking', r.ranking, 'place', r.place,
                    'mine', exists (select 1 from voice v where v.id = r.id),
                    'busy', exists (select 1 from public.ladder_match m where m.ladder_id = l.id and m.status = 'open' and m.play_by >= public.brussels_today()
                                      and r.id in (m.challenger_id, m.opponent_id))) order by r.place)
                  from ranked r where r.ladder_id = l.id), '[]'),
      'matches', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'challenger', x.c_name, 'opponent', x.o_name, 'status', x.status, 'play_by', x.play_by,
                    'played_on', x.played_on, 'sets_challenger', x.sets_challenger, 'sets_opponent', x.sets_opponent, 'mine', x.mine) order by x.status, x.played_on desc nulls first, x.created_at desc)
                  from (select m.*, c.first_name || ' ' || c.last_name c_name, o.first_name || ' ' || o.last_name o_name,
                               exists (select 1 from voice v where v.id in (m.challenger_id, m.opponent_id)) mine
                        from public.ladder_match m join public.player c on c.id = m.challenger_id and c.deleted_at is null
                        join public.player o on o.id = m.opponent_id and o.deleted_at is null
                        where m.ladder_id = l.id and (m.status = 'played' or (m.status = 'open' and m.play_by >= public.brussels_today()))
                        order by m.status, m.created_at desc limit 30) x), '[]')
    ) order by l.active desc, l.name), '[]')
  from public.ladder l
  where l.club_id = p_club and (select public.in_club(p_club) or public.club_admin(p_club))
$$;
revoke execute on function public.club_ladders(uuid) from public, anon;
grant execute on function public.club_ladders(uuid) to authenticated;

create function public.ladder_join(p_ladder uuid, p_player uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  l public.ladder;
begin
  select * into l from public.ladder where id = p_ladder and active for update;
  if not found or not (public.speaks_for_player(p_player) or public.club_admin(l.club_id))
     or not exists (select 1 from public.player where id = p_player and club_id = l.club_id and active and deleted_at is null) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.ladder_player (ladder_id, player_id, position)
  values (p_ladder, p_player, coalesce((select max(position) from public.ladder_player where ladder_id = p_ladder), 0) + 1)
  on conflict do nothing;
end;
$$;
revoke execute on function public.ladder_join(uuid, uuid) from public, anon;
grant execute on function public.ladder_join(uuid, uuid) to authenticated;

-- The club puts several players on the ladder at once, the strongest first, below who is already on it.
create function public.ladder_add(p_ladder uuid, p_players uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare
  l public.ladder;
begin
  select * into l from public.ladder where id = p_ladder for update;
  if not found or not public.club_admin(l.club_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.ladder_player (ladder_id, player_id, position)
  select p_ladder, p.id, coalesce((select max(position) from public.ladder_player where ladder_id = p_ladder), 0)
         + row_number() over (order by public.ranking_strength(p.ranking), p.last_name, p.first_name)
  from public.player p where p.id = any (p_players) and p.club_id = l.club_id and p.active and p.deleted_at is null
  on conflict do nothing;
end;
$$;
revoke execute on function public.ladder_add(uuid, uuid[]) from public, anon;
grant execute on function public.ladder_add(uuid, uuid[]) to authenticated;

create function public.ladder_leave(p_ladder uuid, p_player uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.speaks_for_player(p_player) or exists (select 1 from public.ladder l where l.id = p_ladder and public.club_admin(l.club_id))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.ladder_match set status = 'cancelled' where ladder_id = p_ladder and status = 'open' and p_player in (challenger_id, opponent_id);
  delete from public.ladder_player where ladder_id = p_ladder and player_id = p_player;
end;
$$;
revoke execute on function public.ladder_leave(uuid, uuid) from public, anon;
grant execute on function public.ladder_leave(uuid, uuid) to authenticated;

-- The club puts the order right: one place up or down, or everybody by ranking (at the start).
create function public.ladder_move(p_ladder uuid, p_player uuid, p_up boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.ladder l where l.id = p_ladder and public.club_admin(l.club_id)) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform 1 from public.ladder where id = p_ladder for update;
  with o as (select player_id, row_number() over (order by position, joined_at) n from public.ladder_player where ladder_id = p_ladder),
  me as (select n from o where player_id = p_player)
  update public.ladder_player lp set position = case
      when o.player_id = p_player then o.n + case when p_up then -1 else 1 end
      when o.n = me.n + case when p_up then -1 else 1 end then me.n
      else o.n end
  from o, me where lp.ladder_id = p_ladder and lp.player_id = o.player_id;
end;
$$;
revoke execute on function public.ladder_move(uuid, uuid, boolean) from public, anon;
grant execute on function public.ladder_move(uuid, uuid, boolean) to authenticated;

create function public.ladder_by_ranking(p_ladder uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.ladder l where l.id = p_ladder and public.club_admin(l.club_id)) then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.ladder_player lp set position = x.n
  from (select q.player_id, row_number() over (order by public.ranking_strength(p.ranking), q.joined_at) n
        from public.ladder_player q join public.player p on p.id = q.player_id where q.ladder_id = p_ladder) x
  where lp.ladder_id = p_ladder and lp.player_id = x.player_id;
end;
$$;
revoke execute on function public.ladder_by_ranking(uuid) from public, anon;
grant execute on function public.ladder_by_ranking(uuid) to authenticated;

create function public.ladder_challenge(p_ladder uuid, p_challenger uuid, p_opponent uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  l public.ladder;
  v_me integer;
  v_other integer;
  v_by date;
begin
  select * into l from public.ladder where id = p_ladder and active for update;
  if not found or not public.speaks_for_player(p_challenger) then raise exception 'not allowed' using errcode = '42501'; end if;
  select max(n) filter (where player_id = p_challenger), max(n) filter (where player_id = p_opponent) into v_me, v_other
  from (select lp.player_id, row_number() over (order by lp.position, lp.joined_at) n
        from public.ladder_player lp join public.player p on p.id = lp.player_id and p.active and p.deleted_at is null and p.club_id = l.club_id
        where lp.ladder_id = p_ladder) o;
  if v_me is null or v_other is null or v_other >= v_me or v_me - v_other > l.reach then raise exception 'too far' using errcode = '22023'; end if;
  if exists (select 1 from public.ladder_match m where m.ladder_id = p_ladder and m.status = 'open' and m.play_by >= public.brussels_today()
               and (p_challenger in (m.challenger_id, m.opponent_id) or p_opponent in (m.challenger_id, m.opponent_id))) then
    raise exception 'busy' using errcode = '23505';
  end if;
  v_by := public.brussels_today() + l.days;
  insert into public.ladder_match (ladder_id, challenger_id, opponent_id, play_by) values (p_ladder, p_challenger, p_opponent, v_by);
  insert into public.notification (user_id, kind, payload)
  select f.user_id, 'ladder_challenge', jsonb_build_object('club_id', l.club_id, 'event', l.name, 'date', v_by,
         'opponent', (select first_name || ' ' || last_name from public.player where id = p_challenger), 'player', (select first_name from public.player where id = p_opponent))
  from public.player_followers(p_opponent) f;
end;
$$;
revoke execute on function public.ladder_challenge(uuid, uuid, uuid) from public, anon;
grant execute on function public.ladder_challenge(uuid, uuid, uuid) to authenticated;

-- Either player (or the club) gives the result. The challenger who wins takes the place; everybody in between moves down one.
create function public.ladder_result(p_match uuid, p_challenger integer, p_opponent integer) returns void
language plpgsql security definer set search_path = public as $$
declare
  m public.ladder_match;
  l public.ladder;
  v_from integer;
  v_to integer;
begin
  select * into m from public.ladder_match where id = p_match and status = 'open' for update;
  if not found then raise exception 'already played' using errcode = '23505'; end if;
  select * into l from public.ladder where id = m.ladder_id for update;
  if not (public.speaks_for_player(m.challenger_id) or public.speaks_for_player(m.opponent_id) or public.club_admin(l.club_id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.ladder_match set status = 'played', played_on = public.brussels_today(), sets_challenger = p_challenger, sets_opponent = p_opponent, entered_by = auth.uid()
  where id = p_match;
  if p_challenger > p_opponent then
    select position into v_from from public.ladder_player where ladder_id = l.id and player_id = m.challenger_id;
    select position into v_to from public.ladder_player where ladder_id = l.id and player_id = m.opponent_id;
    if v_to < v_from then
      update public.ladder_player set position = position + 1 where ladder_id = l.id and position >= v_to and position < v_from;
      update public.ladder_player set position = v_to where ladder_id = l.id and player_id = m.challenger_id;
    end if;
  end if;
  insert into public.notification (user_id, kind, payload)
  select distinct f.user_id, 'ladder_result', jsonb_build_object('club_id', l.club_id, 'event', l.name, 'score', p_challenger || '-' || p_opponent,
         'player', (select first_name || ' ' || last_name from public.player where id = m.challenger_id),
         'opponent', (select first_name || ' ' || last_name from public.player where id = m.opponent_id))
  from (select user_id from public.player_followers(m.challenger_id) union select user_id from public.player_followers(m.opponent_id)) f
  where f.user_id is distinct from auth.uid();
end;
$$;
revoke execute on function public.ladder_result(uuid, integer, integer) from public, anon;
grant execute on function public.ladder_result(uuid, integer, integer) to authenticated;

create function public.ladder_cancel(p_match uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.ladder_match m set status = 'cancelled'
  where m.id = p_match and m.status = 'open'
    and (public.speaks_for_player(m.challenger_id) or public.speaks_for_player(m.opponent_id)
         or exists (select 1 from public.ladder l where l.id = m.ladder_id and public.club_admin(l.club_id)));
  if not found then raise exception 'not allowed' using errcode = '42501'; end if;
end;
$$;
revoke execute on function public.ladder_cancel(uuid) from public, anon;
grant execute on function public.ladder_cancel(uuid) to authenticated;

-- 5. Export of one's own data, jobs and e-mail ----------------------------------------------------------
alter function public.personal_data_export(uuid) rename to personal_data_export_v5;
revoke execute on function public.personal_data_export_v5(uuid) from public, anon, authenticated;
create function public.personal_data_export(p_player uuid) returns jsonb
language sql security definer set search_path = public as $$
  select public.personal_data_export_v5(p_player) || jsonb_build_object(
    'clubladder', jsonb_build_object(
      'ladders', (select coalesce(jsonb_agg(jsonb_build_object('ladder', l.name, 'sinds', lp.joined_at)), '[]')
                  from public.ladder_player lp join public.ladder l on l.id = lp.ladder_id where lp.player_id = p_player),
      'wedstrijden', (select coalesce(jsonb_agg(jsonb_build_object('ladder', l.name, 'uitdager', m.challenger_id = p_player, 'status', m.status, 'datum', m.played_on,
                         'sets_uitdager', m.sets_challenger, 'sets_tegenstander', m.sets_opponent) order by m.created_at), '[]')
                      from public.ladder_match m join public.ladder l on l.id = m.ladder_id where p_player in (m.challenger_id, m.opponent_id))),
    'clubfotos', (select coalesce(jsonb_agg(jsonb_build_object('foto', f.id, 'bericht', n.title, 'datum', n.created_at) order by n.created_at), '[]')
                  from public.club_news_person x join public.club_news_photo f on f.id = x.photo_id join public.club_news n on n.id = f.news_id
                  where x.player_id = p_player));
$$;
revoke execute on function public.personal_data_export(uuid) from public, anon;
grant execute on function public.personal_data_export(uuid) to authenticated;

do $$
declare
  v_def text := pg_get_functiondef('public.default_email(text)'::regprocedure);
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('camp-guests-purge', '40 2 * * *', 'select public.purge_camp_guests()');
  end if;
  if v_def not like '%trial_booked%' then
    execute replace(v_def, 'p_kind in (', 'p_kind in (''trial_booked'', ''camp_guest'', ''ladder_challenge'', ');
  end if;
end;
$$;

notify pgrst, 'reload schema';
