-- Trip Butler: old alerts clear themselves, and any airport can be a departure.
--
-- * preferences.alert_auto_dismiss_days: an alert nobody dismissed is
--   dismissed by itself after this many days (default 3, 0 = never), so
--   alerts don't pile up. A database job does it every hour; the app also
--   does it when it opens.
-- * Departure airports are no longer limited to preferences.departure_countries:
--   the app can pick the airport nearest your phone or any airport you type.
--   departure_countries now only decides which quick-pick chips are shown.
-- Safe to run more than once.

alter table preferences
  add column if not exists alert_auto_dismiss_days smallint not null default 3
    check (alert_auto_dismiss_days between 0 and 90);

create or replace function dismiss_stale_alerts() returns integer
language plpgsql security definer set search_path = public as $$
declare
  days smallint;
  n    integer;
begin
  select alert_auto_dismiss_days into days from preferences where id = 1;
  if coalesce(days, 3) = 0 then
    return 0;
  end if;
  update alerts set dismissed_at = now()
   where dismissed_at is null
     and created_at < now() - make_interval(days => coalesce(days, 3));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function dismiss_stale_alerts() from public;

do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'trip-butler-dismiss-alerts';
  perform cron.schedule('trip-butler-dismiss-alerts', '17 * * * *', 'select public.dismiss_stale_alerts()');
exception when others then
  raise notice 'pg_cron not available (%), the app dismisses old alerts when it opens', sqlerrm;
end $$;
