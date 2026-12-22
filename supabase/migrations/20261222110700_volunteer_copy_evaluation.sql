-- Copying an event (or making one from a template) now brings the evaluation along.
-- It lands in its own columns: the new edition keeps an empty evaluation of its own and
-- shows the notes of the previous one next to it. Without a new evaluation the older
-- notes pass on, so they survive the way through a template.
alter table public.volunteer_event
  add column prev_strengths text,
  add column prev_improvements text;

create or replace function public.copy_volunteer_event(p_event uuid, p_starts_on date, p_title text, p_template boolean)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  e public.volunteer_event;
  v_new uuid;
  v_shift integer;
  v_own boolean;
begin
  select * into e from public.volunteer_event where id = p_event;
  if not found or not public.can_manage_volunteering(e.club_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  v_shift := p_starts_on - e.starts_on;
  v_own := coalesce(e.eval_strengths, e.eval_improvements) is not null;
  insert into public.volunteer_event (club_id, title, details, starts_on, ends_on, is_template, allow_when_full, order_info,
                                      prev_strengths, prev_improvements)
  values (e.club_id, coalesce(nullif(trim(p_title), ''), e.title), e.details, p_starts_on, e.ends_on + v_shift,
          coalesce(p_template, false), e.allow_when_full, e.order_info,
          case when v_own then e.eval_strengths else e.prev_strengths end,
          case when v_own then e.eval_improvements else e.prev_improvements end)
  returning id into v_new;

  create temp table _task_map on commit drop as
    select t.id as old_id, gen_random_uuid() as new_id, t.name, t.sort from public.volunteer_task t where t.event_id = p_event;
  insert into public.volunteer_task (id, event_id, name, sort) select new_id, v_new, name, sort from _task_map;
  create temp table _slot_map on commit drop as
    select s.id as old_id, gen_random_uuid() as new_id, s.day, s.starts_at, s.ends_at from public.volunteer_slot s where s.event_id = p_event;
  insert into public.volunteer_slot (id, event_id, day, starts_at, ends_at)
    select new_id, v_new, day + v_shift, starts_at, ends_at from _slot_map;
  insert into public.volunteer_need (event_id, slot_id, task_id, needed)
    select v_new, sm.new_id, tm.new_id, n.needed
    from public.volunteer_need n join _slot_map sm on sm.old_id = n.slot_id join _task_map tm on tm.old_id = n.task_id;
  insert into public.volunteer_todo (event_id, title, days_before, owner, note, sort)
    select v_new, title, days_before, owner, note, sort from public.volunteer_todo where event_id = p_event;
  insert into public.event_menu_item (event_id, name, price_cents, sort)
    select v_new, name, price_cents, sort from public.event_menu_item where event_id = p_event and active;
  insert into public.event_order_shift (event_id, label, sort)
    select v_new, label, sort from public.event_order_shift where event_id = p_event;
  drop table _task_map;
  drop table _slot_map;
  return v_new;
end;
$$;
