-- Starting snapshot of departure airports so the app works before the first
-- `butler sync-airports`. The sync replaces these rows from OurAirports
-- (https://ourairports.com/data/), so this list is only a starting point and
-- the app never relies on it being complete.
insert into airports (iata_code, icao_code, name, municipality, country_code, scheduled_service, source) values
  ('KUL', 'WMKK', 'Kuala Lumpur International Airport', 'Sepang', 'MY', true, 'seed'),
  ('SZB', 'WMSA', 'Sultan Abdul Aziz Shah Airport', 'Subang', 'MY', true, 'seed'),
  ('PEN', 'WMKP', 'Penang International Airport', 'George Town', 'MY', true, 'seed'),
  ('JHB', 'WMKJ', 'Senai International Airport', 'Johor Bahru', 'MY', true, 'seed'),
  ('BKI', 'WBKK', 'Kota Kinabalu International Airport', 'Kota Kinabalu', 'MY', true, 'seed'),
  ('KCH', 'WBGG', 'Kuching International Airport', 'Kuching', 'MY', true, 'seed'),
  ('LGK', 'WMKL', 'Langkawi International Airport', 'Langkawi', 'MY', true, 'seed'),
  ('KBR', 'WMKC', 'Sultan Ismail Petra Airport', 'Kota Bharu', 'MY', true, 'seed'),
  ('KUA', 'WMKD', 'Sultan Haji Ahmad Shah Airport', 'Kuantan', 'MY', true, 'seed'),
  ('IPH', 'WMKI', 'Sultan Azlan Shah Airport', 'Ipoh', 'MY', true, 'seed'),
  ('MKZ', 'WMKM', 'Malacca International Airport', 'Malacca', 'MY', true, 'seed'),
  ('TGG', 'WMKN', 'Sultan Mahmud Airport', 'Kuala Terengganu', 'MY', true, 'seed'),
  ('AOR', 'WMKA', 'Sultan Abdul Halim Airport', 'Alor Setar', 'MY', true, 'seed'),
  ('MYY', 'WBGR', 'Miri Airport', 'Miri', 'MY', true, 'seed'),
  ('SBW', 'WBGS', 'Sibu Airport', 'Sibu', 'MY', true, 'seed'),
  ('BTU', 'WBGB', 'Bintulu Airport', 'Bintulu', 'MY', true, 'seed'),
  ('SDK', 'WBKS', 'Sandakan Airport', 'Sandakan', 'MY', true, 'seed'),
  ('TWU', 'WBKW', 'Tawau Airport', 'Tawau', 'MY', true, 'seed'),
  ('LDU', 'WBKD', 'Lahad Datu Airport', 'Lahad Datu', 'MY', true, 'seed'),
  ('LBU', 'WBKL', 'Labuan Airport', 'Labuan', 'MY', true, 'seed'),
  ('MZV', 'WBMU', 'Mulu Airport', 'Mulu', 'MY', true, 'seed'),
  ('LMN', 'WBGJ', 'Limbang Airport', 'Limbang', 'MY', true, 'seed'),
  ('LWY', 'WBGW', 'Lawas Airport', 'Lawas', 'MY', true, 'seed'),
  ('MUR', 'WBGM', 'Marudi Airport', 'Marudi', 'MY', true, 'seed'),
  ('BBN', 'WBGZ', 'Bario Airport', 'Bario', 'MY', true, 'seed'),
  -- Optional extra departure point; only offered if 'SG' is in preferences.departure_countries.
  ('SIN', 'WSSS', 'Singapore Changi Airport', 'Singapore', 'SG', true, 'seed')
on conflict (iata_code) do nothing;
