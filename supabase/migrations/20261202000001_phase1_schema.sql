-- Trip Butler, phase 1 schema.
--
-- Three groups of tables:
--   * Yours (settings you choose in the app): preferences, watches
--   * Raw observations (written only by collectors, never edited): flight_observations, fx_rates
--   * Derived and re-computable (written only by the value engine): flight_scores
-- Plus bookkeeping: airports, collector_runs, alerts.
--
-- Nothing about a trip is fixed here. Departure airports, travellers, budget,
-- trip length, check interval and routes all live in rows you edit.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Airports. Filled from the public OurAirports dataset by `butler sync-airports`,
-- so new airports appear without a code change. The seed migration ships a
-- starting snapshot so the app works before the first sync.
-- ---------------------------------------------------------------------------
create table if not exists airports (
  iata_code          text primary key check (iata_code ~ '^[A-Z0-9]{3}$'),
  icao_code          text,
  name               text not null,
  municipality       text,
  region             text,               -- ISO 3166-2, e.g. MY-14
  country_code       text not null check (country_code ~ '^[A-Z]{2}$'),
  airport_type       text,               -- large_airport / medium_airport / small_airport
  scheduled_service  boolean not null default false,
  latitude           double precision,
  longitude          double precision,
  source             text not null default 'ourairports',
  updated_at         timestamptz not null default now()
);
create index if not exists airports_country_idx on airports (country_code) where scheduled_service;

