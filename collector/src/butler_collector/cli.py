"""Command line for the collector. Until the app's settings screen (phase 2)
exists, this is how you choose airports, travellers and routes.

    butler run                      check watches that are due (used by the schedule)
    butler sync-airports            refresh departure airports from OurAirports
    butler airports                 list airports you can depart from
    butler settings show
    butler settings set default_origins=KUL,PEN adults=2 check_interval_hours=6
    butler watch add --to BKK [--from KUL,PEN] [--one-way] [--dates 2027-03-01..2027-03-31] [--nights 4-6]
    butler watch list | pause ID | resume ID | remove ID
    butler try --from KUL --to BKK --date 2027-03-10 [--return 2027-03-15]   one search, nothing stored
    butler try-hotels --city Bangkok --checkin 2027-01-12 --checkout 2027-01-16 [--adults 2]   nothing stored
    butler try-explore --from KUL --date 2027-03-10 [--nights 5] [--region asia]   one Explore search, nothing stored
    butler rescore [--days 30]      recompute scores after changing the rules
    butler push-test                send a test notification
    butler report [--days 30]       fares saved and alerts per route (read only)
    butler health                   runs per day, for the "a week without failing" check

Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment
(except `try` and `try-explore`).
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
from datetime import date, datetime, timezone
from typing import Any, Callable

from butler_collector.models import BAGGAGE, CABINS, MAX_STOPS, Passengers, SearchQuery

# --- value parsers for settings and watch fields ----------------------------


def _codes(v: str) -> list[str]:
    return [c.strip().upper() for c in v.split(",") if c.strip()]


def _int_list(v: str) -> list[int]:
    return [int(x) for x in v.split(",") if x.strip()]


def _nullable(fn: Callable[[str], Any]) -> Callable[[str], Any]:
    def parse(v: str) -> Any:
        return None if v.strip().lower() in ("", "null", "none", "flexible", "default") else fn(v)

    return parse


def _choice(options: tuple[str, ...]) -> Callable[[str], str]:
    def parse(v: str) -> str:
        if v not in options:
            raise ValueError(f"must be one of {', '.join(options)}")
        return v

    return parse


PREFERENCE_FIELDS: dict[str, Callable[[str], Any]] = {
    "default_origins": _codes,
    "departure_countries": _codes,
    "adults": int,
    "children": int,
    "infants_in_seat": int,
    "infants_on_lap": int,
    "budget_myr": _nullable(float),
    "trip_nights_min": _nullable(int),
    "trip_nights_max": _nullable(int),
    "flexible_nights_options": _int_list,
    "window_start_days": int,
    "window_end_days": int,
    "cabin": _choice(CABINS),
    "max_stops": _choice(MAX_STOPS),
    "baggage": _choice(BAGGAGE),
    "checked_bags": int,
    "check_interval_hours": int,
    "searches_per_check": int,
    "results_per_search": int,
    "request_delay_seconds": float,
    "currency": lambda v: v.strip().upper(),
    "score_weights": json.loads,
}


def parse_assignments(pairs: list[str], fields: dict[str, Callable[[str], Any]]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for pair in pairs:
        if "=" not in pair:
            raise SystemExit(f"Expected key=value, got '{pair}'")
        key, value = pair.split("=", 1)
        key = key.strip()
        if key not in fields:
            raise SystemExit(f"Unknown setting '{key}'. Known: {', '.join(sorted(fields))}")
        try:
            out[key] = fields[key](value)
        except ValueError as e:
            raise SystemExit(f"Bad value for {key}: {e}")
    return out


def parse_range(v: str | None, conv: Callable[[str], Any], sep: str) -> tuple[Any, Any]:
    if not v:
        return None, None
    if sep in v:
        a, b = v.split(sep, 1)
        return conv(a), conv(b)
    x = conv(v)
    return x, x


def watch_fields_from_args(a: argparse.Namespace) -> dict[str, Any]:
    fields: dict[str, Any] = {
        "destination_type": "airport",
        "destination": a.to.strip().upper(),
        "trip_type": "one_way" if a.one_way else "round_trip",
    }
    if a.name:
        fields["name"] = a.name
    if a.origins:
        fields["origins"] = _codes(a.origins)
    d1, d2 = parse_range(a.dates, date.fromisoformat, "..")
    if d1:
        fields["depart_from"], fields["depart_to"] = d1.isoformat(), d2.isoformat()
    n1, n2 = parse_range(a.nights, int, "-")
    if n1 is not None:
        fields["trip_nights_min"], fields["trip_nights_max"] = n1, n2
    for key in ("adults", "children", "infants_in_seat", "infants_on_lap", "checked_bags"):
        if getattr(a, key) is not None:
            fields[key] = getattr(a, key)
    if a.interval is not None:
        fields["check_interval_hours"] = a.interval
    if getattr(a, "target", None) is not None:
        fields["target_price_myr"] = a.target
    if a.cabin:
        fields["cabin"] = a.cabin
    if a.max_stops:
        fields["max_stops"] = a.max_stops
    if a.baggage:
        fields["baggage"] = a.baggage
    if a.budget is not None:
        fields["budget_myr"] = a.budget
    return fields


# --- commands ----------------------------------------------------------------


def _store():
    from butler_collector.store import SupabaseStore

    return SupabaseStore.from_env()


def _print(obj: Any) -> None:
    print(json.dumps(obj, indent=2, default=str, ensure_ascii=False))


def _source(store: Any = None):
    import os

    from butler_collector.sources import FliSource
    from butler_collector.sources.serpapi_source import FallbackSource, SerpApiSource

    key = os.environ.get("SERPAPI_KEY")
    limit = int(os.environ.get("SERPAPI_MONTHLY_LIMIT") or 240)
    return FallbackSource(FliSource(), SerpApiSource(key) if key else None, store=store, monthly_limit=limit)


def explore(store: Any, source: Any) -> None:
    from butler_collector.explore import process_explore_requests

    try:
        process_explore_requests(store, source)
    except Exception as e:  # never let explore problems stop price collection
        logging.getLogger(__name__).exception("Explore requests failed: %s", e)


def hotels(store: Any, a: argparse.Namespace, pusher: Any) -> None:
    from butler_collector.hotels import GoogleHotelsSource, run_hotels

    try:
        got = run_hotels(store, GoogleHotelsSource(), trigger=a.trigger, pusher=pusher, dry_run=a.dry_run)
        if got:
            _print({"hotels": {k: got[k] for k in ("checked", "failed", "stored", "alerts")}})
    except Exception as e:  # never let hotel problems hide the flight results
        logging.getLogger(__name__).exception("Hotel checks failed: %s", e)


def cmd_try_hotels(a: argparse.Namespace) -> int:
    from butler_collector.hotels import GoogleHotelsSource
    from butler_collector.sources import SourceError

    src = GoogleHotelsSource()
    checkin, checkout = date.fromisoformat(a.checkin), date.fromisoformat(a.checkout)
    try:
        found = sorted(src.search(a.city, checkin, checkout, a.adults), key=lambda h: h["price_total"])
    except SourceError as e:
        print(f"Hotel search failed: {e}", file=sys.stderr)
        return 1
    for h in found[: a.results]:
        print(f"{h['price_total']:>9.2f} {h['currency']} total ({h['price_nightly']} nightly)  {h['hotel_name']}  "
              f"{h['stars'] or '-'}*  {h['rating'] or '-'} ({h['reviews'] or 0})  {h['deal'] or ''}")
    print(f"{len(found)} hotels with a price.")
    if found and found[0].get("page_url"):
        print(f"Sellers for {found[0]['hotel_name']}:")
        try:
            for s in src.sellers(found[0]["page_url"])[:6]:
                print(f"   {s['price']:>9.2f} {s['currency']}  {s['name']}{' (hotel)' if s['is_hotel'] else ''}")
        except SourceError as e:
            print(f"   lookup failed: {e}")
    return 0


def cmd_run(a: argparse.Namespace) -> int:
    from butler_collector.push import WebPusher, ensure_keys
    from butler_collector.runner import run_once

    import os
    import time

    store = _store()
    source = _source(None if a.dry_run else store)
    if not a.dry_run:
        ensure_keys(store)  # so the app can offer notifications from day one
        repo = os.environ.get("GITHUB_REPOSITORY")
        if repo:  # lets the app's "Check now" button start this workflow
            store.set_config("github_repo", repo, secret=False)
        explore(store, source)
    stats = None
    started = time.monotonic()
    budget = a.max_minutes * 60 if a.max_minutes else None
    # A route saved while this run was busy is searched before it ends, so a
    # new route never waits for the next scheduled check. Each pass only takes
    # routes that are due, and a checked route is not due again for hours.
    for _ in range(1 if a.dry_run else 4):
        left = None if budget is None else budget - (time.monotonic() - started)
        if left is not None and left < 60:
            break
        more = run_once(
            store,
            source,
            pusher=None if a.dry_run else WebPusher(store),
            trigger=a.trigger,
            max_watches=a.max_watches,
            deadline_seconds=left,
            dry_run=a.dry_run,
        )
        if more is None:
            break
        stats = more if stats is None else stats.merge(more)
    if not a.dry_run:
        explore(store, source)  # anything asked for while this run was busy
    hotels(store, a, None if a.dry_run else WebPusher(store))
    if stats is None:
        return 0
    _print(
        {
            "status": stats.status,
            "watches_checked": stats.watches_checked,
            "searches": stats.searches_attempted,
            "failed": stats.searches_failed,
            "observations": stats.observations_written,
            "scored": stats.scored,
            "alerts": stats.alerts,
            "errors": stats.errors[:10],
        }
    )
    return 1 if stats.status == "failed" else 0


def cmd_sync_airports(a: argparse.Namespace) -> int:
    from butler_collector.airports import add_zh_names, fetch_airports_csv, parse_airports

    store = _store()
    countries = a.countries and _codes(a.countries) or store.get_preferences()["departure_countries"]
    rows = parse_airports(fetch_airports_csv(), countries, destinations=True)
    zh = add_zh_names(rows)
    try:
        n = store.upsert_airports(rows)
    except Exception:
        if not zh:
            raise
        # The database update that adds the Chinese name columns hasn't run yet.
        for r in rows:
            for k in ("name_zh_hans", "name_zh_hant", "city_zh_hans", "city_zh_hant"):
                r.pop(k, None)
        n = store.upsert_airports(rows)
        zh = 0
    home = [r for r in rows if r["country_code"] in countries]
    scheduled = sum(1 for r in home if r["scheduled_service"])
    print(
        f"Synced {n} airports: {len(home)} in {', '.join(countries)} ({scheduled} with scheduled flights), "
        f"the rest as destinations. {zh} have Chinese names from Wikidata."
    )
    return 0


def cmd_airports(a: argparse.Namespace) -> int:
    store = _store()
    prefs = store.get_preferences()
    for ap in store.departure_airports(prefs["departure_countries"]):
        print(f"{ap['iata_code']}  {ap['country_code']}  {ap['name']} ({ap.get('municipality') or ''})")
    return 0


def cmd_settings(a: argparse.Namespace) -> int:
    store = _store()
    if a.action == "show":
        _print(store.get_preferences())
        return 0
    fields = parse_assignments(a.pairs, PREFERENCE_FIELDS)
    if "default_origins" in fields:
        prefs = store.get_preferences()
        countries = fields.get("departure_countries") or prefs["departure_countries"]
        known = {x["iata_code"] for x in store.departure_airports(countries)}
        bad = [c for c in fields["default_origins"] if c not in known]
        if bad:
            raise SystemExit(
                f"{', '.join(bad)} not in your departure airports. Run `butler airports` to see choices."
            )
    _print(store.update_preferences(fields))
    return 0


def cmd_watch(a: argparse.Namespace) -> int:
    store = _store()
    if a.action == "add":
        fields = watch_fields_from_args(a)
        _print(store.create_watch(fields))
        return 0
    if a.action == "list":
        for w in store.list_watches():
            origins = ",".join(w.get("origins") or []) or "(default)"
            state = "active" if w["active"] else "paused"
            print(
                f"{w['id']}  {state:6}  {origins}->{w.get('destination')}  {w['trip_type']}  "
                f"next {w['next_check_at']}  last {w.get('last_status') or '-'}  {w.get('name') or ''}"
            )
        return 0
    if a.action in ("pause", "resume"):
        fields: dict[str, Any] = {"active": a.action == "resume"}
        if a.action == "resume":
            fields["next_check_at"] = datetime.now(timezone.utc).isoformat()
        store.update_watch(a.id, fields)
        print(f"Watch {a.id} {a.action}d.")
        return 0
    if a.action == "remove":
        store.delete_watch(a.id)
        print(f"Watch {a.id} removed. Its stored prices are kept.")
        return 0
    return 2


def cmd_try(a: argparse.Namespace) -> int:
    from butler_collector.sources import FliSource, SourceError

    q = SearchQuery(
        origin=a.origin.upper(),
        destination=a.to.upper(),
        trip_type="round_trip" if a.return_date else "one_way",
        depart_date=date.fromisoformat(a.date),
        return_date=date.fromisoformat(a.return_date) if a.return_date else None,
        passengers=Passengers(a.adults, a.children, 0, 0),
        cabin=a.cabin or "economy",
        max_stops=a.max_stops or "any",
        baggage="carry_on",
        checked_bags=0,
        currency=a.currency,
        max_results=a.results,
    )
    source = FliSource()
    try:
        rows = source.search(q)
    except SourceError as e:
        print(f"Search failed: {e}", file=sys.stderr)
        return 1
    for r in rows:
        print(
            f"{r['rank_in_search']}. {r['price']:>9.2f} {r['currency']}  {', '.join(r.get('airline_names') or r['airlines'])}  "
            f"{r['stops']} stop(s)  {r['duration_minutes']} min  departs {r['depart_time']}"
        )
    if rows:
        print(f"Verify: {rows[0]['verify_url']}")
        print(f"All sellers: {rows[0].get('booking_url')}")
        try:
            sold = source.sellers(rows[0])
        except SourceError as e:
            sold = None
            print(f"Sellers lookup failed: {e}")
        for x in (sold or {}).get("sellers", []):
            print(f"   {x['price']:>9.2f} {x['currency'] or ''}  {x['name']}{' (airline)' if x['is_airline'] else ''}  {x['url']}")
    else:
        print("No fares returned.")
    return 0


def cmd_try_calendar(a: argparse.Namespace) -> int:
    """Two SerpApi searches: the price calendar, then its cheapest date. Stores nothing."""
    import os
    from dataclasses import replace

    from butler_collector.sources import SourceError
    from butler_collector.sources.serpapi_source import SerpApiSource

    start, end = date.fromisoformat(a.start), date.fromisoformat(a.end)
    q = SearchQuery(
        origin=a.origin.upper(), destination=a.to.upper(), trip_type="round_trip" if a.nights else "one_way",
        depart_date=start, return_date=None, passengers=Passengers(a.adults), cabin="economy", max_stops=a.max_stops,
        baggage="carry_on", checked_bags=0, currency="MYR", max_results=5,
        airlines_only=(), airlines_blocked=tuple(_codes(a.exclude or "")),
    )
    src = SerpApiSource(os.environ.get("SERPAPI_KEY", ""))
    try:
        prices = src.calendar(q, start, end, a.nights)
        print(f"{len(prices)} dates with a price.")
        for p, leave, back in prices[:15]:
            print(f"{p:>8.0f} MYR  {leave}..{back or ''}")
        if prices:
            _, leave, back = prices[0]
            for r in src.search(replace(q, depart_date=leave, return_date=back)):
                print(f"  {r['price']:>8.0f} {r['currency']}  {'/'.join(r['airlines'])}  {r['stops']} stop(s)  {leave}..{back or ''}")
    except SourceError as e:
        print(f"Search failed: {e}", file=sys.stderr)
        return 1
    return 0


def cmd_try_explore(a: argparse.Namespace) -> int:
    from butler_collector.explore import REGIONS, fli_explore
    from butler_collector.sources import SourceError

    region = (a.region or "anywhere").lower()
    if region not in REGIONS:
        print(f"Region must be one of: {', '.join(REGIONS)}", file=sys.stderr)
        return 2
    try:
        found = fli_explore(a.origin.upper(), date.fromisoformat(a.date), a.nights, Passengers(a.adults), region, {})
    except SourceError as e:
        print(f"Explore failed: {e}", file=sys.stderr)
        return 1
    found = sorted((d for d in found if d.get("price") is not None), key=lambda d: float(d["price"]))
    for d in found[: a.results]:
        print(f"{float(d['price']):>9.2f} {d.get('currency') or 'MYR'}  {d.get('destination_airport') or '?':<4} "
              f"{d.get('name')}, {d.get('country') or ''}  {d.get('airline_name') or d.get('airline') or ''}")
    print(f"{len(found)} destinations with a price.")
    return 0


def cmd_rescore(a: argparse.Namespace) -> int:
    """Recompute scores for recent observations with the current rules."""
    from datetime import timedelta

    from butler_collector.engine import comparable_key, month_bounds, score_observation

    store = _store()
    prefs = store.get_preferences()
    now = datetime.now(timezone.utc)
    obs = store.recent_observations(now - timedelta(days=a.days), 20000)
    budgets = {w["id"]: w.get("budget_myr") for w in store.list_watches()}
    since = now - timedelta(days=int(prefs["history_days"]))
    cache: dict = {}
    rows = []
    for o in obs:
        key = comparable_key(o)
        if key not in cache:
            start, end = month_bounds(date.fromisoformat(str(o["depart_date"])[:10]))
            cache[key] = store.comparable_observations(o, start, end, since)
        budget = budgets.get(o.get("watch_id"))
        budget = budget if budget is not None else prefs.get("budget_myr")
        rows.append(score_observation(o, cache[key], prefs, float(budget) if budget is not None else None).row())
    for i in range(0, len(rows), 500):
        store.upsert_scores(rows[i : i + 500])
    print(f"Rescored {len(rows)} observations from the last {a.days} days.")
    return 0


def cmd_push_test(a: argparse.Namespace) -> int:
    from butler_collector.push import WebPusher

    n = WebPusher(_store()).send({"title": "Trip Butler", "body": "Test notification: alerts reach this phone.", "url": None})
    print(f"Sent to {n} device(s).")
    return 0 if n else 1


def cmd_report(a: argparse.Namespace) -> int:
    """What price watching has saved for each route. Reads only."""
    from collections import defaultdict
    from datetime import timedelta

    store = _store()
    now = datetime.now(timezone.utc)
    today = now.date()
    used = store.get_config([f"serpapi_calls_{today:%Y-%m}", f"serpapi_calls_{today:%Y-%m-%d}"])
    print(f"SerpApi searches used: {used}")
    print(f"Devices that get notifications: {len(store.push_subscriptions())}")
    for w in store.list_watches():
        mine = store.watch_observations(w["id"], now - timedelta(days=a.days))
        print(f"\n{w.get('name') or w['id'][:8]}: {w.get('origins') or '(default)'} to {w.get('destination')}, "
              f"{'active' if w['active'] else 'paused'}, leave {w.get('depart_from')}..{w.get('depart_to')}, "
              f"nights {w.get('trip_nights_min')}-{w.get('trip_nights_max')}, adults {w.get('adults')}, "
              f"budget {w.get('budget_myr')}, target {w.get('target_price_myr')}, "
              f"airlines only {w.get('airlines_only')} blocked {w.get('airlines_blocked')}, "
              f"check {w.get('search_cursor')}")
        last = store.last_alert(w["id"])
        print(f"  last alert: {last['created_at'][:16] + ' ' + last['title'] if last else 'none'}")
        if not mine:
            print("  no fares saved")
            continue
        by_day: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for o in mine:
            by_day[o["observed_at"][:10]].append(o)
        for d, rows in sorted(by_day.items()):
            best = min(rows, key=lambda o: float(o["price"]))
            print(f"  {d}: {len(rows):>3} fares, {len({(o['depart_date'], o['return_date']) for o in rows}):>2} date pairs, "
                  f"cheapest {float(best['price']):.0f} {best['currency']} for {best['adults']} adult(s) "
                  f"{best['depart_date']}..{best['return_date']} {'/'.join(best.get('airlines') or [])} [{best['source']}]")
        print("  cheapest per travel dates, last 14 days:")
        recent: dict[tuple, dict[str, Any]] = {}
        for o in mine:
            if o["observed_at"][:10] < (today - timedelta(days=14)).isoformat():
                continue
            key = (o["depart_date"], o["return_date"], o["adults"])
            if key not in recent or float(o["price"]) < float(recent[key]["price"]):
                recent[key] = o
        for o in sorted(recent.values(), key=lambda o: float(o["price"]))[:25]:
            usual = ((o.get("raw") or {}).get("price_insights") or {})
            print(f"    {float(o['price']):>7.0f} {o['currency']} {o['depart_date']}..{o['return_date']} x{o['adults']} "
                  f"{'/'.join(o.get('airlines') or [])} {o['stops']} stop(s), seen {o['observed_at'][:16]}, "
                  f"usual {usual.get('typical_price_range')} now lowest {usual.get('lowest_price')}")
    return 0


def cmd_health(a: argparse.Namespace) -> int:
    rows = _store().daily_health(a.days)
    for r in rows:
        print(
            f"{r['day_myt']}  runs {r['runs']:>3}  ok {r['ok_runs']:>3}  partial {r['partial_runs']:>3}  "
            f"failed {r['failed_runs']:>3}  searches {r['searches'] or 0:>4}  fares {r['observations'] or 0:>5}"
        )
    return 0


def _add_watch_options(p: argparse.ArgumentParser) -> None:
    p.add_argument("--to", required=True, help="Destination airport code, e.g. BKK")
    p.add_argument("--from", dest="origins", help="Departure airports, comma separated. Default: your settings")
    p.add_argument("--one-way", action="store_true")
    p.add_argument("--dates", help="Departure window YYYY-MM-DD..YYYY-MM-DD. Default: rolling window from settings")
    p.add_argument("--nights", help="Trip length, e.g. 5 or 4-7. Default: settings")
    p.add_argument("--adults", type=int)
    p.add_argument("--children", type=int)
    p.add_argument("--infants-in-seat", dest="infants_in_seat", type=int)
    p.add_argument("--infants-on-lap", dest="infants_on_lap", type=int)
    p.add_argument("--cabin", choices=CABINS)
    p.add_argument("--max-stops", dest="max_stops", choices=MAX_STOPS)
    p.add_argument("--baggage", choices=BAGGAGE)
    p.add_argument("--checked-bags", dest="checked_bags", type=int)
    p.add_argument("--interval", type=int, help="Check interval in hours (3 or more)")
    p.add_argument("--target", type=float, help="Alert as soon as a fare is at or under this many RM")
    p.add_argument("--budget", type=float, help="Budget in MYR for this watch")
    p.add_argument("--name")


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="butler", description="Trip Butler flight collector")
    p.add_argument("-v", "--verbose", action="store_true")
    sub = p.add_subparsers(dest="cmd", required=True)

    r = sub.add_parser("run", help="Check watches that are due")
    r.add_argument("--trigger", default="manual")
    r.add_argument("--max-watches", type=int, default=50)
    r.add_argument("--max-minutes", type=float, default=None)
    r.add_argument("--dry-run", action="store_true", help="Search but store nothing")
    r.set_defaults(fn=cmd_run)

    s = sub.add_parser("sync-airports", help="Refresh departure airports from OurAirports")
    s.add_argument("--countries", help="Override, e.g. MY,SG. Default: preferences.departure_countries")
    s.set_defaults(fn=cmd_sync_airports)

    sub.add_parser("airports", help="List departure airports").set_defaults(fn=cmd_airports)

    st = sub.add_parser("settings", help="Show or change your default settings")
    st.add_argument("action", choices=["show", "set"])
    st.add_argument("pairs", nargs="*", help="key=value pairs for `set`")
    st.set_defaults(fn=cmd_settings)

    w = sub.add_parser("watch", help="Manage watched routes")
    wsub = w.add_subparsers(dest="action", required=True)
    _add_watch_options(wsub.add_parser("add"))
    wsub.add_parser("list")
    for action in ("pause", "resume", "remove"):
        wsub.add_parser(action).add_argument("id")
    w.set_defaults(fn=cmd_watch)

    t = sub.add_parser("try", help="Run one search and print it (stores nothing)")
    t.add_argument("--from", dest="origin", required=True)
    t.add_argument("--to", required=True)
    t.add_argument("--date", required=True)
    t.add_argument("--return", dest="return_date")
    t.add_argument("--adults", type=int, default=1)
    t.add_argument("--children", type=int, default=0)
    t.add_argument("--cabin", choices=CABINS)
    t.add_argument("--max-stops", dest="max_stops", choices=MAX_STOPS)
    t.add_argument("--currency", default="MYR")
    t.add_argument("--results", type=int, default=5)
    t.set_defaults(fn=cmd_try)

    th = sub.add_parser("try-hotels", help="Run one hotel search and print it (stores nothing)")
    th.add_argument("--city", required=True)
    th.add_argument("--checkin", required=True)
    th.add_argument("--checkout", required=True)
    th.add_argument("--adults", type=int, default=2)
    th.add_argument("--results", type=int, default=12)
    th.set_defaults(fn=cmd_try_hotels)

    te = sub.add_parser("try-explore", help="Run one Explore search and print it (stores nothing)")
    te.add_argument("--from", dest="origin", required=True)
    te.add_argument("--date", required=True)
    te.add_argument("--nights", type=int, help="Trip length; leave out for one way")
    te.add_argument("--region", default="anywhere")
    te.add_argument("--adults", type=int, default=1)
    te.add_argument("--results", type=int, default=15)
    te.set_defaults(fn=cmd_try_explore)

    tc = sub.add_parser("try-calendar", help="Price calendar for a travel window, then its cheapest date (stores nothing)")
    tc.add_argument("--from", dest="origin", required=True)
    tc.add_argument("--to", required=True)
    tc.add_argument("--start", required=True)
    tc.add_argument("--end", required=True)
    tc.add_argument("--nights", type=int, help="Trip length; leave out for one way")
    tc.add_argument("--adults", type=int, default=1)
    tc.add_argument("--max-stops", dest="max_stops", choices=MAX_STOPS, default="one_stop")
    tc.add_argument("--exclude", help="Airline codes to leave out, comma separated")
    tc.set_defaults(fn=cmd_try_calendar)

    rs = sub.add_parser("rescore", help="Recompute scores with the current rules")
    rs.add_argument("--days", type=int, default=30)
    rs.set_defaults(fn=cmd_rescore)

    sub.add_parser("push-test", help="Send a test notification to your phone").set_defaults(fn=cmd_push_test)

    rp = sub.add_parser("report", help="Fares saved and alerts per route (reads only)")
    rp.add_argument("--days", type=int, default=30)
    rp.set_defaults(fn=cmd_report)

    h = sub.add_parser("health", help="Runs per day")
    h.add_argument("--days", type=int, default=14)
    h.set_defaults(fn=cmd_health)
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    from butler_collector.store import StoreError

    try:
        return int(args.fn(args) or 0)
    except StoreError as e:
        print(f"Database error: {e}", file=sys.stderr)
        return 1
