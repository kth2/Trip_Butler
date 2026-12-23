-- Trip Butler: tap a day on the price chart, and advice on when to buy.
--
-- watch_day_best: the cheapest fare found on each day a route was checked, with
-- its travel dates and airline, so the chart can say what is behind a price.
-- Same fares as watch_price_daily (the route's current group only).
--
-- watch_price_insights: what Google Flights said about the price of each travel
-- date pair in its latest search: the usual price range and about 60 days
-- of daily prices. Only searches answered by SerpApi carry it. price is the
-- cheapest fare we kept from that same search, so the app can tell whether
-- Google's figures are per person or for the group.
-- Safe to run more than once.

drop view if exists watch_day_best;
create view watch_day_best as
select distinct on (o.watch_id, (o.observed_at at time zone 'Asia/Kuala_Lumpur')::date)
  o.watch_id,
  (o.observed_at at time zone 'Asia/Kuala_Lumpur')::date as day_myt,
  o.price as min_price,
  o.currency,
  count(*) over (partition by o.watch_id, (o.observed_at at time zone 'Asia/Kuala_Lumpur')::date) as fares,
  o.origin, o.depart_date, o.return_date, o.airlines, o.airline_names, o.stops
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
order by o.watch_id, (o.observed_at at time zone 'Asia/Kuala_Lumpur')::date, o.price, o.id;
alter view watch_day_best set (security_invoker = true);
grant select on watch_day_best to authenticated;

drop view if exists watch_price_insights;
create view watch_price_insights as
select distinct on (o.watch_id, o.origin, o.depart_date, o.return_date)
  o.watch_id, o.origin, o.depart_date, o.return_date, o.observed_at, o.price, o.currency,
  (o.raw->'price_insights'->>'lowest_price')::numeric as lowest_price,
  (o.raw->'price_insights'->'typical_price_range'->>0)::numeric as typical_low,
  (o.raw->'price_insights'->'typical_price_range'->>1)::numeric as typical_high,
  o.raw->'price_insights'->'price_history' as price_history
from flight_observations o
join watches w on w.id = o.watch_id
cross join preferences p
where p.id = 1
  and jsonb_typeof(o.raw->'price_insights'->'lowest_price') = 'number'
  and o.depart_date >= (now() at time zone 'Asia/Kuala_Lumpur')::date
  and o.destination = w.destination
  and o.trip_type = w.trip_type
  and o.cabin = coalesce(w.cabin, p.cabin)
  and o.adults = coalesce(w.adults, p.adults)
  and o.children = coalesce(w.children, p.children)
  and o.infants_in_seat = coalesce(w.infants_in_seat, p.infants_in_seat)
  and o.infants_on_lap = coalesce(w.infants_on_lap, p.infants_on_lap)
order by o.watch_id, o.origin, o.depart_date, o.return_date, o.observed_at desc, o.price;
alter view watch_price_insights set (security_invoker = true);
grant select on watch_price_insights to authenticated;
