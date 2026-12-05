-- Recurring trainings that skip holidays (Nico, 2026-12-05).
--   * holiday: Belgian public holidays and school holidays per community (nl = Vlaamse,
--     fr = Franse, de = Duitstalige gemeenschap), fetched from openholidaysapi.org by the
--     workflow "Vakanties ophalen" or the admin button; an admin can add missing ones by hand.
--   * closed_day: days without training set by a trainer (for a group), a club manager or
--     head trainer (for the club) or a provincial manager (for the province).
-- Nothing is skipped automatically: the trainer ticks what to skip when planning a series.

create table public.holiday (
  id uuid primary key default gen_random_uuid(),
  source_id text unique,               -- openholidaysapi id (+ community); null when added by hand
  kind text not null check (kind in ('public', 'school')),
  community text not null default 'all' check (community in ('all', 'nl', 'fr', 'de')),
  starts_on date not null,
  ends_on date not null,
  name_nl text not null,
  name_fr text,
  name_en text,
  manual boolean not null default false,
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);
create index on public.holiday (starts_on, ends_on);

alter table public.holiday enable row level security;
create policy holiday_read on public.holiday for select to authenticated using (true);
create policy holiday_admin_insert on public.holiday for insert to authenticated with check (public.is_admin() and manual);
create policy holiday_admin_delete on public.holiday for delete to authenticated using (public.is_admin());
grant select, insert, delete on public.holiday to authenticated;

-- Replace the fetched holidays between p_from and p_to with the API answer
-- (arrays as openholidaysapi returns them). Rows added by hand stay.
create function public.import_holidays(p_public jsonb, p_school jsonb, p_from date, p_to date)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer := 0;
  v_ids text[] := '{}';
  e jsonb;
  g jsonb;
  v_kind text;
  v_comm text;
  v_sid text;
  v_name jsonb;
begin
  if auth.uid() is not null and not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  for v_kind, e in
    select 'public', x from jsonb_array_elements(coalesce(p_public, '[]')) x
    union all
    select 'school', x from jsonb_array_elements(coalesce(p_school, '[]')) x
  loop
    v_name := coalesce(e -> 'name', '[]');
    for g in
      select y from jsonb_array_elements(
        case when coalesce((e ->> 'nationwide')::boolean, false) or jsonb_array_length(coalesce(e -> 'groups', '[]')) = 0
             then '[{"code": "all"}]'::jsonb else e -> 'groups' end) y
    loop
      v_comm := case upper(g ->> 'code') when 'BE-NL' then 'nl' when 'BE-FR' then 'fr' when 'BE-DE' then 'de' else 'all' end;
      v_sid := (e ->> 'id') || ':' || v_comm;
      v_ids := v_ids || v_sid;
      insert into public.holiday (source_id, kind, community, starts_on, ends_on, name_nl, name_fr, name_en)
      values (
        v_sid, v_kind, v_comm, (e ->> 'startDate')::date, (e ->> 'endDate')::date,
        coalesce((select n ->> 'text' from jsonb_array_elements(v_name) n where upper(n ->> 'language') = 'NL' limit 1),
                 (select n ->> 'text' from jsonb_array_elements(v_name) n limit 1), '?'),
        (select n ->> 'text' from jsonb_array_elements(v_name) n where upper(n ->> 'language') = 'FR' limit 1),
        (select n ->> 'text' from jsonb_array_elements(v_name) n where upper(n ->> 'language') = 'EN' limit 1)
      )
      on conflict (source_id) do update
        set kind = excluded.kind, community = excluded.community, starts_on = excluded.starts_on,
            ends_on = excluded.ends_on, name_nl = excluded.name_nl, name_fr = excluded.name_fr, name_en = excluded.name_en;
      v_count := v_count + 1;
    end loop;
  end loop;
  -- Fetched holidays in the range that the source no longer lists.
  delete from public.holiday
  where not manual and starts_on between p_from and p_to and source_id <> all (v_ids);
  return v_count;
