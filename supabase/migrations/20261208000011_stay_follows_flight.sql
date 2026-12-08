-- Trip Butler: hotel dates that follow the flight.
--
-- * trip_flight_times: for every route, the flight the trip is built on: the
--   one you booked (remembered when you tap Mark as booked), else the current
--   best fare. Local landing and take-off times included.
-- * hotel_watches.follow_flight: check-in and check-out are worked out from
--   that flight by the collector before each check (and shown in the app).
--   dates_note says why the dates are what they are.
-- * preferences.stay_*: the rules for that, and for how much of the arrival and
--   departure days a day plan uses.
-- Safe to run more than once.

alter table watches
  add column if not exists booked_observation_id bigint references flight_observations (id) on delete set null;

alter table hotel_watches
  add column if not exists follow_flight boolean not null default false,
  add column if not exists dates_note    text;

alter table preferences
  add column if not exists stay_checkin_hour      smallint not null default 15 check (stay_checkin_hour between 0 and 23),
  add column if not exists stay_checkout_hour     smallint not null default 12 check (stay_checkout_hour between 0 and 23),
  -- Landing before this hour books the night before too, so there's a bed on arrival. 0 = never.
  add column if not exists stay_night_before_hour smallint not null default 6 check (stay_night_before_hour between 0 and 12),
  add column if not exists airport_buffer_minutes smallint not null default 180 check (airport_buffer_minutes between 30 and 480),
  add column if not exists arrival_transfer_minutes smallint not null default 90 check (arrival_transfer_minutes between 0 and 300),
  add column if not exists plan_day_start_hour    smallint not null default 9 check (plan_day_start_hour between 5 and 14),
  add column if not exists plan_day_end_hour      smallint not null default 20 check (plan_day_end_hour between 14 and 24);

drop view if exists trip_flight_times;
create view trip_flight_times as
select
  w.id as watch_id,
  o.id as observation_id,
  (w.booked_observation_id is not null) as booked,
  o.origin, o.destination, o.trip_type, o.depart_date, o.return_date,
  o.depart_time, o.arrive_time, o.return_depart_time, o.return_arrive_time,
  o.flight_numbers, o.airline_names
from watches w
join lateral (
  select fo.*
  from flight_observations fo
  where fo.id = w.booked_observation_id
  union all
  -- The cheapest fare of the route's latest check (as watch_best_current picks
  -- it; written out here so older migrations can still drop that view).
  select * from (
    select fo.*
    from flight_observations fo
    left join lateral (
      select fs.adjusted_price_myr from flight_scores fs where fs.observation_id = fo.id
      order by fs.computed_at desc limit 1
    ) s on true
    where w.booked_observation_id is null
      and fo.watch_id = w.id and fo.destination = w.destination and fo.trip_type = w.trip_type
      and fo.run_id is not distinct from (
        select f2.run_id from flight_observations f2
        where f2.watch_id = w.id and f2.destination = w.destination and f2.trip_type = w.trip_type
        order by f2.observed_at desc limit 1)
    order by coalesce(s.adjusted_price_myr, fo.price) asc
    limit 1
  ) best
  limit 1
) o on true;
alter view trip_flight_times set (security_invoker = true);
grant select on trip_flight_times to authenticated, service_role;
