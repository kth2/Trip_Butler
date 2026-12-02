-- Trip Butler, phase 3: opportunity-first ("where can RM X take me?").
--
-- * explore_requests: what you asked for in the app. Blank fields follow your settings.
-- * explore_results: RAW destination prices from Google Flights Explore, plus a
--   link to the flight_observations row that confirmed the top ones with a
--   normal flight search. Nothing here is estimated.
-- * "Check now" and a database-side hourly schedule: the database asks GitHub
--   to start the collector (needs a GitHub token you paste in the app once).
-- Safe to run more than once.

create table if not exists explore_requests (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  origins         text[],                       -- NULL = preferences.default_origins
  region          text not null default 'anywhere'
                    check (region in ('anywhere','asia','europe','oceania','africa','north_america','south_america')),
  depart_from     date not null,
  depart_to       date not null,
  nights_min      smallint check (nights_min is null or nights_min between 1 and 23),
  nights_max      smallint check (nights_max is null or nights_max between 1 and 23),
  one_way         boolean not null default false,
  budget_myr      numeric(12,2) check (budget_myr is null or budget_myr > 0),
  adults          smallint check (adults is null or adults between 0 and 9),
  children        smallint check (children is null or children between 0 and 9),
  infants_in_seat smallint check (infants_in_seat is null or infants_in_seat between 0 and 9),
  infants_on_lap  smallint check (infants_on_lap is null or infants_on_lap between 0 and 9),
  status          text not null default 'pending' check (status in ('pending','running','done','failed')),
  error           text,
  started_at      timestamptz,
  finished_at     timestamptz,
  searches        integer not null default 0,
  destinations    integer not null default 0,
  constraint explore_dates_order check (depart_from <= depart_to),
  constraint explore_nights_order check (nights_min is null or nights_max is null or nights_min <= nights_max)
);
create index if not exists explore_requests_status_idx on explore_requests (status, created_at);

create table if not exists explore_results (
  id                       bigint generated always as identity primary key,
  request_id               uuid not null references explore_requests (id) on delete cascade,
  observed_at              timestamptz not null default now(),
  source                   text not null default 'fli_explore',
  origin                   text not null,
  destination_airport      text,
  destination_name         text not null,
  country                  text,
  depart_date              date not null,
  return_date              date,
  price                    numeric(12,2),
  currency                 text,
  airline                  text,
  stops                    smallint,
  duration_minutes         integer,
  image_url                text,
  latitude                 double precision,
  longitude                double precision,
  raw                      jsonb,
  confirmed_observation_id bigint references flight_observations (id) on delete set null,
  confirmed_price          numeric(12,2),
  confirmed_at             timestamptz,
  confirm_error            text
);
create index if not exists explore_results_request_idx on explore_results (request_id, price);

alter table preferences
  add column if not exists explore_searches_per_request smallint not null default 6
    check (explore_searches_per_request between 1 and 20),
  add column if not exists explore_confirm_top smallint not null default 5
    check (explore_confirm_top between 0 and 15);

alter table explore_requests enable row level security;
alter table explore_results  enable row level security;
drop policy if exists owner_all on explore_requests;
create policy owner_all on explore_requests for all to authenticated using (is_owner()) with check (is_owner());
drop policy if exists owner_read on explore_results;
create policy owner_read on explore_results for select to authenticated using (is_owner());
grant select, insert, update, delete on explore_requests to authenticated;
grant select on explore_results to authenticated;
grant all on explore_requests, explore_results to service_role;
grant all on all sequences in schema public to service_role;

-- ---------------------------------------------------------------------------
-- "Check now": ask GitHub to start the collector.
-- ---------------------------------------------------------------------------
do $$
begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net not available (%), "check now" disabled', sqlerrm;
end $$;

create or replace function dispatch_collector(reason text default 'manual') returns text
language plpgsql security definer set search_path = public as $$
declare
  tok  text;
  repo text;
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
    using 'https://api.github.com/repos/' || repo || '/actions/workflows/collect.yml/dispatches',
          jsonb_build_object('ref', 'main', 'inputs', jsonb_build_object('reason', reason)),
          jsonb_build_object(
            'Authorization', 'Bearer ' || tok,
            'Accept', 'application/vnd.github+json',
            'X-GitHub-Api-Version', '2022-11-28',
            'User-Agent', 'trip-butler');
  insert into app_config (key, value, secret) values ('last_dispatch_at', now()::text, false)
    on conflict (key) do update set value = excluded.value, updated_at = now();
  return 'started';
end;
$$;
revoke all on function dispatch_collector(text) from public;

-- Called by the app's "Check now" button. At most once every 3 minutes.
create or replace function run_collector_now() returns text
language plpgsql security definer set search_path = public as $$
declare
  last timestamptz;
begin
  if not is_owner() then
    return 'not_owner';
  end if;
  select value::timestamptz into last from app_config where key = 'last_dispatch_at';
  if last is not null and last > now() - interval '3 minutes' then
    return 'recently_started';
  end if;
  return dispatch_collector('app');
end;
$$;
revoke all on function run_collector_now() from public;
grant execute on function run_collector_now() to authenticated;

-- The token is write-only for the app: it can be saved or cleared, never read back.
create or replace function set_github_token(token text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then
    raise exception 'not allowed';
  end if;
  if token is null or btrim(token) = '' then
    delete from app_config where key = 'github_token';
    return false;
  end if;
  insert into app_config (key, value, secret) values ('github_token', btrim(token), true)
    on conflict (key) do update set value = excluded.value, secret = true, updated_at = now();
  return true;
end;
$$;
revoke all on function set_github_token(text) from public;
grant execute on function set_github_token(text) to authenticated;

create or replace function github_token_saved() returns boolean
language sql stable security definer set search_path = public as $$
  select is_owner() and exists (select 1 from app_config where key = 'github_token');
$$;
revoke all on function github_token_saved() from public;
grant execute on function github_token_saved() to authenticated;

-- Hourly schedule from the database, because GitHub's own schedule can lag
-- or stall on new repositories. Both may run; the collector only checks
-- routes that are due, so a double start costs nothing.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'trip-butler-collector';
  perform cron.schedule('trip-butler-collector', '41 * * * *', 'select public.dispatch_collector(''schedule'')');
exception when others then
  raise notice 'pg_cron not available (%), relying on the GitHub schedule', sqlerrm;
end $$;
