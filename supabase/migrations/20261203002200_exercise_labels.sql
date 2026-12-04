-- Labels for the shared exercise bank: level (1-5), duration and themes are empty in the
-- Excel. The app proposes them with simple rules from the card itself (kind, form,
-- regularity, card range, strokes in the ball paths, variation a-d) and the booklet
-- (about 10 minutes per exercise). An admin accepts or rejects the proposals, per card
-- or in bulk. Accepting only fills what is still empty.

create table public.exercise_label_proposal (
  exercise_id uuid primary key references public.exercise (id) on delete cascade,
  level smallint check (level between 1 and 5),
  duration_min smallint check (duration_min > 0),
  theme_codes text[] not null default '{}',
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  decided_by uuid references public.profile (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.exercise_label_proposal enable row level security;
create policy label_proposal_admin on public.exercise_label_proposal for select to authenticated using (public.is_admin());

-- Alternative tactical cards (the player chooses between directions), from the booklet's table of contents.
create function public.is_alternative_card(p_number integer) returns boolean
language sql immutable as $$
  select p_number between 339 and 346 or p_number between 362 and 366 or p_number between 392 and 396
      or p_number between 418 and 425 or p_number between 435 and 515
      or p_number between 559 and 606
$$;

-- (Re)compute proposals for shared cards that still miss a label. Returns how many were made.
create function public.generate_label_proposals() returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  if auth.uid() is not null and not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  with cards as (
    select e.id, e.number, e.variant, e.card_type, e.attack_defense, e.form, e.regularity,
           lower(coalesce(e.ball_paths_text, '') || ' ' || coalesce(e.variation_text, '')) as txt
    from public.exercise e
    where e.owner_id is null and e.active
      and (e.level is null or e.duration_min is null
           or not exists (select 1 from public.exercise_theme t where t.exercise_id = e.id))
  ),
  proposed as (
    select c.id,
      least(5, greatest(1,
        case
          when c.card_type = 'warmup' then 1
          when c.card_type = 'control' then
            case when c.regularity = 'irregular' then 3 when c.form = 'combined' then 2 else 1 end
          when c.card_type = 'footwork' then
            case when c.regularity = 'irregular' then 4 when c.form = 'combined' then 3 else 2 end
          when c.number between 607 and 609 then 4
          when public.is_alternative_card(c.number) then 4
          else 3
        end + case when c.variant in ('c', 'd') then 1 else 0 end))::smallint as level,
      case when c.card_type = 'warmup' then 15 else 10 end::smallint as duration_min,
      array_remove(array[
        case when c.card_type = 'footwork' then 'footwork' end,
        case when c.card_type = 'control' and c.regularity = 'regular' then 'consistency' end,
        case when c.attack_defense = 'defense' then 'defense' end,
        case when c.card_type = 'tactical' then 'serve_return' end,
        case when c.card_type = 'tactical' and c.attack_defense = 'attack' then 'third_ball' end,
        case when c.txt like '%topspin%' then 'topspin' end,
        case when c.txt like '%block%' then 'block' end,
        case when c.txt ~ '(push|snijd|snijbal)' then 'push' end,
        case when c.txt like '%flip%' then 'flip' end,
        case when c.number between 607 and 609 then 'match_play' end
      ], null) as theme_codes
    from cards c
  )
  insert into public.exercise_label_proposal as lp (exercise_id, level, duration_min, theme_codes)
  select id, level, duration_min, theme_codes from proposed
  on conflict (exercise_id) do update
    set level = excluded.level, duration_min = excluded.duration_min, theme_codes = excluded.theme_codes,
        status = 'pending', decided_by = null, decided_at = null, created_at = now()
    where lp.status = 'pending';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Accept (fill only what is empty) or reject. p_exercise null = all pending of p_card_type (or all).
create function public.decide_label_proposals(p_accept boolean, p_exercise uuid default null,
                                              p_card_type public.card_type default null) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[];
begin
  if not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select array_agg(lp.exercise_id) into v_ids
  from public.exercise_label_proposal lp join public.exercise e on e.id = lp.exercise_id
  where lp.status = 'pending'
    and (p_exercise is null or lp.exercise_id = p_exercise)
    and (p_card_type is null or e.card_type = p_card_type);
  if v_ids is null then
    return 0;
  end if;
  if p_accept then
    update public.exercise e
      set level = coalesce(e.level, lp.level), duration_min = coalesce(e.duration_min, lp.duration_min)
      from public.exercise_label_proposal lp
      where lp.exercise_id = e.id and e.id = any (v_ids);
    insert into public.exercise_theme (exercise_id, theme_id)
    select lp.exercise_id, t.id
    from public.exercise_label_proposal lp
    join public.theme t on t.code = any (lp.theme_codes)
    where lp.exercise_id = any (v_ids)
      and not exists (select 1 from public.exercise_theme x where x.exercise_id = lp.exercise_id)
    on conflict do nothing;
  end if;
  update public.exercise_label_proposal
    set status = case when p_accept then 'accepted' else 'rejected' end, decided_by = auth.uid(), decided_at = now()
    where exercise_id = any (v_ids);
  return cardinality(v_ids);
end;
$$;

revoke execute on function public.generate_label_proposals() from public, anon;
revoke execute on function public.decide_label_proposals(boolean, uuid, public.card_type) from public, anon;
grant execute on function public.generate_label_proposals() to authenticated;
grant execute on function public.decide_label_proposals(boolean, uuid, public.card_type) to authenticated;

select public.generate_label_proposals();
