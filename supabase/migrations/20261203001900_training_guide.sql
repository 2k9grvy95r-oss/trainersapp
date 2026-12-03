-- Training guide, based on the booklet that comes with the exercise cards:
-- * the training period (preparation 1 and 2, competition, transition) drives the
--   advised mix of control, footwork and tactical exercises;
-- * every exercise gets an execution form with a count: "○ 6" (make the point after
--   6 contacts), "< 6" (free play after 6 contacts) or "△" (pyramid);
-- * two 90-minute templates that follow the booklet's structure.

alter table public.training_exercise
  add column execution_count smallint check (execution_count between 1 and 50);

alter table public.template add column period public.training_period;

create or replace function public.copy_training(p_training uuid, p_dates date[])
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
      insert into public.training_exercise (block_id, exercise_id, free_text, execution_form, execution_count, duration_min, remark, position)
      select v_block, exercise_id, free_text, execution_form, execution_count, duration_min, remark, position
      from public.training_exercise where block_id = b.id;
    end loop;
    return next v_new;
  end loop;
end;
$$;

insert into public.template (code, name, duration_min, period) values
  ('guide_90_preparation', '90 minuten – voorbereidingsperiode', 90, 'preparation_1'),
  ('guide_90_competition', '90 minuten – wedstrijdperiode', 90, 'competition')
on conflict (code) do nothing;

insert into public.template_block
  (template_id, position, name_nl, name_fr, name_en, description_nl, start_min, end_min, suggested_card_type, card_from, card_to, goal)
select t.id, b.position, b.name_nl, b.name_fr, b.name_en, b.description_nl, b.start_min, b.end_min,
       b.card_type::public.card_type, b.card_from, b.card_to, b.goal::public.block_goal
from public.template t
join (values
  ('guide_90_preparation', 1, 'Algemene opwarming', 'Échauffement général', 'General warm-up',
      'Opwarmingsprogramma AP 1: eerst lopen, dan gymnastiek (gewrichten soepel, spieren rekken), rustig uitlopen.',
      0, 10, 'warmup', null::int, null::int, 'warmup'),
  ('guide_90_preparation', 2, 'Inspelen aan tafel', 'Mise en jeu à la table', 'Warm-up at the table',
      'Eenvoudige controle-oefeningen op rustig tempo.', 10, 18, 'control', 1, 131, 'technique'),
  ('guide_90_preparation', 3, 'Controle-oefeningen', 'Exercices de contrôle', 'Control exercises',
      'Twee oefeningen van ongeveer 10 minuten. Elke reeks start met een opslag. Kies ○, < of △.',
      18, 40, 'control', 1, 131, 'technique'),
  ('guide_90_preparation', 4, 'Voetenwerk', 'Jeu de jambes', 'Footwork',
      'Twee oefeningen van ongeveer 10 minuten, variatie a–d volgens de speelwijze.', 40, 62, 'footwork', 133, 302, 'footwork'),
  ('guide_90_preparation', 5, 'Tactisch / opslag-return', 'Tactique / service-remise', 'Tactics / serve-return',
      'Spelcombinatie die bij de speelwijze past, tot vrij spel.', 62, 80, 'tactical', 303, 609, 'tactics'),
  ('guide_90_preparation', 6, 'Vrij spel', 'Jeu libre', 'Free play',
      'Vrij spel of korte sets.', 80, 85, null, null, null, 'match'),
  ('guide_90_preparation', 7, 'Afsluiting', 'Retour au calme', 'Cool-down',
      'Uitlopen of een klein spel om los te maken. Oefennummers noteren.', 85, 90, null, null, null, 'cooldown'),
  ('guide_90_competition', 1, 'Algemene opwarming', 'Échauffement général', 'General warm-up',
      'Opwarmingsprogramma AP 1: eerst lopen, dan gymnastiek, rustig uitlopen.', 0, 10, 'warmup', null, null, 'warmup'),
  ('guide_90_competition', 2, 'Inspelen aan tafel', 'Mise en jeu à la table', 'Warm-up at the table',
      'Vast inspeelprogramma zoals vóór een wedstrijd: controle, dan gecombineerd.', 10, 16, 'control', 1, 131, 'technique'),
  ('guide_90_competition', 3, 'Controle-oefening', 'Exercice de contrôle', 'Control exercise',
      'Eén oefening van ongeveer 10 minuten.', 16, 26, 'control', 1, 131, 'technique'),
  ('guide_90_competition', 4, 'Voetenwerk', 'Jeu de jambes', 'Footwork',
      'Snel en wedstrijdgericht, variatie a–d volgens de speelwijze.', 26, 44, 'footwork', 133, 302, 'footwork'),
  ('guide_90_competition', 5, 'Tactisch / alternatief', 'Tactique / alternatives', 'Tactics / alternatives',
      'Alternatieve oefeningen op hoogste tempo, gericht op een snel punt.', 44, 68, 'tactical', 303, 609, 'tactics'),
  ('guide_90_competition', 6, 'Wedstrijdvorm', 'Forme de match', 'Match play',
      'Sets met opdracht of wedstrijden.', 68, 84, null, null, null, 'match'),
  ('guide_90_competition', 7, 'Afsluiting', 'Retour au calme', 'Cool-down',
      'Rustig uitlopen, kort nabespreken.', 84, 90, null, null, null, 'cooldown')
) as b(code, position, name_nl, name_fr, name_en, description_nl, start_min, end_min, card_type, card_from, card_to, goal)
  on b.code = t.code
on conflict (template_id, position) do nothing;
