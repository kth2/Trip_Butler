-- Trip Butler: a route's price chart only compares like with like.
--
-- Prices are stored as the total for the whole group. When the number of
-- travellers changes (for example 1 adult -> 2 adults), older totals are for a
-- different group and made the chart jump. The chart now uses only fares
-- for the route's current group: the route's own traveller counts, or the
-- defaults in Settings where the route leaves them blank. Older fares stay
-- stored. Safe to run more than once.

create or replace view watch_price_daily as
select
  o.watch_id,
  (o.observed_at at time zone 'Asia/Kuala_Lumpur')::date as day_myt,
  min(o.price)          as min_price,
  max(o.currency)       as currency,
  count(*)              as fares
from flight_observations o
join watches w on w.id = o.watch_id
cross join preferences p
where p.id = 1
  and o.destination = w.destination
  and o.trip_type = w.trip_type
  and o.adults = coalesce(w.adults, p.adults)
  and o.children = coalesce(w.children, p.children)
  and o.infants_in_seat = coalesce(w.infants_in_seat, p.infants_in_seat)
  and o.infants_on_lap = coalesce(w.infants_on_lap, p.infants_on_lap)
group by 1, 2;
alter view watch_price_daily set (security_invoker = true);
grant select on watch_price_daily to authenticated;
