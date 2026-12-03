-- Platform settings managed by admins in the app.
-- Plain values live in app_setting; secrets (the TabT password) live in Supabase Vault,
-- encrypted, and can never be read back through the app.

create table public.app_setting (
  key text primary key,
  value text,
  updated_by uuid references public.profile (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.app_setting enable row level security;
create policy app_setting_admin on public.app_setting for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Admin only. Empty password = keep the stored one.
create function public.set_tabt_credentials(p_account text, p_password text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.app_setting (key, value, updated_by, updated_at)
  values ('tabt_account', nullif(trim(p_account), ''), auth.uid(), now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();

  if nullif(p_password, '') is not null then
    select id into v_id from vault.secrets where name = 'tabt_password';
    if v_id is null then
      perform vault.create_secret(p_password, 'tabt_password', 'TabT API password (set by an admin in the app)');
    else
      perform vault.update_secret(v_id, p_password);
    end if;
    insert into public.app_setting (key, value, updated_by, updated_at)
    values ('tabt_password_set_at', now()::text, auth.uid(), now())
    on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  end if;
end;
$$;

-- Admin only: remove the TabT login.
create function public.clear_tabt_credentials()
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  delete from vault.secrets where name = 'tabt_password';
  delete from public.app_setting where key in ('tabt_account', 'tabt_password_set_at');
end;
$$;

revoke execute on function public.set_tabt_credentials(text, text) from public, anon;
revoke execute on function public.clear_tabt_credentials() from public, anon;
grant execute on function public.set_tabt_credentials(text, text) to authenticated;
grant execute on function public.clear_tabt_credentials() to authenticated;
