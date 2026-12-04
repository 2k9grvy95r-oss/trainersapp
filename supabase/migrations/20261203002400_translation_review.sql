-- G3: the shared cards are translated once by machine (scripts/translate). Trainers who
-- work in French or English check a card, correct it where needed and mark it reviewed.

alter table public.exercise_translation
  add column reviewed_by uuid references public.profile (id) on delete set null,
  add column reviewed_at timestamptz;

create function public.can_review_translations() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.role_assignment ra
    where ra.user_id = auth.uid() and ra.role <> 'sparring'
  )
$$;
revoke execute on function public.can_review_translations() from public, anon;
grant execute on function public.can_review_translations() to authenticated;

create function public.review_exercise_translation(p_exercise uuid, p_locale public.app_locale,
    p_title text, p_instruction text, p_ball_paths_text text, p_repeat_from text,
    p_variation_text text, p_remarks text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_review_translations() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_locale = 'nl' or not exists (select 1 from public.exercise where id = p_exercise and owner_id is null) then
    raise exception 'bad request' using errcode = '22023';
  end if;
  insert into public.exercise_translation as t (exercise_id, locale, title, instruction, ball_paths_text, repeat_from,
                                                variation_text, remarks, status, reviewed_by, reviewed_at, updated_at)
  values (p_exercise, p_locale, nullif(trim(p_title), ''), nullif(trim(p_instruction), ''), nullif(trim(p_ball_paths_text), ''),
          nullif(trim(p_repeat_from), ''), nullif(trim(p_variation_text), ''), nullif(trim(p_remarks), ''),
          'reviewed', auth.uid(), now(), now())
  on conflict (exercise_id, locale) do update
    set title = excluded.title, instruction = excluded.instruction, ball_paths_text = excluded.ball_paths_text,
        repeat_from = excluded.repeat_from, variation_text = excluded.variation_text, remarks = excluded.remarks,
        status = 'reviewed', reviewed_by = auth.uid(), reviewed_at = now(), updated_at = now();
end;
$$;
revoke execute on function public.review_exercise_translation(uuid, public.app_locale, text, text, text, text, text, text) from public, anon;
grant execute on function public.review_exercise_translation(uuid, public.app_locale, text, text, text, text, text, text) to authenticated;
