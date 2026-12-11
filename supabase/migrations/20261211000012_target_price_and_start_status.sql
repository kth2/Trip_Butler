-- Trip Butler: target prices, checks every 3 hours, and "did GitHub start it?".
--
-- * watches.target_price_myr: your own "buy at" line for a route. A fare at or
--   under it is a Buy alert at once, even on the first search of a new route.
-- * Routes and settings may be checked every 3 hours (was 6). Hotels stay at
--   6 hours or more in the collector.
-- * dispatch_collector() keeps the id of its request to GitHub, and
--   collector_start_status() tells the app what GitHub answered, so a wrong or
--   expired token shows up in Settings instead of searches silently not starting.
-- Safe to run more than once.

alter table watches
  add column if not exists target_price_myr numeric(12,2)
    check (target_price_myr is null or target_price_myr > 0);

alter table preferences drop constraint if exists preferences_check_interval_hours_check;
alter table preferences add constraint preferences_check_interval_hours_check
  check (check_interval_hours between 3 and 168);
alter table watches drop constraint if exists watches_check_interval_hours_check;
alter table watches add constraint watches_check_interval_hours_check
  check (check_interval_hours is null or check_interval_hours between 3 and 168);
alter table hotel_watches drop constraint if exists hotel_watches_check_interval_hours_check;
alter table hotel_watches add constraint hotel_watches_check_interval_hours_check
  check (check_interval_hours is null or check_interval_hours >= 3);

create or replace function dispatch_collector(reason text default 'manual') returns text
language plpgsql security definer set search_path = public as $$
declare
  tok  text;
  repo text;
  req  bigint;
begin
  select value into tok  from app_config where key = 'github_token';
  select value into repo from app_config where key = 'github_repo';
  if tok is null or repo is null then
    return 'missing_token';
  end if;
  if to_regnamespace('net') is null then
    return 'unavailable';
  end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3)'
    into req
    using 'https://api.github.com/repos/' || repo || '/actions/workflows/collect.yml/dispatches',
          jsonb_build_object('ref', 'main', 'inputs', jsonb_build_object('reason', reason)),
          jsonb_build_object(
            'Authorization', 'Bearer ' || tok,
            'Accept', 'application/vnd.github+json',
            'X-GitHub-Api-Version', '2022-11-28',
            'User-Agent', 'trip-butler');
  insert into app_config (key, value, secret) values ('last_dispatch_at', now()::text, false)
    on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into app_config (key, value, secret) values ('last_dispatch_request', req::text, false)
    on conflict (key) do update set value = excluded.value, updated_at = now();
  return 'started';
end;
$$;
revoke all on function dispatch_collector(text) from public;

-- What GitHub said to the last start request: 204 = started, 401 = token
-- wrong or expired, 403/404 = token can't run Actions on this repository.
create or replace function collector_start_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  req    text;
  at     text;
  status int;
  err    text;
begin
  if not is_owner() then
    return null;
  end if;
  select value into req from app_config where key = 'last_dispatch_request';
  select value into at  from app_config where key = 'last_dispatch_at';
  if req is not null and to_regclass('net._http_response') is not null then
    execute 'select status_code, error_msg from net._http_response where id = $1'
      into status, err using req::bigint;
  end if;
  return jsonb_build_object(
    'token_saved', exists (select 1 from app_config where key = 'github_token'),
    'last_start_at', at,
    'http_status', status,
    'error', err);
end;
$$;
revoke all on function collector_start_status() from public;
grant execute on function collector_start_status() to authenticated;
