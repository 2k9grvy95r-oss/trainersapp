-- Notifications for camps, clothing and criminal-record extracts (Nico, 2026-12-22):
--   camp_spot            the organiser: a place came free while people are on the waiting list
--   camp_place           player and parents: moved from the waiting list to registered
--   apparel_open         players and parents: a new clothing order can be filled in
--   certificate_expiring club staff who follow it up: an extract expires in 60 days, or has expired
--   certificate_renew    the trainer or coach concerned

-- --- Camps: waiting list ------------------------------------------------------------------------
-- Who hears about a camp: its maker while still in charge there, else everyone in charge.
create function public.camp_organisers(p_camp uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  with c as (select * from public.camp where id = p_camp),
  staff as (
    select ra.user_id from public.role_assignment ra, c
    where public.in_range(ra.valid_from, ra.valid_to)
      and ((c.org_kind = 'club' and ra.club_id = c.org_id and ra.role in ('club_manager', 'head_trainer'))
        or (c.org_kind = 'province' and ra.province_id = c.org_id and ra.role in ('provincial_manager', 'provincial_trainer'))
        or (c.org_kind = 'wing' and ra.wing_id = c.org_id and ra.role = 'technical_director'))
    union
    select cf.user_id from public.club_function cf, c
    where c.org_kind = 'club' and cf.club_id = c.org_id and cf.function in ('chair', 'secretary')
      and public.in_range(cf.valid_from, cf.valid_to)
  ),
  maker as (
    select c.created_by u from c
    where c.created_by in (select user_id from staff)
       or exists (select 1 from public.profile pr where pr.id = c.created_by and pr.is_admin)
       or exists (select 1 from public.role_assignment ra where ra.user_id = c.created_by
                  and ra.role in ('national_technical_director', 'technical_director') and public.in_range(ra.valid_from, ra.valid_to))
  )
  select u from maker
  union
  select user_id from staff where not exists (select 1 from maker)
$$;

create function public.camp_waitlist_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  c public.camp;
  v_waiting integer;
begin
  select * into c from public.camp where id = old.camp_id;
  -- Not found: the camp itself is being deleted.
  if not found or c.starts_on < (now() at time zone 'Europe/Brussels')::date then return null; end if;

  if tg_op = 'UPDATE' and old.status = 'waitlist' and new.status = 'registered' then
    insert into public.notification (user_id, kind, payload)
    select x.u, 'camp_place', jsonb_build_object('camp_id', c.id, 'event', c.title, 'date', c.starts_on, 'player', p.first_name)
    from public.player p
    cross join lateral (select p.user_id u union select pc.parent_id from public.parent_child pc where pc.player_id = p.id) x
    where p.id = new.player_id and x.u is not null and x.u is distinct from auth.uid();
  end if;

  if old.status = 'registered' and (tg_op = 'DELETE' or new.status <> 'registered') and c.max_participants is not null then
    select count(*) into v_waiting from public.camp_participant
    where camp_id = c.id and status = 'waitlist' and player_id <> old.player_id;
    if v_waiting > 0 and (select count(*) from public.camp_participant where camp_id = c.id and status = 'registered') < c.max_participants then
      insert into public.notification (user_id, kind, payload)
      select o, 'camp_spot', jsonb_build_object('camp_id', c.id, 'event', c.title, 'date', c.starts_on, 'number', v_waiting)
      from public.camp_organisers(c.id) o where o is distinct from auth.uid();
    end if;
  end if;
  return null;
end;
$$;
create trigger camp_participant_waitlist after update of status or delete on public.camp_participant
  for each row execute function public.camp_waitlist_notify();

-- --- Clothing: tell the members -----------------------------------------------------------------
-- A button, not automatic: the articles are added after the order round itself is made.
alter table public.apparel_project add column notified_at timestamptz;

create function public.announce_apparel(p_project uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  pr public.apparel_project;
  v_n integer;
begin
  select * into pr from public.apparel_project where id = p_project for update;
  if not found or not public.club_admin(pr.club_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if pr.notified_at is not null then raise exception 'already sent' using errcode = '23505'; end if;
  if not pr.open or (pr.open_until is not null and pr.open_until < (now() at time zone 'Europe/Brussels')::date)
     or not exists (select 1 from public.apparel_item where project_id = p_project) then
    raise exception 'closed' using errcode = '22023';
  end if;
  insert into public.notification (user_id, kind, payload)
  select distinct x.u, 'apparel_open',
         jsonb_build_object('club_id', pr.club_id, 'project_id', pr.id, 'event', pr.title, 'club', (select name from public.club where id = pr.club_id))
  from public.player p
  cross join lateral (select p.user_id u union select pc.parent_id from public.parent_child pc where pc.player_id = p.id) x
  where p.club_id = pr.club_id and p.active and p.deleted_at is null and x.u is not null;
  get diagnostics v_n = row_count;
  update public.apparel_project set notified_at = now() where id = p_project;
  return v_n;
end;
$$;

-- --- Criminal-record extracts: 60 days before three years, and when they have passed -------------
alter table public.trainer_certificate add column warned text check (warned in ('soon', 'expired'));

create function public.queue_certificate_reminders() returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_today date := (now() at time zone 'Europe/Brussels')::date;
  v_n integer := 0;
begin
  for r in
    select l.*, coalesce(nullif(trim(pr.full_name), ''), pr.email) who, cl.name club,
           case when l.expires < v_today then 'expired' else 'soon' end stage
    from (select distinct on (tc.club_id, tc.user_id) tc.id, tc.club_id, tc.user_id, tc.warned,
                 (tc.issued_on + interval '3 years')::date expires
          from public.trainer_certificate tc order by tc.club_id, tc.user_id, tc.issued_on desc, tc.checked_at desc) l
    join public.profile pr on pr.id = l.user_id
    join public.club cl on cl.id = l.club_id
    where l.expires <= v_today + 60
      -- Only who still works with players there (same people as club_staff).
      and (exists (select 1 from public.role_assignment ra where ra.club_id = l.club_id and ra.user_id = l.user_id
                   and ra.role in ('head_trainer', 'trainer', 'coach', 'sparring') and public.in_range(ra.valid_from, ra.valid_to))
        or exists (select 1 from public.group_trainer gt join public.training_group g on g.id = gt.group_id
                   join public.season se on se.id = g.season_id and se.is_current
                   where g.club_id = l.club_id and gt.user_id = l.user_id and public.in_range(gt.valid_from, gt.valid_to)))
  loop
    continue when r.warned = r.stage or r.warned = 'expired';
    insert into public.notification (user_id, kind, payload)
    select u.user_id, 'certificate_expiring',
           jsonb_build_object('club_id', r.club_id, 'club', r.club, 'player', r.who, 'date', r.expires, 'status', r.stage)
    from (select ra.user_id from public.role_assignment ra
          where ra.club_id = r.club_id and ra.role = 'club_manager' and public.in_range(ra.valid_from, ra.valid_to)
          union
          select cf.user_id from public.club_function cf
          where cf.club_id = r.club_id and cf.function in ('chair', 'secretary', 'integrity_officer')
            and public.in_range(cf.valid_from, cf.valid_to)) u
    where u.user_id <> r.user_id;
    insert into public.notification (user_id, kind, payload)
    values (r.user_id, 'certificate_renew',
            jsonb_build_object('club_id', r.club_id, 'club', r.club, 'date', r.expires, 'status', r.stage));
    update public.trainer_certificate set warned = r.stage where id = r.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

revoke execute on function public.camp_organisers(uuid), public.camp_waitlist_notify(), public.queue_certificate_reminders()
  from public, anon, authenticated;
revoke execute on function public.announce_apparel(uuid) from public, anon;
grant execute on function public.announce_apparel(uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      create extension if not exists pg_cron;
      perform cron.schedule('certificate-reminders', '0 8 * * *', 'select public.queue_certificate_reminders()');
    exception when others then
      raise notice 'pg_cron not available (%): no certificate reminders', sqlerrm;
    end;
  end if;
end $$;

-- Also by e-mail unless switched off. Added to the current list, so kinds from other migrations stay.
do $$
declare
  d text := pg_get_functiondef('public.default_email(text)'::regprocedure);
  n text := replace(d, 'p_kind in (', 'p_kind in (''camp_spot'', ''camp_place'', ''apparel_open'', ''certificate_expiring'', ''certificate_renew'', ');
begin
  if n = d then raise exception 'default_email: text not found'; end if;
  execute n;
end $$;

notify pgrst, 'reload schema';
