-- Trip Butler: choosing a hotel, booking links and day-by-day plans.
--
-- * preferences.booking_sites: the booking sites offered for every hotel, as
--   link templates you can edit, add or switch off in Settings.
-- * preferences.plan_*: how the day planner works (stops a day, how far from
--   the hotel to look, what kinds of places).
-- * hotel_profiles: what you know about one hotel, whichever watch found it:
--   its official website, shortlist star, note and map position.
-- * hotel_quotes: prices you checked yourself (the hotel's own site, a site
--   Google doesn't show), kept with the MYR value at the day's rate.
-- * trip_plans: a day-by-day plan for a stay, linked to a flight route and a
--   hotel watch when you have them.
-- Safe to run more than once.

alter table preferences
  add column if not exists booking_sites jsonb not null default '[
    {"name": "Agoda", "url": "https://www.agoda.com/search?textToSearch={query}&checkIn={checkin}&los={nights}&adults={adults}&rooms={rooms}&currencyCode=MYR", "on": true},
    {"name": "Booking.com", "url": "https://www.booking.com/searchresults.html?ss={query}&checkin={checkin}&checkout={checkout}&group_adults={adults}&no_rooms={rooms}&group_children=0&selected_currency=MYR", "on": true},
    {"name": "Trip.com", "url": "https://www.trip.com/hotels/list?keyword={query}&checkin={checkin_slash}&checkout={checkout_slash}&adult={adults}&crn={rooms}&curr=MYR", "on": true},
    {"name": "Hostelworld", "url": "https://www.google.com/search?q=site%3Ahostelworld.com+{query}", "on": true}
  ]'::jsonb,
  add column if not exists plan_stops_per_day smallint not null default 4 check (plan_stops_per_day between 1 and 10),
  add column if not exists plan_radius_km     smallint not null default 8 check (plan_radius_km between 1 and 50),
  add column if not exists plan_kinds         text[] not null default '{sights,museums,viewpoints,parks,markets,temples}';

create table if not exists hotel_profiles (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  name_key      text not null unique,     -- lower-case name with spaces squeezed, to match Google's spelling
  hotel_name    text not null,
  city          text,
  official_url  text check (official_url is null or official_url ~* '^https?://'),
  shortlisted   boolean not null default false,
  note          text,
  lat           double precision check (lat is null or lat between -90 and 90),
  lon           double precision check (lon is null or lon between -180 and 180)
);

create table if not exists hotel_quotes (
  id              bigint generated always as identity primary key,
  created_at      timestamptz not null default now(),
  hotel_watch_id  uuid references hotel_watches (id) on delete cascade,
  hotel_name      text not null,
  seller          text not null,            -- e.g. "Official site", "Hostelworld"
  price_total     numeric(12,2) not null check (price_total > 0),
  currency        text not null check (currency ~ '^[A-Z]{3}$'),
  total_myr       numeric(12,2),
  fx_rate         numeric(18,8),
  url             text,
  note            text
);
create index if not exists hotel_quotes_watch_idx on hotel_quotes (hotel_watch_id, created_at desc);

create table if not exists trip_plans (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  name            text,
  trip_watch_id   uuid references watches (id) on delete set null,
  hotel_watch_id  uuid references hotel_watches (id) on delete set null,
  city            text not null check (length(btrim(city)) between 2 and 80),
  start_date      date not null,
  end_date        date not null,
  base_name       text,                     -- where each day starts: the hotel, or the city centre
  base_lat        double precision,
  base_lon        double precision,
  stops_per_day   smallint check (stops_per_day is null or stops_per_day between 1 and 10),  -- NULL = Settings
  radius_km       smallint check (radius_km is null or radius_km between 1 and 50),          -- NULL = Settings
  kinds           text[],                                                                     -- NULL = Settings
  places          jsonb not null default '[]'::jsonb,  -- places found near the base
  days            jsonb not null default '[]'::jsonb,  -- [{date, items: [{id, name, lat, lon, note, done}]}]
  guide           jsonb,                               -- Wikivoyage summary for the city
  constraint plan_dates_order check (start_date <= end_date),
  constraint plan_length check (end_date - start_date <= 30)
);

alter table hotel_profiles enable row level security;
alter table hotel_quotes   enable row level security;
alter table trip_plans     enable row level security;
do $$
declare
  t text;
begin
  foreach t in array array['hotel_profiles','hotel_quotes','trip_plans'] loop
    execute format('drop policy if exists owner_all on %I', t);
    execute format('create policy owner_all on %I for all to authenticated using (is_owner()) with check (is_owner())', t);
  end loop;
end $$;
grant select, insert, update, delete on hotel_profiles, hotel_quotes, trip_plans to authenticated;
grant all on hotel_profiles, hotel_quotes, trip_plans to service_role;
grant usage, select on all sequences in schema public to authenticated;
grant all on all sequences in schema public to service_role;
