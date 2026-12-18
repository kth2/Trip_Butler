-- Trip Butler: cheaper or faster? The best fare of each stop count.
--
-- watch_best_by_stops: for each route's latest check, the cheapest fare that
-- is direct, the cheapest with up to 1 stop each way, and so on (2 = two or
-- more), with the shortest trip time seen in that group. The dashboard shows
-- these side by side so "Up to 1 stop" routes still show the direct choice.
-- leg_stops counts stops on the busier direction, so a return trip with one
-- stop each way is a "1 stop" choice, as the stops setting reads.
-- Safe to run more than once.

drop view if exists watch_best_by_stops;
create view watch_best_by_stops as
with matching as (
  select o.*,
    least(2, coalesce(
      greatest((o.raw->'outbound'->>'stops')::int, (o.raw->'return'->>'stops')::int),
      o.stops
    )) as leg_stops
  from flight_observations o
  join watches w on w.id = o.watch_id
  where o.destination = w.destination
    and o.trip_type = w.trip_type
),
last_obs as (
  select distinct on (m.watch_id) m.watch_id, m.run_id
  from matching m
  order by m.watch_id, m.observed_at desc
),
latest as (
  select m.*, s.adjusted_price_myr, s.verdict, s.confidence,
    min(m.duration_minutes) over (partition by m.watch_id, m.leg_stops) as fastest_minutes
  from matching m
  join last_obs l on l.watch_id = m.watch_id and l.run_id is not distinct from m.run_id
  left join lateral (
    select * from flight_scores fs where fs.observation_id = m.id order by fs.computed_at desc limit 1
  ) s on true
  where m.leg_stops is not null
)
select distinct on (watch_id, leg_stops)
  watch_id, leg_stops, id as observation_id, origin, destination, trip_type,
  depart_date, return_date, price, currency, adjusted_price_myr, verdict, confidence,
  airlines, airline_names, flight_numbers, stops, duration_minutes, fastest_minutes,
  depart_time, arrive_time, return_depart_time, return_arrive_time, self_transfer,
  observed_at, verify_url, booking_url, seller_name, seller_is_airline, seller_price, seller_url, sellers
from latest
order by watch_id, leg_stops, coalesce(adjusted_price_myr, price) asc, duration_minutes asc nulls last;
alter view watch_best_by_stops set (security_invoker = true);
grant select on watch_best_by_stops to authenticated;
