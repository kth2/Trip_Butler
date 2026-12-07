-- Trip Butler: choose airlines.
--
-- * preferences.airlines_only: if not empty, only fares where every flight is
--   by one of these airlines (IATA codes, e.g. MH, SQ) are kept.
-- * preferences.airlines_blocked: fares with any flight by these are dropped.
-- * watches.airlines_only / airlines_blocked: a route's own choice. NULL
--   follows the settings; an empty list means "no limit" for that route.
-- Searches ask Google for these airlines only, the collector checks every fare
-- again, and the value engine leaves ruled-out airlines out of the price
-- history, so alerts are only for airlines you would fly.
-- Safe to run more than once.

alter table preferences
  add column if not exists airlines_only    text[] not null default '{}',
  add column if not exists airlines_blocked text[] not null default '{}';

alter table watches
  add column if not exists airlines_only    text[],
  add column if not exists airlines_blocked text[];
