-- Package 1 of the review of 2026-12-22 (Nico: "los op"): publish a draft training with one tap,
-- volunteer shifts past midnight, reminders for unpaid fees, surveys that can be changed, closed
-- and sent again, and e-mail addresses of staff only for other staff.

-- 1. Drafts on the agenda -----------------------------------------------------------------------
-- A whole series on the agenda sends one notification (the first training), not one per date.
create or replace function public.notify_training_planned() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'planned' and old.status is distinct from 'planned' and new.date >= current_date
     and coalesce(current_setting('app.quiet_plan', true), '') <> '1' then
    insert into public.notification (user_id, kind, payload)
    select distinct f.user_id, 'training_planned',
           jsonb_build_object('training_id', new.id, 'date', new.date,
                              'time', to_char(new.start_time, 'HH24:MI'),
                              'group', (select name from public.training_group where id = new.group_id))
    from public.group_member gm
    cross join lateral public.player_followers(gm.player_id) f
    where gm.group_id = new.group_id and public.in_range(gm.valid_from, gm.valid_to) and f.user_id is not null;
  end if;
  return new;
end;
$$;

-- Runs as the user: row level security decides which trainings may be changed.
create function public.plan_training(p_training uuid, p_series boolean default false) returns integer
language plpgsql set search_path = public as $$
declare
  t public.training;
  v_first integer;
  v_rest integer := 0;
begin
  select * into t from public.training where id = p_training;
  if not found or not public.can_edit_training(p_training) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.training set status = 'planned' where id = p_training and status = 'draft';
  get diagnostics v_first = row_count;
  if p_series and t.series_id is not null then
    perform set_config('app.quiet_plan', '1', true);
    update public.training set status = 'planned'
    where series_id = t.series_id and date > t.date and status = 'draft';
    get diagnostics v_rest = row_count;
    perform set_config('app.quiet_plan', '', true);
  end if;
  return v_first + v_rest;
end;
$$;
revoke execute on function public.plan_training(uuid, boolean) from public, anon;
grant execute on function public.plan_training(uuid, boolean) to authenticated;

-- 2. Volunteer shifts past midnight -------------------------------------------------------------
-- An end before the start is on the next day (e.g. 20:00-01:00).
alter table public.volunteer_slot drop constraint volunteer_slot_check;
alter table public.volunteer_slot add constraint volunteer_slot_check check (ends_at <> starts_at);

-- 3. Reminders for unpaid fees ------------------------------------------------------------------
alter table public.member_fee add column reminded_at timestamptz;

