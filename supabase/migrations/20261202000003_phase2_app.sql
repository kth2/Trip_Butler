-- Trip Butler, phase 2: the app, the value engine and alerts.
--
-- * The app signs in with Supabase Auth. The first account that signs in
--   becomes the owner; nobody else can read or change anything.
-- * Value engine settings live in preferences like everything else.
-- * Push subscriptions and the server's push keys.
-- Safe to run more than once.

-- ---------------------------------------------------------------------------
-- Ownership
-- ---------------------------------------------------------------------------
create table if not exists app_owners (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  claimed_at  timestamptz not null default now()
);
alter table app_owners enable row level security;

create or replace function is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_owners where user_id = auth.uid());
$$;

-- Called by the app after sign-in. The first caller becomes the owner.
create or replace function claim_ownership() returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    return false;
  end if;
  lock table app_owners in exclusive mode;
  if not exists (select 1 from app_owners) then
    insert into app_owners (user_id) values (auth.uid());
  end if;
  return exists (select 1 from app_owners where user_id = auth.uid());
end;
$$;
revoke all on function claim_ownership() from public;
grant execute on function claim_ownership() to authenticated;
grant execute on function is_owner() to authenticated;

drop policy if exists owner_reads_self on app_owners;
create policy owner_reads_self on app_owners for select to authenticated using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Value engine settings (fixed, visible rules; all editable in the app)
-- ---------------------------------------------------------------------------
alter table preferences
  add column if not exists buy_percentile        smallint not null default 20
    check (buy_percentile between 1 and 50),
  add column if not exists min_comparable_medium smallint not null default 10 check (min_comparable_medium >= 3),
  add column if not exists min_comparable_high   smallint not null default 30 check (min_comparable_high >= 5),
  add column if not exists history_days          smallint not null default 180 check (history_days between 14 and 730),
  add column if not exists checked_bag_fee_myr   numeric(8,2) not null default 80 check (checked_bag_fee_myr >= 0),
  add column if not exists stop_penalty_myr      numeric(8,2) not null default 40 check (stop_penalty_myr >= 0),
  add column if not exists alert_cooldown_hours  smallint not null default 24 check (alert_cooldown_hours between 1 and 720),
  add column if not exists alert_min_drop_pct    smallint not null default 5 check (alert_min_drop_pct between 0 and 90),
  add column if not exists alerts_enabled        boolean not null default true;

alter table collector_runs
  add column if not exists scores_written integer not null default 0,
  add column if not exists alerts_created integer not null default 0;

-- ---------------------------------------------------------------------------
-- Alerts: link to what fired them, and never alert twice for one fare
-- ---------------------------------------------------------------------------
alter table alerts
  add column if not exists observation_id bigint references flight_observations (id) on delete set null,
  add column if not exists price          numeric(12,2),
  add column if not exists currency       text,
  add column if not exists verdict        text,
  add column if not exists push_sent      integer not null default 0;
create index if not exists alerts_watch_idx on alerts (watch_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Web Push
-- ---------------------------------------------------------------------------
create table if not exists push_subscriptions (
  id               uuid primary key default gen_random_uuid(),
  endpoint         text not null unique,
  p256dh           text not null,
  auth             text not null,
  user_agent       text,
  created_at       timestamptz not null default now(),
  last_success_at  timestamptz,
  failures         integer not null default 0
);
alter table push_subscriptions enable row level security;

-- Server settings. Secret rows (the push private key) are only readable with
-- the service role key; the app can read the rest.
create table if not exists app_config (
  key         text primary key,
  value       text not null,
  secret      boolean not null default false,
  updated_at  timestamptz not null default now()
);
alter table app_config enable row level security;

-- ---------------------------------------------------------------------------
-- Airports: the sync now also loads destinations worldwide, so the app can
-- search airports by name. Departure choices are still filtered by
-- preferences.departure_countries.
-- ---------------------------------------------------------------------------
create index if not exists airports_search_idx on airports (lower(name));
create index if not exists airports_city_idx on airports (lower(municipality));

-- ---------------------------------------------------------------------------
-- Views for the app (they respect RLS of the tables underneath)
-- ---------------------------------------------------------------------------
create or replace view watch_price_daily as
select
  o.watch_id,
  (o.observed_at at time zone 'Asia/Kuala_Lumpur')::date as day_myt,
  min(o.price)          as min_price,
  max(o.currency)       as currency,
  count(*)              as fares
from flight_observations o
where o.watch_id is not null
group by 1, 2;
alter view watch_price_daily set (security_invoker = true);

-- The latest score for each watch's cheapest fare from its most recent check.
drop view if exists watch_best_current;
create view watch_best_current as
with last_obs as (
  select distinct on (o.watch_id)
    o.watch_id, o.run_id
  from flight_observations o
  where o.watch_id is not null
  order by o.watch_id, o.observed_at desc
)
select distinct on (o.watch_id)
  o.watch_id, o.id as observation_id, o.origin, o.destination, o.trip_type,
  o.depart_date, o.return_date, o.price, o.currency, o.airlines, o.stops,
  o.duration_minutes, o.observed_at, o.verify_url,
  s.adjusted_price_myr, s.price_percentile, s.comparable_count, s.verdict, s.confidence, s.reasons
from flight_observations o
join last_obs l on l.watch_id = o.watch_id and l.run_id is not distinct from o.run_id
left join lateral (
  select * from flight_scores fs where fs.observation_id = o.id order by fs.computed_at desc limit 1
) s on true
order by o.watch_id, coalesce(s.adjusted_price_myr, o.price) asc;
alter view watch_best_current set (security_invoker = true);

-- ---------------------------------------------------------------------------
-- Owner policies. The collector's service role key bypasses all of these.
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  -- read and write
  foreach t in array array['preferences','watches','push_subscriptions'] loop
    execute format('drop policy if exists owner_all on %I', t);
    execute format('create policy owner_all on %I for all to authenticated using (is_owner()) with check (is_owner())', t);
  end loop;
  -- read only
  foreach t in array array['airports','flight_observations','flight_scores','collector_runs','fx_rates'] loop
    execute format('drop policy if exists owner_read on %I', t);
    execute format('create policy owner_read on %I for select to authenticated using (is_owner())', t);
  end loop;
end $$;

drop policy if exists owner_read on alerts;
create policy owner_read on alerts for select to authenticated using (is_owner());
drop policy if exists owner_dismiss on alerts;
create policy owner_dismiss on alerts for update to authenticated using (is_owner()) with check (is_owner());

drop policy if exists owner_read_public on app_config;
create policy owner_read_public on app_config for select to authenticated using (is_owner() and not secret);

-- Explicit grants, in case the project doesn't expose new tables automatically.
-- Row level security above still decides which rows anyone sees.
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on preferences, watches, push_subscriptions to authenticated;
grant select on airports, flight_observations, flight_scores, collector_runs, fx_rates, app_config, app_owners to authenticated;
grant select, update on alerts to authenticated;
grant select on watch_price_daily, watch_best_current, collector_daily_health, watch_latest_prices to authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
