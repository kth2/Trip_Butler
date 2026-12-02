-- Who flies it and where to buy it.
-- * airline_names: full names next to the codes (AirAsia, not AK).
-- * booking_url: Google Flights' page for that exact itinerary, which lists
--   every seller (the airline itself and booking sites) with its price.
-- * seller_*: the cheapest seller Google listed for the best fare of a check,
--   with a direct link. sellers keeps the top few as quoted. All raw, as quoted.
-- Safe to run more than once.

alter table flight_observations
  add column if not exists airline_names      text[],
  add column if not exists booking_url        text,
  add column if not exists seller_name        text,
  add column if not exists seller_is_airline  boolean,
  add column if not exists seller_price       numeric(12,2),
  add column if not exists seller_url         text,
  add column if not exists sellers            jsonb;

drop view if exists watch_best_current;
create view watch_best_current as
with matching as (
  select o.*
  from flight_observations o
  join watches w on w.id = o.watch_id
  where o.destination = w.destination
    and o.trip_type = w.trip_type
),
last_obs as (
  select distinct on (m.watch_id) m.watch_id, m.run_id
  from matching m
  order by m.watch_id, m.observed_at desc
)
select distinct on (o.watch_id)
  o.watch_id, o.id as observation_id, o.origin, o.destination, o.trip_type,
  o.depart_date, o.return_date, o.price, o.currency, o.airlines, o.stops,
  o.duration_minutes, o.observed_at, o.verify_url,
  s.adjusted_price_myr, s.price_percentile, s.comparable_count, s.verdict, s.confidence, s.reasons,
  o.airline_names, o.flight_numbers, o.booking_url,
  o.seller_name, o.seller_is_airline, o.seller_price, o.seller_url, o.sellers
from matching o
join last_obs l on l.watch_id = o.watch_id and l.run_id is not distinct from o.run_id
left join lateral (
  select * from flight_scores fs where fs.observation_id = o.id order by fs.computed_at desc limit 1
) s on true
order by o.watch_id, coalesce(s.adjusted_price_myr, o.price) asc;
alter view watch_best_current set (security_invoker = true);
grant select on watch_best_current to authenticated;

-- "Mark as booked": stops checking a route and remembers what you paid.
alter table watches
  add column if not exists booked_at     timestamptz,
  add column if not exists booked_price  numeric(12,2),
  add column if not exists booked_note   text;
