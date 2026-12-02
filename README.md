# Trip Butler

A personal Android PWA that watches flights from Malaysia to other countries, scores each fare against its own price history, and later helps pick hotels, attractions and a day-by-day plan.

This repository follows the [architecture and build plan](https://claude.ai/artifact/VgPjS9ktn5UDXQhz2GEqWR). It is built in six phases; **phase 1 (collector first)** is what's here now.

## Phase 1: collector first

Price history takes weeks to build up, so the first thing to run is a server-side collector that stores raw prices for the routes you watch.

| Part | Where | What it does |
| --- | --- | --- |
| Database schema | `supabase/migrations/` | Settings, watches, raw `flight_observations`, run log, and empty `flight_scores` / `alerts` tables for phase 2 |
| Airport list | `supabase/migrations/*_seed_airports.sql`, `butler sync-airports` | Every Malaysian airport with scheduled flights, refreshed weekly from [OurAirports](https://ourairports.com/data/) |
| Collector | `collector/` (Python) | Runs [fli](https://github.com/punitarani/fli) (Google Flights) for each due watch and writes raw observations |
| Schedule | `.github/workflows/collect.yml` | GitHub Actions wakes the collector hourly; each watch is only searched when its own interval says so |
| Phone-friendly controls | `.github/workflows/manage.yml` | Add, pause and remove watches and change settings from the GitHub app, until the app's settings screen arrives in phase 2 |

**Done when** (from the plan): 5 watched routes, from any Malaysian airport you pick, collect prices every 6 to 12 hours for a week without failing. Check with `butler health` or the `collector_daily_health` view.

### Rules the code follows

- **Nothing about your trip is hardcoded.** Departure airports, travellers, budget, trip length, check interval, cabin, baggage and routes are all rows in `preferences` and `watches`. A watch inherits any blank from `preferences`. If something required was never chosen (for example no departure airport), the watch is skipped with a clear message instead of guessing.
- **Every Malaysian airport can be chosen.** The list comes from OurAirports filtered by `preferences.departure_countries` (default `MY`; add `SG` to allow Singapore).
- **Raw prices and scores are kept apart.** Collectors only append to `flight_observations` (with source, time, currency, group size and a link to verify the price). Scores go in `flight_scores`, written only by the deterministic value engine in phase 2, and can be thrown away and recomputed at any time.
- **No made-up prices.** Every stored price is what the source quoted for that exact group of travellers, not a single fare multiplied.
- **Polite to the source.** fli is unofficial, so the check interval can't go below 6 hours, each check makes only `searches_per_check` requests (default 6) with a delay between them, and a cursor rotates through your travel window so every date gets covered over a few checks.

## Setup

1. **Create a Supabase project** (free tier is enough) at [supabase.com](https://supabase.com).
2. **Create the tables.** In the Supabase dashboard open *SQL Editor*, then paste and run each file in `supabase/migrations/` in name order. (Or with the Supabase CLI: `supabase link` then `supabase db push`.)
3. **Add two repository secrets** in GitHub under *Settings > Secrets and variables > Actions*:
   - `SUPABASE_URL`: *Project Settings > API > Project URL*
   - `SUPABASE_SERVICE_ROLE_KEY`: *Project Settings > API > service_role key*. Keep this one secret; it is only used by the collector.
4. **Refresh the airport list:** *Actions > Sync airports > Run workflow*.
5. **Choose your defaults:** *Actions > Manage watches and settings > Run workflow*, action `set-settings`, for example:
   `default_origins=KUL,PEN adults=2 check_interval_hours=12 baggage=checked checked_bags=1`
6. **Add watches:** same workflow, action `add-watch`, with `to` = `BKK`, and optionally `from`, `dates`, `nights`, `one_way`, or extras like `--adults 2 --interval 6 --budget 2500 --name Bangkok`.
7. **Check a search works:** action `try-search` with `from`, `to` and `dates` (stores nothing).

The hourly *Collect flight prices* workflow then does the rest. Scheduled workflows only run from the default branch, so they start once this is merged to `main`.

### Settings reference

All live in the single `preferences` row; every watch can override the ones marked ✱.

| Setting | Meaning | Starting value |
| --- | --- | --- |
| `default_origins` | Departure airports used when a watch has none | none, choose on first use |
| `departure_countries` | Countries whose airports you can depart from | `{MY}` |
| `adults` ✱ `children` ✱ `infants_in_seat` ✱ `infants_on_lap` ✱ | Travellers, priced as a group | 1 adult |
| `budget_myr` ✱ | Budget per trip in MYR, blank = flexible | flexible |
| `trip_nights_min` ✱ `trip_nights_max` ✱ | Trip length, blank = flexible | flexible |
| `flexible_nights_options` | Lengths tried when trip length is flexible | `{3,5,7}` |
| `window_start_days`, `window_end_days` | Rolling travel window when a watch has no dates | 14 to 120 days ahead |
| `check_interval_hours` ✱ | How often a watch is checked (6 or more) | 12 |
| `cabin` ✱, `max_stops` ✱ | Cabin class and stops | economy, any |
| `baggage` ✱, `checked_bags` ✱ | Carry-on only, or include checked bags (the value engine adds bag fees) | carry-on only |
| `searches_per_check`, `results_per_search`, `request_delay_seconds` | How much each check asks the source for | 6, 5, 3 s |
| `currency` | Currency prices are requested in | MYR |
| `score_weights` | Value engine weights (phase 2+) | 25 / 25 / 20 / 15 / 15 |

## Running the collector yourself

```bash
cd collector
pip install -e '.[dev]'
export SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=...
butler try --from KUL --to BKK --date 2027-03-10 --return 2027-03-15
butler settings set default_origins=KUL adults=2
butler watch add --to NRT --nights 5-7
butler run --dry-run
butler health
pytest            # unit tests, plus migration tests if Postgres is installed
```

## Costs and limits

- Supabase free tier and GitHub Actions cover phase 1. In a private repo the hourly wake-up uses about 720 to 900 of the 2,000 free Actions minutes a month; a public repo has no limit.
- GitHub may delay scheduled runs at busy times, and turns schedules off after 60 days without repository activity. Re-enable them from the Actions tab if that happens.
- fli is unofficial and can break when Google changes its pages. The version is pinned, failures are logged per search in `collector_runs.errors`, and each row keeps the raw payload. SerpApi is added as a fallback source in phase 2.
- fli can't currently add bag fees to prices, so every row is stored with `price_includes_bags = false` and what you asked for in `bags_wanted`, for the value engine to adjust.

## What's next

Phase 2 (flight radar): installable PWA shell, settings screen, watch list, price history chart, deterministic value engine (percentiles, Buy / Wait / Not enough data with confidence), Web Push alerts, SerpApi fallback.
