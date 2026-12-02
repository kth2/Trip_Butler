-- When a route is edited (for example Chengdu -> Taipei), its old fares stay
-- stored as history but must not show as the route's current price or chart.
-- The views now only use fares that match the route as it is now.

create or replace view watch_price_daily as
select
  o.watch_id,
  (o.observed_at at time zone 'Asia/Kuala_Lumpur')::date as day_myt,
  min(o.price)          as min_price,
  max(o.currency)       as currency,
  count(*)              as fares
from flight_observations o
join watches w on w.id = o.watch_id
where o.destination = w.destination
  and o.trip_type = w.trip_type
group by 1, 2;
alter view watch_price_daily set (security_invoker = true);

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
  s.adjusted_price_myr, s.price_percentile, s.comparable_count, s.verdict, s.confidence, s.reasons
from matching o
join last_obs l on l.watch_id = o.watch_id and l.run_id is not distinct from o.run_id
left join lateral (
  select * from flight_scores fs where fs.observation_id = o.id order by fs.computed_at desc limit 1
) s on true
order by o.watch_id, coalesce(s.adjusted_price_myr, o.price) asc;
alter view watch_best_current set (security_invoker = true);

grant select on watch_price_daily, watch_best_current to authenticated;
