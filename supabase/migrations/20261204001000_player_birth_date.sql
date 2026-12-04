-- Birth date and left-handed on every player profile, also TabT players (Nico, 2026-12-04): TabT only sends birth dates to accounts
-- with admin rights, so the club manager and the player's trainers fill them in themselves.
-- The nightly import never touches left_handed; a birth date only when TabT sends one.
alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'VIEW_INJURY', 'UPDATE_INJURY', 'VIEW_EVALUATION', 'UPDATE_EVALUATION', 'EXPORT_PERSONAL_DATA',
  'DELETE_PLAYER', 'CONSENT_GRANTED', 'CONSENT_REVOKED', 'ERASURE_REQUESTED', 'ERASURE_CONFIRMED',
  'ERASURE_CANCELLED', 'ANONYMIZED', 'VIEW_REPORT', 'PRINT_REPORT', 'EXPORT_REPORT', 'UPDATE_BIRTH_DATE'));

create function public.set_player_details(p_player uuid, p_birth_date date, p_left_handed boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(public.player_access(p_player), '') <> 'staff' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_birth_date is not null and (p_birth_date > current_date or p_birth_date < date '1900-01-01') then
    raise exception 'invalid date' using errcode = '22023';
  end if;
  if exists (select 1 from public.player where id = p_player and birth_date is distinct from p_birth_date) then
    perform public.write_audit('UPDATE_BIRTH_DATE', p_player, jsonb_build_object('set', p_birth_date is not null));
  end if;
  update public.player set birth_date = p_birth_date, left_handed = coalesce(p_left_handed, false) where id = p_player;
end;
$$;
revoke execute on function public.set_player_details(uuid, date, boolean) from public, anon;
grant execute on function public.set_player_details(uuid, date, boolean) to authenticated;
