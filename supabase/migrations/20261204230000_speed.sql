-- Speed for ~8000 users.
-- 1. Privacy page: the players this user may decide consents for, in one query
--    (before, the page read every visible player through the row rules, which
--    timed out with 25,000 TabT players).
-- 2. An index on every foreign-key column that has none yet.
-- 3. Row rules read auth.uid() once per query instead of once per row.

create or replace function public.my_consent_players()
returns table (id uuid, first_name text, last_name text, club_name text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.first_name, p.last_name, c.name
  from public.player p
  join public.club c on c.id = p.club_id
  where auth.uid() is not null
    and p.id in (
      select g.player_id from public.guardian g where g.user_id = auth.uid()
      union
      select pc.player_id from public.parent_child pc where pc.parent_id = auth.uid()
      union
      select q.id from public.player q
      where q.user_id = auth.uid()
        and q.birth_date is not null and q.birth_date <= current_date - interval '16 years'
    )
  order by p.first_name, p.last_name
$$;
revoke all on function public.my_consent_players() from public, anon;
grant execute on function public.my_consent_players() to authenticated;

create index if not exists parent_child_parent_id_idx on public.parent_child (parent_id);

-- Index every single-column foreign key that is not the first column of an index.
do $$
declare
  r record;
begin
  for r in
    select c.conrelid::regclass as tbl, a.attname as col, cl.relname as tname
    from pg_constraint c
    join pg_class cl on cl.oid = c.conrelid
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f'
      and c.connamespace = 'public'::regnamespace
      and cardinality(c.conkey) = 1
      and not exists (
        select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1]
      )
  loop
    execute format('create index if not exists %I on %s (%I)',
                   left(r.tname || '_' || r.col || '_fk_idx', 63), r.tbl, r.col);
  end loop;
end $$;

-- auth.uid() inside a row rule is evaluated for every row; wrapped in a sub-select
-- Postgres evaluates it once per query. Same meaning, only faster.
do $$
declare
  r record;
  v_using text;
  v_check text;
  v_sql text;
begin
  for r in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (coalesce(qual, '') || coalesce(with_check, '')) ~ 'auth\.uid\(\)'
  loop
    v_using := regexp_replace(r.qual, '(?<!SELECT )auth\.uid\(\)', '(SELECT auth.uid())', 'g');
    v_check := regexp_replace(r.with_check, '(?<!SELECT )auth\.uid\(\)', '(SELECT auth.uid())', 'g');
    v_sql := format('alter policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
    if v_using is not null then
      v_sql := v_sql || ' using (' || v_using || ')';
    end if;
    if v_check is not null then
      v_sql := v_sql || ' with check (' || v_check || ')';
    end if;
    execute v_sql;
  end loop;
end $$;

analyze;
