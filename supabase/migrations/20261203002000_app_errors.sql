-- Error reporting: errors in the app (server and browser) are logged here, grouped per
-- message and page per day. Admins get one notification per new error per day and can
-- read the list on the admin page. No outside service and no personal data: only the
-- error text, the page path and whether a user was logged in.

create table public.app_error (
  id uuid primary key default gen_random_uuid(),
  day date not null default current_date,
  source text not null check (source in ('server', 'client')),
  message text not null,
  path text,
  digest text,
  logged_in boolean not null default false,
  count integer not null default 1,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  unique (day, source, message, path)
);
alter table public.app_error enable row level security;
create policy app_error_admin on public.app_error for select to authenticated using (public.is_admin());

create function public.log_app_error(p_source text, p_message text, p_path text default null, p_digest text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_new boolean;
  v_msg text := left(coalesce(nullif(trim(p_message), ''), 'Unknown error'), 500);
  v_path text := left(regexp_replace(coalesce(p_path, ''), '\?.*$', ''), 200); -- no query strings
begin
  if p_source not in ('server', 'client') then
    return;
  end if;
  -- Keep the table small, also when someone floods it.
  if (select count(*) from public.app_error where day = current_date) >= 500 then
    return;
  end if;
  insert into public.app_error as e (source, message, path, digest, logged_in)
  values (p_source, v_msg, nullif(v_path, ''), left(p_digest, 100), auth.uid() is not null)
  on conflict (day, source, message, path) do update
    set count = e.count + 1, last_at = now(), digest = coalesce(excluded.digest, e.digest)
  returning (xmax = 0) into v_new;
  if v_new then
    insert into public.notification (user_id, kind, payload)
    select p.id, 'app_error', jsonb_build_object('message', left(v_msg, 120), 'path', v_path)
    from public.profile p where p.is_admin;
  end if;
end;
$$;
revoke execute on function public.log_app_error(text, text, text, text) from public;
grant execute on function public.log_app_error(text, text, text, text) to anon, authenticated;

-- Errors older than 60 days are removed by the nightly job.
create function public.prune_app_errors() returns integer
language sql security definer set search_path = public as $$
  with d as (delete from public.app_error where day < current_date - 60 returning 1) select count(*)::int from d
$$;
revoke execute on function public.prune_app_errors() from public, anon, authenticated;
