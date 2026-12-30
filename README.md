# Trip Butler

A personal Android PWA that watches flights from Malaysia to other countries, scores each fare against its own price history, and later helps pick hotels, attractions and a day-by-day plan.

**Open the app:** https://kth2.github.io/Trip_Butler/ (after the setup below). On Android, open it in Chrome and tap *Install app* or *Add to Home screen*.

This repository follows the [architecture and build plan](https://claude.ai/artifact/VgPjS9ktn5UDXQhz2GEqWR).

## What's built

| Phase | Status | What you get |
| --- | --- | --- |
| 1. Collector | done | Server-side price collection for every route you watch, raw prices kept |
| 2. Flight radar | done | Installable app: route list, price history chart, Buy / Wait verdicts with reasons, alerts on your phone, settings screen |
| 3. Explore | done | "Where can RM X take me?": cheapest destinations for your dates and budget, top ones confirmed with a real flight search, one tap to watch a route. *Check prices now* button |
| 4. Hotels | done | Hotel price watching from Google Hotels for exact dates and guests, linked to a flight route as one trip, Buy / Wait with alerts, cheapest seller and booking link, Mark as booked |
| 5. Hotel choice and day plans | done | One-tap links to Agoda, Booking.com, Trip.com and Hostelworld for every hotel (editable list), each hotel's official website, prices you checked yourself compared in RM with Google's cheapest seller, shortlist and follow one hotel, hotel dates that follow the trip's flight (booked flight once booked). *Plans* tab, with arrival and departure days sized to the free hours: places near your hotel from Wikipedia and OpenStreetMap plus must-sees and day trips from the city's Wikivoyage guide (even 40+ km out, like Sanxingdui from Chengdu), ranked by Wikipedia page views, in four styles (classic, relaxed, culture, nature) with whole-day trips on longer stays, closing days avoided, morning / afternoon / evening, editable, with *Search for a place* for anywhere the list misses (OpenStreetMap and Wikipedia, plus the sights around it; places added this way survive rearranging), *Trips by train and bus*: day trips and trips with nights away, with stations, times, fares, day-by-day outline and what to watch out for (checked by hand for Chengdu and Chongqing in `web/src/lib/getaways.ts`, from Wikivoyage's "Get in" elsewhere; overnight trips are only added when you pick the days, and survive rearranging), each day's route in Google Maps, and *Share this plan* to send it as a PDF or a text message |
| 6 | next | Whole-trip value |

| Part | Where | What it does |
| --- | --- | --- |
| Database | `supabase/migrations/` | Settings, watches, raw `flight_observations`, separate `flight_scores`, alerts, push subscriptions, sign-in lock |
| Collector | `collector/` (Python) | Runs [fli](https://github.com/punitarani/fli) (Google Flights) for each due watch, SerpApi as an optional fallback, then the value engine and alerts |
| Value engine | `collector/src/butler_collector/engine.py` | Fixed arithmetic: adjusted price, percentile against that route and month's history, Buy / Wait / Not enough data. A fare below Google's usual range for the same dates is a Buy from the first check |
| When to buy | `web/src/lib/buytime.ts` | Book-by date, cheapest weekday from Google's 60-day price history, known sale days in the next 30 days. MATTA Fair dates are listed there and need adding each year |
| App | `web/` (React PWA) | Trips home, trip, hotel and day-plan screens with photos of the place (bundled Commons photos in `web/public/photos`, credited in `web/src/lib/photos.json`; other places from Wikipedia at run time), alerts, settings, Web Push |
| Schedules | `.github/workflows/` | Hourly collection, weekly airport refresh, app publishing, one-tap setup |

### Rules the code follows

- **Nothing about your trip is hardcoded.** Departure airports, travellers, budget, trip length, check interval, cabin, baggage and routes are all settings. A route inherits anything it leaves blank from your defaults. If something required was never chosen (for example no departure airport), the route is skipped with a clear message instead of guessing.
- **Every Malaysian airport can be chosen.** The list comes from OurAirports filtered by your departure countries (Malaysia by default; Singapore is one tick away).
- **Raw prices and scores are kept apart.** Collectors only append to `flight_observations` (with source, time, currency, group size and a link to verify the price). Verdicts go in `flight_scores`, written only by the value engine, and can be thrown away and recomputed at any time.
- **No made-up prices.** Every stored price is what the source quoted for that exact group of travellers, not one fare multiplied. Verdicts are plain arithmetic, and each one lists the rules it used.
- **Polite to the source.** fli is unofficial, so a route is never checked more than every 3 hours (hotels every 6), each check makes only a few requests with a delay between them, and the dates rotate so the whole travel window gets covered over a few checks.
- **Private.** The first account that signs in becomes the owner. Row level security means nobody else can read or change anything, even with the app link.

## Setup (about 15 minutes, all doable on a phone)

1. **Create a Supabase project.** Sign up at [supabase.com](https://supabase.com) (signing in with GitHub is fine), tap *New project*, name it `trip-butler`, pick the **Singapore** region, and set a database password. Write the password down.
2. **Copy four values from Supabase:**
   - *Project Settings > API Keys*: the **Project URL**, the **anon public** key and the **service_role** key (on newer projects these are under *Legacy API keys*; the newer *publishable* and *secret* keys also work).
   - Tap **Connect** at the top, choose **Session pooler**, and copy the connection string. Replace `[YOUR-PASSWORD]` in it with the password from step 1.
3. **Add them as GitHub secrets.** In this repository go to *Settings > Secrets and variables > Actions > New repository secret* and add:
   - `SUPABASE_URL`: the Project URL
   - `SUPABASE_ANON_KEY`: the anon public key
   - `SUPABASE_SERVICE_ROLE_KEY`: the service_role key (keep this one private)
   - `SUPABASE_DB_URL`: the Session pooler connection string
   - optional `SERPAPI_KEY`: a [SerpApi](https://serpapi.com) key, used only when fli fails
4. **Create your login.** In Supabase go to *Authentication > Users > Add user > Create new user*, enter your email and a password, and tick *Auto Confirm User*.
5. **Run the setup.** In GitHub go to *Actions > Set up or update > Run workflow*. It creates the tables, loads airports, makes the notification keys and publishes the app with your Supabase address.
6. **Open the app** at https://kth2.github.io/Trip_Butler/, sign in, and install it to your home screen. Then pick your departure airports in *Settings*, turn on notifications, and add routes with *+ Route*.

7. **Let the app start checks (recommended).** GitHub's own hourly schedule is often late or skipped, so the database can start the checker instead. On GitHub open *Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate new token*, choose *Only select repositories: Trip_Butler*, set *Repository permissions > Actions* to **Read and write**, and generate it. Paste the token in the app under *Settings > Price checks > GitHub token*. This also makes a new route search the moment you save it, and *Check prices now* and Explore searches start within a minute. *Settings > Price checks* shows whether GitHub accepted the last start.

The hourly *Collect flight prices* workflow does the rest. A route needs about 10 checks of history before it gets a Buy or Wait verdict, so expect the first verdicts after a few days. Give a route an *Alert me at* price to get a Buy alert as soon as any fare is at or under it, even on its very first search.

## Settings reference

All of these are on the app's *Settings* screen (stored in the `preferences` row); each route can override the ones marked ✱.

| Setting | Meaning | Starting value |
| --- | --- | --- |
| `language` | App language: English, 简体中文 (Simplified) or 繁體中文 (Traditional). Also sets alert text and shows Chinese names for airports, cities and attractions where one is known | English |
| `default_origins` | Departure airports used when a route has none | none, choose on first use |
| `departure_countries` | Countries whose airports show as quick picks (any airport can still be chosen by GPS or typing) | Malaysia |
| `adults` ✱ `children` ✱ `infants_in_seat` ✱ `infants_on_lap` ✱ | Travellers, priced as a group | 1 adult |
| `budget_myr` ✱ | Budget per trip in MYR, blank = flexible | flexible |
| `trip_nights_min` ✱ `trip_nights_max` ✱ | Trip length, blank = flexible | flexible |
| `flexible_nights_options` | Lengths tried when trip length is flexible | 3, 5, 7 |
| `window_start_days`, `window_end_days` | Rolling travel window when a route has no dates | 14 to 120 days ahead |
| `check_interval_hours` ✱ | How often a route is checked (6 or more) | 12 |
| `cabin` ✱, `max_stops` ✱ | Cabin class and stops | economy, any |
| `baggage` ✱, `checked_bags` ✱ | Carry-on only, or include checked bags | carry-on only |
| `buy_percentile` | Buy when a fare is in this cheapest % of history | 20 |
| `min_comparable_medium`, `min_comparable_high` | Fares needed for a verdict, and for high confidence | 10, 30 |
| `history_days` | How far back to compare | 180 |
| `checked_bag_fee_myr`, `stop_penalty_myr` | Added to a fare before comparing (per bag per person per flight; per stop) | RM80, RM40 |
| `alerts_enabled`, `alert_cooldown_hours`, `alert_min_drop_pct` | When to alert again for the same route | on, 24 h, 5% |
| `searches_per_check`, `results_per_search`, `request_delay_seconds` | How much each check asks the source for | 6, 5, 3 s |
| `booking_sites` | Booking sites linked on every hotel, as link templates | Agoda, Booking.com, Trip.com, Hostelworld |
| `plan_stops_per_day`, `plan_radius_km`, `plan_kinds` | Day planner: places a day, how far from the hotel, kinds of places | 4, 8 km, sights / museums / viewpoints / parks / markets / temples |
| `stay_checkin_hour`, `stay_checkout_hour` | Usual hotel check-in and check-out hours, for hotels that match the flight | 15, 12 |
| `stay_night_before_hour` | Landing before this hour also books the night before (0 = never) | 6 |
| `airport_buffer_minutes`, `arrival_transfer_minutes` | Leaving for the airport before take-off; landing to reaching the hotel | 180, 90 |
| `plan_day_start_hour`, `plan_day_end_hour` | Sightseeing hours in a day plan | 9, 20 |
| `score_weights` | Whole-trip weights (phase 6) | 25 / 25 / 20 / 15 / 15 |

## Running things yourself

```bash
cd web && npm install && npm run dev          # app; put VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in web/.env.local
cd collector && pip install -e '.[dev]' && pytest
export SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=...
butler try --from KUL --to BKK --date 2027-03-10 --return 2027-03-15   # one search, nothing stored
butler run --dry-run
butler rescore --days 30                      # recompute verdicts after changing the deal rules
butler push-test                              # send a test notification
butler health                                 # runs per day
```

The *Manage watches and settings* workflow runs the same commands from the GitHub app.

## Costs and limits

- Supabase free tier, GitHub Actions and GitHub Pages cover phases 1 and 2. This repository is public, so Actions minutes are free. Your data lives in Supabase, not in the repository.
- Free Supabase projects pause after a week with no activity. The hourly collector keeps it active.
- GitHub may delay scheduled runs at busy times, and turns schedules off after 60 days without repository activity. Re-enable them from the Actions tab if that happens.
- fli is unofficial and can break when Google changes its pages. The version is pinned, failures are logged per search in `collector_runs.errors`, and each row keeps the raw payload. Add a `SERPAPI_KEY` secret for a fallback (250 free searches a month). The collector keeps under 240 a month (change with a `SERPAPI_MONTHLY_LIMIT` variable in the workflow env), spreads them evenly over the days left, uses at most 3 per run and one per route per run, and counts them in `app_config` (`serpapi_calls_YYYY-MM`). After 3 fli failures in a row it stops trying fli for the rest of that run.
- fli can't add bag fees to prices, so the value engine adds your bag fee estimate before comparing.
