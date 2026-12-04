-- Monthly summaries: send them spread over time instead of all at once.
-- The mailbox (one.com) accepts about 250 mails per hour and 25 per 5 minutes; above that
-- mails are refused. Monthly summaries now get a send time: at most
-- app_setting 'monthly_mail_per_hour' (default 150) per hour, between 07:00 and 22:00
-- Brussels time, leaving room for the other notifications (chat, absences, ...).
-- A job every 5 minutes (pg_cron) asks the app to deliver what is due.

alter table public.notification add column if not exists deliver_after timestamptz;
create index if not exists notification_due_idx on public.notification (deliver_after)
  where sent_via = '{}' and deliver_after is not null;

insert into public.app_setting (key, value) values ('monthly_mail_per_hour', '150')
on conflict (key) do nothing;

-- Give each new monthly summary the next free send slot.
create or replace function public.schedule_monthly_mail() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_rate integer := greatest(1, coalesce(
    (select nullif(value, '')::integer from public.app_setting where key = 'monthly_mail_per_hour'), 150));
  v_first_hour constant integer := 7;
  v_window constant numeric := 15; -- sending hours per day: 07:00 .. 22:00 Brussels
  v_local timestamp := now() at time zone 'Europe/Brussels';
  v_queued integer;
  v_pos numeric; -- sending hours from today 07:00, counting only the hours inside the window
  v_day integer;
begin
  if new.kind <> 'monthly_report' or new.deliver_after is not null then
    return new;
  end if;
  -- Summaries still waiting (also those made earlier in this same run).
  select count(*) into v_queued from public.notification
  where kind = 'monthly_report' and sent_via = '{}' and deliver_after is not null and deliver_after > now();
  -- Where "now" is in today's window (before 07:00 = 0, after 22:00 = end of window).
  v_pos := least(v_window, greatest(0, extract(epoch from v_local - (v_local::date + make_interval(hours => v_first_hour))) / 3600.0));
  v_pos := v_pos + v_queued::numeric / v_rate;
  v_day := floor(v_pos / v_window)::integer;
  if v_pos >= v_window * (v_day + 1) - 0.0000001 then
    v_day := v_day + 1;
  end if;
  new.deliver_after := greatest(now(),
    ((v_local::date + v_day)::timestamp
      + make_interval(hours => v_first_hour)
      + make_interval(secs => ((v_pos - v_day * v_window) * 3600)::double precision)) at time zone 'Europe/Brussels');
  return new;
end;
$$;
revoke execute on function public.schedule_monthly_mail() from public, anon, authenticated;

drop trigger if exists notification_schedule on public.notification;
create trigger notification_schedule before insert on public.notification
  for each row execute function public.schedule_monthly_mail();

-- Deliver at once only what has no later send time.
create or replace function public.request_delivery() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_url text := (select value from public.app_setting where key = 'site_url');
begin
  if new.deliver_after is not null and new.deliver_after > now() then
    return new; -- the 5-minute job sends it later
  end if;
  if v_url is not null and to_regproc('net.http_post') is not null then
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 5000)'
      using v_url || '/api/notify',
            jsonb_build_object('id', new.id),
            jsonb_build_object('Content-Type', 'application/json',
                               'x-dispatch-secret', public.vault_secret('notify_dispatch_secret'));
  end if;
  return new;
exception when others then
  return new; -- delivery must never block the action that made the notification
end;
$$;
revoke execute on function public.request_delivery() from public, anon, authenticated;

create or replace function public.dispatch_pending(p_secret text) returns setof uuid
language plpgsql security definer set search_path = public as $$
begin
  perform public.check_dispatch_secret(p_secret);
  return query
    select id from public.notification
    where sent_via = '{}'
      and case when deliver_after is not null
               then deliver_after <= now() and deliver_after > now() - interval '1 day'
               else created_at > now() - interval '1 day' and created_at < now() - interval '2 minutes' end
    order by coalesce(deliver_after, created_at)
    limit 25; -- one.com: at most 25 mails per 5 minutes
end;
$$;

-- Called every 5 minutes: ask the app to deliver when something is due.
create or replace function public.sweep_notifications() returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_url text := (select value from public.app_setting where key = 'site_url');
begin
  if v_url is null or to_regproc('net.http_post') is null then
    return false;
  end if;
  if not exists (
    select 1 from public.notification
    where sent_via = '{}' and deliver_after is not null
      and deliver_after <= now() and deliver_after > now() - interval '1 day'
  ) then
    return false;
  end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 5000)'
    using v_url || '/api/notify', '{}'::jsonb,
          jsonb_build_object('Content-Type', 'application/json',
                             'x-dispatch-secret', public.vault_secret('notify_dispatch_secret'));
  return true;
end;
$$;
revoke execute on function public.sweep_notifications() from public, anon, authenticated;

-- Schedule the job where pg_cron exists (Supabase, and the self-hosted Supabase image).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      create extension if not exists pg_cron;
      perform cron.schedule('notify-sweep', '*/5 * * * *', 'select public.sweep_notifications()');
    exception when others then
      raise notice 'pg_cron not available (%): summaries go out with the next notification', sqlerrm;
    end;
  end if;
end $$;
