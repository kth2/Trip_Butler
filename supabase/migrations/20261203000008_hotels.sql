-- Trip Butler: hotel price watching.
--
-- * hotel_watches: a city (or one hotel in it), check-in/out dates, guests and
--   limits. Optionally part of a trip: linked to a flight route.
-- * hotel_observations: RAW prices from Google Hotels as quoted (currency as
--   shown), never edited. The cheapest seller is looked up for the best one.
-- * hotel_scores: the value engine's verdict for the best hotel of each
--   check, in MYR (converted with the day's ECB rate in fx_rates).
-- * alerts gain links to hotel watches and hotel prices.
-- Safe to run more than once.

create table if not exists hotel_watches (
  id                    uuid primary key default gen_random_uuid(),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  name                  text,
  active                boolean not null default true,
  trip_watch_id         uuid references watches (id) on delete set null,  -- the flight route of the same trip
  city                  text not null check (length(btrim(city)) between 2 and 80),
  hotel_query           text,          -- optional: follow one hotel (name contains this)
  checkin               date not null,
  checkout              date not null,
  adults                smallint check (adults is null or adults between 1 and 12),   -- NULL = preferences (adults + children)
  rooms                 smallint not null default 1 check (rooms between 1 and 6),
  min_stars             smallint check (min_stars is null or min_stars between 1 and 5),
  min_rating            numeric(2,1) check (min_rating is null or min_rating between 1 and 5),
  budget_night_myr      numeric(12,2) check (budget_night_myr is null or budget_night_myr > 0),
  check_interval_hours  smallint check (check_interval_hours is null or check_interval_hours >= 6),
  next_check_at         timestamptz not null default now(),
  last_checked_at       timestamptz,
  last_status           text,
  last_error            text,
  consecutive_failures  integer not null default 0,
  booked_at             timestamptz,
  booked_price          numeric(12,2),
  constraint hotel_dates_order check (checkin < checkout),
  constraint hotel_stay_length check (checkout - checkin <= 30)
);
create index if not exists hotel_watches_due_idx on hotel_watches (active, next_check_at);

create table if not exists hotel_observations (
  id               bigint generated always as identity primary key,
  hotel_watch_id   uuid references hotel_watches (id) on delete cascade,
  run_id           uuid references collector_runs (id) on delete set null,
  observed_at      timestamptz not null default now(),
  source           text not null default 'google_hotels',
  city             text not null,
  checkin          date not null,
  checkout         date not null,
  nights           smallint not null,
  adults           smallint not null,
  rooms            smallint not null default 1,
  hotel_name       text not null,
  entity_id        text,               -- Google's id for the hotel, to follow one hotel
  stars            smallint,
  rating           numeric(2,1),
  reviews          integer,
  is_rental        boolean not null default false,
  price_nightly    numeric(12,2),
  price_total      numeric(12,2) not null,
  currency         text not null,
  deal             text,               -- Google's own note, e.g. "17% less than usual"
  amenities        text[],
  page_url         text,               -- the hotel's Google page: every seller with prices
  rank_in_search   smallint,
  seller_name      text,
  seller_price     numeric(12,2),
  seller_url       text,
  sellers          jsonb,
  raw              jsonb
);
create index if not exists hotel_obs_watch_idx on hotel_observations (hotel_watch_id, observed_at desc);

create table if not exists hotel_scores (
  id               bigint generated always as identity primary key,
  observation_id   bigint not null references hotel_observations (id) on delete cascade,
  engine_version   text not null,
  computed_at      timestamptz not null default now(),
  total_myr        numeric(12,2),
  nightly_myr      numeric(12,2),
  fx_rate          numeric(18,8),
  price_percentile numeric(5,1),
  comparable_count integer not null default 0,
  verdict          text not null check (verdict in ('buy','wait','not_enough_data')),
  confidence       text not null check (confidence in ('high','medium','low')),
  reasons          text[],
  unique (observation_id, engine_version)
);

alter table alerts
  add column if not exists hotel_watch_id       uuid references hotel_watches (id) on delete cascade,
  add column if not exists hotel_observation_id bigint references hotel_observations (id) on delete set null;

alter table preferences
  add column if not exists hotel_min_checks smallint not null default 6 check (hotel_min_checks between 2 and 60),
  add column if not exists hotel_results_per_check smallint not null default 15 check (hotel_results_per_check between 3 and 40);

-- Best hotel of each watch's latest check, with its verdict.
drop view if exists hotel_best_current;
create view hotel_best_current as
with last_run as (
  select distinct on (o.hotel_watch_id) o.hotel_watch_id, o.observed_at
  from hotel_observations o
  join hotel_scores s on s.observation_id = o.id
  order by o.hotel_watch_id, o.observed_at desc
)
select distinct on (o.hotel_watch_id)
  o.hotel_watch_id, o.id as observation_id, o.hotel_name, o.stars, o.rating, o.reviews,
  o.checkin, o.checkout, o.nights, o.price_nightly, o.price_total, o.currency, o.deal,
  o.page_url, o.seller_name, o.seller_price, o.seller_url, o.sellers, o.observed_at,
  s.total_myr, s.nightly_myr, s.price_percentile, s.comparable_count, s.verdict, s.confidence, s.reasons
from hotel_observations o
join last_run l on l.hotel_watch_id = o.hotel_watch_id and l.observed_at = o.observed_at
join hotel_scores s on s.observation_id = o.id
order by o.hotel_watch_id, s.total_myr asc nulls last;
alter view hotel_best_current set (security_invoker = true);

-- Cheapest matching total per day (MYR), for the chart.
drop view if exists hotel_price_daily;
create view hotel_price_daily as
select
  o.hotel_watch_id,
  (o.observed_at at time zone 'Asia/Kuala_Lumpur')::date as day_myt,
  min(s.total_myr) as min_total_myr,
  count(*)         as checks
from hotel_observations o
join hotel_scores s on s.observation_id = o.id
group by 1, 2;
alter view hotel_price_daily set (security_invoker = true);

alter table hotel_watches      enable row level security;
alter table hotel_observations enable row level security;
alter table hotel_scores       enable row level security;
drop policy if exists owner_all on hotel_watches;
create policy owner_all on hotel_watches for all to authenticated using (is_owner()) with check (is_owner());
drop policy if exists owner_read on hotel_observations;
create policy owner_read on hotel_observations for select to authenticated using (is_owner());
drop policy if exists owner_read on hotel_scores;
create policy owner_read on hotel_scores for select to authenticated using (is_owner());
grant select, insert, update, delete on hotel_watches to authenticated;
grant select on hotel_observations, hotel_scores, hotel_best_current, hotel_price_daily to authenticated;
grant all on hotel_watches, hotel_observations, hotel_scores to service_role;
grant select on hotel_best_current, hotel_price_daily to service_role;
grant all on all sequences in schema public to service_role;
