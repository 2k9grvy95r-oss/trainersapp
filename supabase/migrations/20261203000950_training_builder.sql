-- Training builder: a trainer sets the duration, blocks, order and minutes per
-- block, plus level, age category, tables, players, theme and equipment.
-- Trainings can be copied or planned as a weekly series; own templates can be saved.

create type public.age_category as enum ('youth', 'adults', 'veterans');
create type public.block_goal as enum ('warmup', 'technique', 'footwork', 'tactics', 'match', 'cooldown');
create type public.equipment as enum ('robot', 'multiball');

alter table public.training
  add column duration_min smallint check (duration_min between 15 and 300),
  add column lesson_goal text,        -- "lesdoel"
  add column sub_goal text,           -- "bijdoel"
  add column level smallint check (level between 1 and 5),
  add column age_category public.age_category,
  add column table_count smallint check (table_count between 1 and 30),
  add column player_count smallint check (player_count between 1 and 100),
  add column theme_id uuid references public.theme (id) on delete set null,
  add column equipment public.equipment[] not null default '{}',
  add column series_id uuid;          -- trainings planned together as a series

alter table public.training_block
  add column goal public.block_goal,
  add column notes text;              -- free text, e.g. the warm-up or cool-down content

-- Block positions are rewritten in one statement when blocks move.
alter table public.training_block drop constraint training_block_training_id_position_key;
alter table public.training_block add constraint training_block_position_unique
  unique (training_id, position) deferrable initially deferred;

alter table public.template
  add column level smallint check (level between 1 and 5),
  add column age_category public.age_category;
alter table public.template_block add column goal public.block_goal;

update public.template_block b set goal = g.goal::public.block_goal
from public.template t, (values (1, 'warmup'), (2, 'technique'), (3, 'technique'), (4, 'footwork'),
                                (5, 'tactics'), (6, 'match'), (7, 'cooldown')) as g(position, goal)
where t.id = b.template_id and t.code = 'default_60' and b.position = g.position;

-- Equipment an exercise needs (empty = a partner at the table is enough).
alter table public.exercise add column equipment public.equipment[] not null default '{}';

-- ---------------------------------------------------------------------------
-- Functions (run as the caller, so the row level security rules apply)
-- ---------------------------------------------------------------------------

-- Groups the current user may plan trainings for, this season.
create function public.my_plannable_groups()
returns table (id uuid, name text, owner_name text, player_count bigint)
language sql stable security invoker set search_path = public as $$
  select g.id, g.name, coalesce(c.name, pr.name, w.name),
         (select count(*) from public.group_member gm where gm.group_id = g.id and public.in_range(gm.valid_from, gm.valid_to))
  from public.training_group g
  join public.season s on s.id = g.season_id and s.is_current
  left join public.club c on c.id = g.club_id
  left join public.province pr on pr.id = g.province_id
  left join public.wing w on w.id = g.wing_id
  where public.can_plan_group(g.id)
  order by coalesce(c.name, pr.name, w.name), g.name
$$;

-- Put the blocks in the given order and recompute start and end minutes
-- from each block's length. Blocks not in the list keep their relative order at the end.
create function public.layout_training_blocks(p_training uuid, p_order uuid[] default null)
returns void
language plpgsql security invoker set search_path = public as $$
declare
  r record;
  v_pos smallint := 0;
  v_min smallint := 0;
  v_len smallint;
begin
  for r in
    select b.id, b.end_min - b.start_min as len
    from public.training_block b
    where b.training_id = p_training
    order by coalesce(array_position(p_order, b.id), 1000 + b.position), b.position
  loop
    v_pos := v_pos + 1;
    v_len := greatest(r.len, 1);
    update public.training_block
      set position = v_pos, start_min = v_min, end_min = v_min + v_len
      where id = r.id;
    v_min := v_min + v_len;
  end loop;
  update public.training set duration_min = nullif(v_min, 0) where id = p_training;
end;
$$;

-- Copy a training (blocks and exercises) to one or more dates. Returns the new ids.
-- Several dates form a series.
create function public.copy_training(p_training uuid, p_dates date[])
returns setof uuid
language plpgsql security invoker set search_path = public as $$
declare
  v_src public.training;
  v_new uuid;
  v_series uuid := case when cardinality(p_dates) > 1 then gen_random_uuid() end;
  v_date date;
  b record;
  v_block uuid;
begin
  select * into v_src from public.training where id = p_training;
  if not found then
    raise exception 'training not found' using errcode = '42501';
  end if;
  foreach v_date in array p_dates loop
    insert into public.training (group_id, trainer_id, date, start_time, end_time, venue, period, template_id,
                                 status, created_by, duration_min, lesson_goal, sub_goal, level, age_category,
                                 table_count, player_count, theme_id, equipment, series_id)
    values (v_src.group_id, coalesce(v_src.trainer_id, auth.uid()), v_date, v_src.start_time, v_src.end_time,
            v_src.venue, v_src.period, v_src.template_id, 'draft', auth.uid(), v_src.duration_min,
            v_src.lesson_goal, v_src.sub_goal, v_src.level, v_src.age_category, v_src.table_count,
            v_src.player_count, v_src.theme_id, v_src.equipment, v_series)
    returning id into v_new;
    for b in select * from public.training_block where training_id = p_training order by position loop
      insert into public.training_block (training_id, position, name, start_min, end_min, suggested_card_type, goal, notes)
      values (v_new, b.position, b.name, b.start_min, b.end_min, b.suggested_card_type, b.goal, b.notes)
      returning id into v_block;
      insert into public.training_exercise (block_id, exercise_id, free_text, execution_form, duration_min, remark, position)
      select v_block, exercise_id, free_text, execution_form, duration_min, remark, position
      from public.training_exercise where block_id = b.id;
    end loop;
    return next v_new;
  end loop;
end;
$$;

-- Save the blocks of a training as a personal template.
create function public.save_training_as_template(p_training uuid, p_name text)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  v_template uuid;
  v_src public.training;
begin
  select * into v_src from public.training where id = p_training;
  if not found then
    raise exception 'training not found' using errcode = '42501';
  end if;
  insert into public.template (owner_id, name, duration_min, level, age_category)
  values (auth.uid(), p_name, coalesce(v_src.duration_min,
          (select max(end_min) from public.training_block where training_id = p_training), 60),
          v_src.level, v_src.age_category)
  returning id into v_template;
  insert into public.template_block (template_id, position, name_nl, name_fr, name_en, description_nl,
                                     start_min, end_min, suggested_card_type, goal)
  select v_template, position, name, name, name, notes, start_min, end_min, suggested_card_type, goal
  from public.training_block where training_id = p_training;
  return v_template;
end;
$$;

revoke execute on function public.my_plannable_groups() from public, anon;
revoke execute on function public.layout_training_blocks(uuid, uuid[]) from public, anon;
revoke execute on function public.copy_training(uuid, date[]) from public, anon;
revoke execute on function public.save_training_as_template(uuid, text) from public, anon;
grant execute on function public.my_plannable_groups() to authenticated;
grant execute on function public.layout_training_blocks(uuid, uuid[]) to authenticated;
grant execute on function public.copy_training(uuid, date[]) to authenticated;
grant execute on function public.save_training_as_template(uuid, text) to authenticated;

-- A new training must be readable in the same statement that creates it (insert ... returning):
-- check the row's own columns first, the lookup function sees only existing rows.
drop policy training_select on public.training;
create policy training_select on public.training for select to authenticated using (
  trainer_id = auth.uid() or public.can_view_group(group_id) or public.can_view_training(id)
);