end;
$$;
revoke execute on function public.import_holidays(jsonb, jsonb, date, date) from public, anon;
grant execute on function public.import_holidays(jsonb, jsonb, date, date) to authenticated;

-- Which school holidays apply to a group: the community of its wing (VTTL -> nl, AFTT -> fr).
create function public.group_community(p_group uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(w.default_locale::text, 'nl')
  from public.training_group g
  left join public.club c on c.id = g.club_id
  left join public.province p on p.id = coalesce(g.province_id, c.province_id)
  left join public.wing w on w.id = coalesce(g.wing_id, p.wing_id)
  where g.id = p_group
$$;
revoke execute on function public.group_community(uuid) from public, anon;
grant execute on function public.group_community(uuid) to authenticated;

create table public.closed_day (
  id uuid primary key default gen_random_uuid(),
  group_id uuid references public.training_group (id) on delete cascade,
  club_id uuid references public.club (id) on delete cascade,
  province_id uuid references public.province (id) on delete cascade,
  starts_on date not null,
  ends_on date not null,
  reason text,
  created_by uuid references public.profile (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  check (num_nonnulls(group_id, club_id, province_id) = 1),
  check (ends_on >= starts_on)
);
create index on public.closed_day (group_id);
create index on public.closed_day (club_id);
create index on public.closed_day (province_id);
create index on public.closed_day (created_by);

create function public.can_edit_closed_days(p_group uuid, p_club uuid, p_province uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
    or (p_group is not null and public.can_plan_group(p_group))
    or (p_club is not null and public.has_club_role(p_club, array['club_manager', 'head_trainer']::public.app_role[]))
    or (p_province is not null and public.can_lead_province(p_province))
$$;
revoke execute on function public.can_edit_closed_days(uuid, uuid, uuid) from public, anon;
grant execute on function public.can_edit_closed_days(uuid, uuid, uuid) to authenticated;

alter table public.closed_day enable row level security;
create policy closed_day_read on public.closed_day for select to authenticated using (true);
create policy closed_day_insert on public.closed_day for insert to authenticated
  with check (public.can_edit_closed_days(group_id, club_id, province_id));
create policy closed_day_delete on public.closed_day for delete to authenticated
  using (public.can_edit_closed_days(group_id, club_id, province_id));
grant select, insert, delete on public.closed_day to authenticated;

-- Closed days that count for a group: its own, its club's, and its province's
-- (for a provincial group, or a club in that province).
create function public.group_closed_days(p_group uuid)
returns table (id uuid, starts_on date, ends_on date, reason text, scope text)
language sql stable security invoker set search_path = public as $$
  select d.id, d.starts_on, d.ends_on, d.reason,
         case when d.group_id is not null then 'group' when d.club_id is not null then 'club' else 'province' end
  from public.training_group g
  left join public.club c on c.id = g.club_id
  join public.closed_day d
    on d.group_id = g.id
    or (g.club_id is not null and d.club_id = g.club_id)
    or (d.province_id = coalesce(g.province_id, c.province_id))
  where g.id = p_group and d.ends_on >= current_date - 400
  order by d.starts_on
$$;
revoke execute on function public.group_closed_days(uuid) from public, anon;
grant execute on function public.group_closed_days(uuid) to authenticated;

-- The first training of a new series joins the copies' series.
create function public.link_series(p_training uuid, p_copies uuid[])
returns void
language plpgsql security invoker set search_path = public as $$
declare
  v_series uuid := coalesce((select series_id from public.training where id = p_copies[1]), gen_random_uuid());
begin
  update public.training set series_id = v_series
  where id = any (p_copies || p_training) and public.can_edit_training(id);
end;
$$;
revoke execute on function public.link_series(uuid, uuid[]) from public, anon;
grant execute on function public.link_series(uuid, uuid[]) to authenticated;