-- ---------------------------------------------------------------------------
-- Preferences: one row of defaults. Every watch can override any of these.
-- ---------------------------------------------------------------------------
create table if not exists preferences (
  id                         smallint primary key default 1 check (id = 1),
  -- Departure: any airport in departure_countries with scheduled flights.
  default_origins            text[] not null default '{}',       -- chosen on first launch
  departure_countries        text[] not null default '{MY}',     -- add 'SG' to allow Singapore
  -- Travellers
  adults                     smallint not null default 1 check (adults between 0 and 9),
  children                   smallint not null default 0 check (children between 0 and 9),
  infants_in_seat            smallint not null default 0 check (infants_in_seat between 0 and 9),
  infants_on_lap             smallint not null default 0 check (infants_on_lap between 0 and 9),
  -- Money and trip shape. NULL means "flexible, best value".
  budget_myr                 numeric(12,2) check (budget_myr is null or budget_myr > 0),
  trip_nights_min            smallint check (trip_nights_min is null or trip_nights_min >= 0),
  trip_nights_max            smallint check (trip_nights_max is null or trip_nights_max >= 0),
  flexible_nights_options    smallint[] not null default '{3,5,7}', -- tried when trip length is flexible
  -- Search window when a watch gives no dates: from today + start to today + end.
  window_start_days          smallint not null default 14 check (window_start_days >= 0),
  window_end_days            smallint not null default 120 check (window_end_days >= 1),
  cabin                      text not null default 'economy'
                               check (cabin in ('economy','premium_economy','business','first')),
  max_stops                  text not null default 'any'
                               check (max_stops in ('any','non_stop','one_stop','two_stops')),
  baggage                    text not null default 'carry_on' check (baggage in ('carry_on','checked')),
  checked_bags               smallint not null default 0 check (checked_bags between 0 and 2),
  -- Monitoring. fli is unofficial, so never more often than every 6 hours.
  check_interval_hours       smallint not null default 12 check (check_interval_hours between 6 and 168),
  searches_per_check         smallint not null default 6 check (searches_per_check between 1 and 30),
  results_per_search         smallint not null default 5 check (results_per_search between 1 and 20),
  request_delay_seconds      numeric(5,2) not null default 3 check (request_delay_seconds >= 0),
  currency                   text not null default 'MYR' check (currency ~ '^[A-Z]{3}$'),
  -- Value engine weights (used from phase 2): flight / hotel / experiences / transport / affordability
  score_weights              jsonb not null default
    '{"flight":25,"hotel":25,"experiences":20,"transport":15,"affordability":15}',
  updated_at                 timestamptz not null default now(),
  constraint nights_order check (trip_nights_min is null or trip_nights_max is null
                                 or trip_nights_min <= trip_nights_max),
  constraint window_order check (window_start_days < window_end_days)
);
insert into preferences (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Watches: routes you want the radar to follow. NULL columns inherit from
-- preferences at check time.
-- ---------------------------------------------------------------------------
create table if not exists watches (
  id                    uuid primary key default gen_random_uuid(),
  name                  text,
  active                boolean not null default true,
  origins               text[],                  -- NULL = preferences.default_origins
  destination_type      text not null default 'airport'
                          check (destination_type in ('airport','city','country','anywhere')),
  destination           text,                    -- IATA code for 'airport' (phase 1 searches airports only)
  trip_type             text not null default 'round_trip' check (trip_type in ('one_way','round_trip')),
  depart_from           date,                    -- NULL = today + preferences.window_start_days
  depart_to             date,                    -- NULL = today + preferences.window_end_days
  trip_nights_min       smallint check (trip_nights_min is null or trip_nights_min >= 0),
  trip_nights_max       smallint check (trip_nights_max is null or trip_nights_max >= 0),
  adults                smallint check (adults is null or adults between 0 and 9),
  children              smallint check (children is null or children between 0 and 9),
  infants_in_seat       smallint check (infants_in_seat is null or infants_in_seat between 0 and 9),
  infants_on_lap        smallint check (infants_on_lap is null or infants_on_lap between 0 and 9),
  cabin                 text check (cabin is null or cabin in ('economy','premium_economy','business','first')),
  max_stops             text check (max_stops is null or max_stops in ('any','non_stop','one_stop','two_stops')),
  baggage               text check (baggage is null or baggage in ('carry_on','checked')),
  checked_bags          smallint check (checked_bags is null or checked_bags between 0 and 2),
  budget_myr            numeric(12,2) check (budget_myr is null or budget_myr > 0),
  check_interval_hours  smallint check (check_interval_hours is null or check_interval_hours between 6 and 168),
  -- Scheduling state, written by the collector.
  next_check_at         timestamptz not null default now(),
  last_checked_at       timestamptz,
  last_status           text,
  last_error            text,
  consecutive_failures  integer not null default 0,
  search_cursor         integer not null default 0, -- rotates through dates so every date gets covered
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint destination_required check (destination_type = 'anywhere' or destination is not null),
  constraint watch_dates_order check (depart_from is null or depart_to is null or depart_from <= depart_to),
  constraint watch_nights_order check (trip_nights_min is null or trip_nights_max is null
                                       or trip_nights_min <= trip_nights_max)
);
create index if not exists watches_due_idx on watches (next_check_at) where active;

-- ---------------------------------------------------------------------------
-- Collector runs: one row per scheduled job, so "ran for a week without
-- failing" can be checked with a query.
-- ---------------------------------------------------------------------------
create table if not exists collector_runs (
  id                    uuid primary key default gen_random_uuid(),
  source                text not null,            -- 'fli'
  trigger               text,                     -- 'schedule' / 'manual' / 'workflow_dispatch'
  started_at            timestamptz not null default now(),
  finished_at           timestamptz,
  status                text not null default 'running'
                          check (status in ('running','ok','partial','failed','skipped')),
  watches_checked       integer not null default 0,
  searches_attempted    integer not null default 0,
  searches_failed       integer not null default 0,
  observations_written  integer not null default 0,
  errors                jsonb not null default '[]'
);
create index if not exists collector_runs_started_idx on collector_runs (started_at desc);

-- ---------------------------------------------------------------------------
-- RAW: flight observations. Append-only. Collectors write these and nothing
-- else; scores are never stored here.
-- ---------------------------------------------------------------------------
create table if not exists flight_observations (
  id                    bigint generated always as identity primary key,
  run_id                uuid references collector_runs (id) on delete set null,
  watch_id              uuid references watches (id) on delete set null,
  source                text not null,              -- adapter name, e.g. 'fli'
  observed_at           timestamptz not null default now(),
  origin                text not null,
  destination           text not null,
  trip_type             text not null check (trip_type in ('one_way','round_trip')),
  depart_date           date not null,
  return_date           date,
  adults                smallint not null,
  children              smallint not null default 0,
  infants_in_seat       smallint not null default 0,
  infants_on_lap        smallint not null default 0,
  cabin                 text not null,
  price                 numeric(12,2) not null check (price >= 0),  -- total for the whole group, as quoted
  currency              text not null,
  price_includes_bags   boolean not null default false,
  bags_wanted           text,                        -- what the watch asked for, for the engine to adjust
  checked_bags_wanted   smallint not null default 0,
  rank_in_search        smallint,                    -- 1 = cheapest in that search
  stops                 smallint,
  duration_minutes      integer,
  airlines              text[],
  flight_numbers        text[],
  depart_time           timestamp,                   -- local time at origin
  arrive_time           timestamp,                   -- local time at destination
  return_depart_time    timestamp,
  return_arrive_time    timestamp,
  self_transfer         boolean,
  verify_url            text,                        -- open this to check the price yourself
  raw                   jsonb                        -- adapter payload, kept for re-parsing later
);
create index if not exists flight_obs_route_idx
  on flight_observations (origin, destination, trip_type, depart_date, observed_at desc);
create index if not exists flight_obs_watch_idx on flight_observations (watch_id, observed_at desc);

-- RAW: currency rates, cached daily (filled from phase 2).
create table if not exists fx_rates (
  rate_date     date not null,
  base          text not null,
  quote         text not null,
  rate          numeric(18,8) not null check (rate > 0),
  source        text not null,
  observed_at   timestamptz not null default now(),
  primary key (rate_date, base, quote, source)
);

-- ---------------------------------------------------------------------------
-- DERIVED: scores. Written only by the deterministic value engine (phase 2),
-- recomputed from flight_observations at any time. Safe to truncate.
-- ---------------------------------------------------------------------------
create table if not exists flight_scores (
  id                    bigint generated always as identity primary key,
  observation_id        bigint not null references flight_observations (id) on delete cascade,
  engine_version        text not null,
  computed_at           timestamptz not null default now(),
  comparable_count      integer not null,             -- how many observations it was compared with
  price_percentile      numeric(5,2),                 -- 0 = cheapest seen
  adjusted_price_myr    numeric(12,2),                -- after bag fees, stops etc.
  verdict               text not null check (verdict in ('buy','wait','not_enough_data')),
  confidence            text not null check (confidence in ('high','medium','low')),
  reasons               jsonb not null default '[]',  -- the arithmetic behind the verdict
  unique (observation_id, engine_version)
);

-- Alerts sent to your phone (phase 2).
create table if not exists alerts (
  id              uuid primary key default gen_random_uuid(),
  watch_id        uuid references watches (id) on delete cascade,
  score_id        bigint references flight_scores (id) on delete set null,
  created_at      timestamptz not null default now(),
  title           text not null,
  body            text,
  verify_url      text,
  delivered_at    timestamptz,
  dismissed_at    timestamptz
);

-- ---------------------------------------------------------------------------
-- Health view: one row per day, for the "a week without failing" check.
-- ---------------------------------------------------------------------------
create or replace view collector_daily_health as
select
  date_trunc('day', started_at at time zone 'Asia/Kuala_Lumpur')::date as day_myt,
  count(*)                                         as runs,
  count(*) filter (where status = 'ok')            as ok_runs,
  count(*) filter (where status = 'partial')       as partial_runs,
  count(*) filter (where status = 'failed')        as failed_runs,
  sum(searches_attempted)                          as searches,
  sum(searches_failed)                             as failed_searches,
  sum(observations_written)                        as observations
from collector_runs
where status <> 'skipped'
group by 1
order by 1 desc;

-- Latest cheapest price per watch, for a quick look before the app exists.
create or replace view watch_latest_prices as
select distinct on (o.watch_id, o.origin)
  o.watch_id, w.name as watch_name, o.origin, o.destination, o.trip_type,
  o.depart_date, o.return_date, o.price, o.currency, o.airlines, o.stops,
  o.observed_at, o.verify_url
from flight_observations o
join watches w on w.id = o.watch_id
where o.observed_at > now() - interval '2 days'
order by o.watch_id, o.origin, o.price asc, o.observed_at desc;

-- ---------------------------------------------------------------------------
-- Row level security: nothing is readable with the public anon key. The
-- collector uses the service role key, which bypasses RLS. The app (phase 2)
-- will get its own policies.
-- ---------------------------------------------------------------------------
alter table airports            enable row level security;
alter table preferences         enable row level security;
alter table watches             enable row level security;
alter table collector_runs      enable row level security;
alter table flight_observations enable row level security;
alter table fx_rates            enable row level security;
alter table flight_scores       enable row level security;
alter table alerts              enable row level security;
alter view collector_daily_health set (security_invoker = true);
alter view watch_latest_prices    set (security_invoker = true);