-- The person who keeps the money sends them, by hand; each open fee at most once in 7 days.
create function public.remind_fees(p_plan uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  pl public.fee_plan;
  v_ids uuid[];
begin
  select * into pl from public.fee_plan where id = p_plan;
  if not found or not public.can_manage_club_money(pl.club_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  with open_fees as (
    update public.member_fee f set reminded_at = now()
    where f.plan_id = p_plan and f.paid_at is null and f.amount_cents > f.paid_cents
      and (f.reminded_at is null or f.reminded_at < now() - interval '7 days')
      and exists (select 1 from public.player p where p.id = f.player_id and p.deleted_at is null
                  and (p.user_id is not null or exists (select 1 from public.parent_child pc where pc.player_id = p.id)))
    returning f.id)
  select coalesce(array_agg(id), '{}') into v_ids from open_fees;
  insert into public.notification (user_id, kind, payload)
  select distinct x.u, 'fee_reminder',
         jsonb_build_object('fee_id', f.id, 'player', p.first_name || ' ' || p.last_name,
                            'event', pl.name || ' ' || pl.season, 'reference', f.reference,
                            'amount', '€ ' || replace(to_char((f.amount_cents - f.paid_cents) / 100.0, 'FM9999990.00'), '.', ','),
                            'club', (select name from public.club where id = pl.club_id))
  from public.member_fee f
  join public.player p on p.id = f.player_id
  cross join lateral (select p.user_id u union select pc.parent_id from public.parent_child pc where pc.player_id = p.id) x
  where f.id = any (v_ids) and x.u is not null;
  return cardinality(v_ids);
end;
$$;
revoke execute on function public.remind_fees(uuid) from public, anon;
grant execute on function public.remind_fees(uuid) to authenticated;

-- 4. Surveys: change, close, open again, remind, delete -----------------------------------------
alter table public.survey add column closed_at timestamptz, add column reminded_at timestamptz;

-- After sending, the questions stay as they are: answers already belong to them.
create function public.edit_sent_survey(p_survey uuid, p_title text, p_intro text, p_open_until date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.survey_admin(p_survey) then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(trim(p_title), '') = '' then raise exception 'no title' using errcode = '22023'; end if;
  update public.survey set title = left(trim(p_title), 150), intro = nullif(left(trim(coalesce(p_intro, '')), 2000), ''), open_until = p_open_until
  where id = p_survey and sent_at is not null;
end;
$$;

create function public.manage_survey(p_survey uuid, p_action text) returns integer
language plpgsql security definer set search_path = public as $$
declare
  s public.survey;
  v_today date := (now() at time zone 'Europe/Brussels')::date;
  v_n integer := 0;
begin
  select * into s from public.survey where id = p_survey for update;
  if not found or not public.club_admin(s.club_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if s.sent_at is null then raise exception 'not sent' using errcode = '22023'; end if;
  if p_action = 'close' then
    update public.survey set closed_at = now() where id = p_survey;
  elsif p_action = 'reopen' then
    update public.survey set closed_at = null, open_until = case when open_until < v_today then null else open_until end where id = p_survey;
  elsif p_action = 'delete' then
    delete from public.survey where id = p_survey;
  elsif p_action = 'remind' then
    if s.closed_at is not null or s.open_until < v_today or s.reminded_at > now() - interval '1 day' then
      raise exception 'cannot remind now' using errcode = '22023';
    end if;
    update public.survey set reminded_at = now() where id = p_survey;
    insert into public.notification (user_id, kind, payload)
    select i.user_id, 'survey', jsonb_build_object('survey_id', s.id, 'event', s.title, 'club', (select name from public.club where id = s.club_id))
    from public.survey_invite i where i.survey_id = p_survey and not i.answered;
    get diagnostics v_n = row_count;
  else
    raise exception 'unknown action' using errcode = '22023';
  end if;
  return v_n;
end;
$$;
revoke execute on function public.edit_sent_survey(uuid, text, text, date), public.manage_survey(uuid, text) from public, anon;
grant execute on function public.edit_sent_survey(uuid, text, text, date), public.manage_survey(uuid, text) to authenticated;

create or replace function public.answer_survey(p_survey uuid, p_answers jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  s public.survey;
begin
  select * into s from public.survey where id = p_survey;
  if not found or not exists (select 1 from public.survey_invite where survey_id = p_survey and user_id = auth.uid() and not answered) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if s.closed_at is not null or s.open_until < (now() at time zone 'Europe/Brussels')::date then
    raise exception 'closed' using errcode = '22023';
  end if;
  if jsonb_typeof(p_answers) <> 'array' or length(p_answers::text) > 20000 then
    raise exception 'bad answers' using errcode = '22023';
  end if;
  insert into public.survey_answer (survey_id, user_id, answers)
  values (p_survey, case when s.anonymous then null else auth.uid() end, p_answers);
  update public.survey_invite set answered = true where survey_id = p_survey and user_id = auth.uid();
end;
$$;

-- 5. E-mail addresses of staff ------------------------------------------------------------------
-- The screens show display_name; the address itself comes from staff_emails(), for other staff
-- only. The next migration takes the column profile.email away from the app's users, once the
-- app that no longer reads it is live.
alter table public.profile add column display_name text
  generated always as (coalesce(nullif(btrim(full_name), ''), split_part(email, '@', 1))) stored;

create function public.staff_emails(p_users uuid[]) returns table (user_id uuid, email text)
language sql stable security definer set search_path = public as $$
  select p.id, p.email from public.profile p
  where p.id = any (p_users)
    and (p.id = auth.uid() or public.is_admin()
      or (exists (select 1 from public.role_assignment me where me.user_id = auth.uid() and public.in_range(me.valid_from, me.valid_to))
          and exists (select 1 from public.role_assignment they where they.user_id = p.id and public.in_range(they.valid_from, they.valid_to))
          and public.can_view_profile(p.id)))
$$;
revoke execute on function public.staff_emails(uuid[]) from public, anon;
grant execute on function public.staff_emails(uuid[]) to authenticated;

-- 6. The new notification also goes by e-mail unless someone switched it off --------------------
do $$
declare
  v_def text := pg_get_functiondef('public.default_email(text)'::regprocedure);
begin
  if v_def not like '%fee_reminder%' then
    execute replace(v_def, 'p_kind in (', 'p_kind in (''fee_reminder'', ');
  end if;
end;
$$;
