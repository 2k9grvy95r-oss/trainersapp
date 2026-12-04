-- All screen texts of the app live in the database: one row per text reference (desc_id,
-- for example "nav.home") and language code (nl, fr, en). A new language is a new row in
-- public.language plus its texts; no change to the tables is needed.
--
-- The texts in messages/*.json are the standard texts written with the code:
-- scripts/translations/sync_translations.py copies them in here (default_text). The app shows
-- "text"; an admin can change it under Admin > Vertalingen. A sync never overwrites a text
-- that an admin changed.
create table public.language (
  code text primary key check (code ~ '^[a-z]{2}$'),
  name text not null,
  sort int not null default 0
);
insert into public.language (code, name, sort) values
  ('nl', 'Nederlands', 1), ('fr', 'Français', 2), ('en', 'English', 3);

-- An earlier, unused table with the same name (key, locale, text) is replaced; any rows in
-- it are carried over.
alter table public.translation rename to translation_old;

create table public.translation (
  desc_id text not null,
  lang text not null references public.language (code) on update cascade,
  text text,
  default_text text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  primary key (desc_id, lang)
);
insert into public.translation (desc_id, lang, text)
select key, locale::text, text from public.translation_old;
drop table public.translation_old;

create index translation_lang_idx on public.translation (lang);

alter table public.language enable row level security;
alter table public.translation enable row level security;

-- Everyone may read the texts (the login page is shown before anyone is logged in).
create policy language_read on public.language for select to anon, authenticated using (true);
create policy translation_read on public.translation for select to anon, authenticated using (true);
create policy translation_admin_insert on public.translation for insert to authenticated
  with check (public.is_admin());
create policy translation_admin_update on public.translation for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

revoke all on public.language, public.translation from anon, authenticated;
grant select on public.language, public.translation to anon, authenticated;
grant insert (desc_id, lang, text), update (text) on public.translation to authenticated;

create or replace function public.translation_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

create trigger translation_touch before insert or update of text on public.translation
  for each row execute function public.translation_touch();

-- All texts of one language as one flat JSON object {"nav.home": "Home", ...}. Empty texts
-- are left out, so the app falls back to the standard text.
create or replace function public.translations(p_lang text) returns jsonb
language sql stable security invoker set search_path = public as $$
  select coalesce(jsonb_object_agg(desc_id, text), '{}'::jsonb)
  from public.translation
  where lang = p_lang and text is not null and text <> ''
$$;
grant execute on function public.translations(text) to anon, authenticated;

-- Copy the standard texts from the code into the table. Run by the sync script as the
-- database owner, never by app users. p_texts = {"desc_id": {"nl": "...", "fr": "...", "en": "..."}}.
-- A text that still equals the previous standard text follows the new standard text; a text
-- an admin changed stays as it is. References that no longer exist in the code are removed.
create or replace function public.sync_translations(p_texts jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  added int; changed int; removed int;
begin
  create temp table _incoming on commit drop as
  select k.key as desc_id, l.key as lang, l.value as text
  from jsonb_each(p_texts) k, jsonb_each_text(k.value) l
  where exists (select 1 from public.language where code = l.key);

  with up as (
    update public.translation t set
      text = case when t.text is not distinct from t.default_text then i.text else t.text end,
      default_text = i.text
    from _incoming i
    where t.desc_id = i.desc_id and t.lang = i.lang and t.default_text is distinct from i.text
    returning 1
  ) select count(*) into changed from up;

  with ins as (
    insert into public.translation (desc_id, lang, text, default_text)
    select i.desc_id, i.lang, i.text, i.text from _incoming i
    on conflict (desc_id, lang) do nothing
    returning 1
  ) select count(*) into added from ins;

  with del as (
    delete from public.translation t where not exists (select 1 from _incoming i where i.desc_id = t.desc_id)
    returning 1
  ) select count(*) into removed from del;

  return jsonb_build_object('added', added, 'changed', changed, 'removed', removed);
end $$;
revoke all on function public.sync_translations(jsonb) from public, anon, authenticated;

-- Admin screen: one page of references with all their languages.
-- p_filter: 'all', 'missing' (a language has no text) or 'edited' (changed by an admin).
create or replace function public.admin_translations(p_query text, p_filter text, p_offset int, p_limit int)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  result jsonb;
begin
  if not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  with ids as (
    select d.desc_id
    from (select distinct desc_id from public.translation) d
    where (coalesce(p_query, '') = '' or d.desc_id ilike '%' || p_query || '%' or exists (
            select 1 from public.translation t where t.desc_id = d.desc_id and t.text ilike '%' || p_query || '%'))
      and (coalesce(p_filter, 'all') <> 'missing' or exists (
            select 1 from public.language l where not exists (
              select 1 from public.translation t where t.desc_id = d.desc_id and t.lang = l.code and coalesce(t.text, '') <> '')))
      and (coalesce(p_filter, 'all') <> 'edited' or exists (
            select 1 from public.translation t where t.desc_id = d.desc_id and t.text is distinct from t.default_text))
  ), page as (
    select desc_id from ids order by desc_id offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 200)
  )
  select jsonb_build_object(
    'total', (select count(*) from ids),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'desc_id', p.desc_id,
        'texts', (select coalesce(jsonb_object_agg(t.lang, jsonb_build_object('text', t.text, 'default', t.default_text)), '{}'::jsonb)
                  from public.translation t where t.desc_id = p.desc_id)
      ) order by p.desc_id) from page p), '[]'::jsonb)
  ) into result;
  return result;
end $$;
grant execute on function public.admin_translations(text, text, int, int) to authenticated;

-- Save texts changed by an admin (screen or Excel upload): [{"desc_id", "lang", "text"}].
-- Only existing references; an empty text means "use the standard text again".
create or replace function public.admin_save_translations(p_rows jsonb) returns int
language plpgsql security invoker set search_path = public as $$
declare
  n int;
begin
  if not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  with incoming as (
    select r ->> 'desc_id' as desc_id, r ->> 'lang' as lang, nullif(r ->> 'text', '') as text
    from jsonb_array_elements(p_rows) r
  ), resolved as (
    select i.desc_id, i.lang, coalesce(i.text, t.default_text) as text
    from incoming i
    left join public.translation t on t.desc_id = i.desc_id and t.lang = i.lang
    where exists (select 1 from public.translation x where x.desc_id = i.desc_id)
      and exists (select 1 from public.language l where l.code = i.lang)
  ), saved as (
    insert into public.translation as t (desc_id, lang, text)
    select desc_id, lang, text from resolved
    on conflict (desc_id, lang) do update set text = excluded.text
      where t.text is distinct from excluded.text
    returning 1
  ) select count(*) into n from saved;
  return n;
end $$;
grant execute on function public.admin_save_translations(jsonb) to authenticated;
