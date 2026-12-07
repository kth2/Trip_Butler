"""Opportunity-first search: "where can RM X take me on these dates?"

For each pending explore request:
  1. Fill blanks from preferences (origins, travellers) without guessing.
  2. Ask Google Flights Explore (via fli) for the cheapest destinations, for a
     few departure date / trip length combinations spread across the window.
     Each answer is stored raw in explore_results.
  3. Take the cheapest destination candidates within budget and confirm each
     with a normal flight search for those exact dates. The confirmed fare is
     stored in flight_observations like any other price and linked back.

Explore prices are Google's own cached quotes, so the app shows a destination
as "confirmed" only once step 3 found a bookable fare.
"""

from __future__ import annotations

import logging
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from typing import Any, Callable

from butler_collector.models import Passengers, SearchQuery, airline_rules, parse_date
from butler_collector.planner import spread_pick
from butler_collector.sources.base import SourceError
from butler_collector.runner import add_sellers, keep_allowed
from butler_collector.sources.fli_source import fli_airlines, strip_private

log = logging.getLogger(__name__)

REGIONS = {
    "anywhere": "ANYWHERE",
    "asia": "ASIA",
    "europe": "EUROPE",
    "oceania": "OCEANIA",
    "africa": "AFRICA",
    "north_america": "NORTH_AMERICA",
    "south_america": "SOUTH_AMERICA",
}


class ExploreConfigError(ValueError):
    pass


def resolve_request(req: dict[str, Any], prefs: dict[str, Any], eligible: set[str], today: date) -> dict[str, Any]:
    origins = [o.upper() for o in (req.get("origins") or prefs.get("default_origins") or [])]
    if not origins:
        raise ExploreConfigError("No departure airport chosen. Pick one in Settings or on the search.")
    bad = [o for o in origins if eligible and o not in eligible]
    if bad:
        raise ExploreConfigError(f"{', '.join(bad)} is not one of your departure airports.")
    pick = lambda k: req.get(k) if req.get(k) is not None else prefs.get(k)  # noqa: E731
    pax = Passengers(int(pick("adults") or 0), int(pick("children") or 0),
                     int(pick("infants_in_seat") or 0), int(pick("infants_on_lap") or 0))
    if not 1 <= pax.total <= 9 or pax.infants_on_lap > pax.adults:
        raise ExploreConfigError("Travellers must add up to 1 to 9, with an adult for each lap infant.")
    start = max(parse_date(req["depart_from"]), today + timedelta(days=1))
    end = parse_date(req["depart_to"])
    if end < start:
        raise ExploreConfigError("Those dates have passed.")
    if req.get("one_way"):
        nights: list[int | None] = [None]
    else:
        nmin = req.get("nights_min") if req.get("nights_min") is not None else prefs.get("trip_nights_min")
        nmax = req.get("nights_max") if req.get("nights_max") is not None else prefs.get("trip_nights_max")
        if nmin is None and nmax is None:
            opts = [int(n) for n in (prefs.get("flexible_nights_options") or []) if 1 <= int(n) <= 23]
        else:
            lo, hi = int(nmin if nmin is not None else nmax), int(nmax if nmax is not None else nmin)
            opts = list(range(max(1, lo), min(23, hi) + 1))
        if not opts:
            raise ExploreConfigError("Pick a trip length between 1 and 23 nights.")
        nights = opts
    budget = req.get("budget_myr") if req.get("budget_myr") is not None else prefs.get("budget_myr")
    return {
        "origins": origins,
        "passengers": pax,
        "dates": [start + timedelta(days=i) for i in range((end - start).days + 1)],
        "nights": nights,
        "budget": float(budget) if budget is not None else None,
        "region": req.get("region") or "anywhere",
    }


def plan_explore(r: dict[str, Any], budget_searches: int) -> list[tuple[str, date, int | None]]:
    combos = [(d, n) for d in r["dates"] for n in r["nights"]]
    per_origin = max(1, budget_searches // len(r["origins"]))
    picks = spread_pick(len(combos), per_origin, 0)
    return [(o, combos[i][0], combos[i][1]) for i in picks for o in r["origins"]]


def fli_explore(origin: str, depart: date, nights: int | None, pax: Passengers, region: str, prefs: dict[str, Any]) -> list[dict[str, Any]]:
    """One Explore request. Returns raw destination dicts."""
    from fli.models import Airport, ExploreRegion, ExploreSearchFilters, MaxStops, PassengerInfo, SeatType, TripType
    from fli.search import SearchExplore

    only, blocked = airline_rules(None, prefs)
    stops = {"any": "ANY", "non_stop": "NON_STOP", "one_stop": "ONE_STOP_OR_FEWER", "two_stops": "TWO_OR_FEWER_STOPS"}
    try:
        filters = ExploreSearchFilters(
            trip_type=TripType.ROUND_TRIP if nights else TripType.ONE_WAY,
            passenger_info=PassengerInfo(adults=pax.adults, children=pax.children,
                                         infants_in_seat=pax.infants_in_seat, infants_on_lap=pax.infants_on_lap),
            origin=Airport[origin],
            destination=ExploreRegion[REGIONS[region]],
            departure_date=depart.isoformat(),
            stops=MaxStops[stops[prefs.get("max_stops") or "any"]],
            seat_type=SeatType[(prefs.get("cabin") or "economy").upper()],
            trip_length_window=[4, 23, nights, nights] if nights else None,
            airlines=fli_airlines(only) or None,
            airlines_exclude=fli_airlines(blocked) or None,
        )
        result = SearchExplore().search(filters, currency=prefs.get("currency") or "MYR", country="MY")
    except Exception as e:
        raise SourceError(f"{type(e).__name__}: {e}") from e
    return [d.model_dump(mode="json") for d in result.destinations]


def to_result_rows(request_id: str, origin: str, depart: date, nights: int | None, found: list[dict[str, Any]], currency: str) -> list[dict[str, Any]]:
    now = datetime.now(timezone.utc).isoformat()
    rows = []
    for d in found:
        if d.get("price") is None:
            continue
        rows.append({
            "request_id": request_id,
            "observed_at": now,
            "origin": origin,
            "destination_airport": (d.get("destination_airport") or None),
            "destination_name": d.get("name") or d.get("destination_airport") or "?",
            "country": d.get("country"),
            "depart_date": depart.isoformat(),
            "return_date": (depart + timedelta(days=nights)).isoformat() if nights else None,
            "price": round(float(d["price"]), 2),
            "currency": (d.get("currency") or currency).upper(),
            "airline": d.get("airline_name") or d.get("airline"),
            "stops": d.get("stops"),
            "duration_minutes": d.get("duration_minutes"),
            "image_url": d.get("thumbnail_url") or d.get("hero_image_url"),
            "latitude": d.get("latitude"),
            "longitude": d.get("longitude"),
            "raw": d,
        })
    return rows


def pick_to_confirm(rows: list[dict[str, Any]], budget: float | None, top: int) -> list[dict[str, Any]]:
    """Cheapest row per destination airport, within budget, cheapest first."""
    best: dict[str, dict[str, Any]] = {}
    for r in rows:
        code = r.get("destination_airport")
        if not code or r.get("price") is None:
            continue
        if budget is not None and float(r["price"]) > budget:
            continue
        if code not in best or float(r["price"]) < float(best[code]["price"]):
            best[code] = r
    return sorted(best.values(), key=lambda r: float(r["price"]))[:top]


def process_explore_requests(
    store: Any,
    source: Any,
    *,
    explorer: Callable[..., list[dict[str, Any]]] = fli_explore,
    now: datetime | None = None,
    sleep: Callable[[float], None] = time.sleep,
    max_requests: int = 3,
    workers: int = 3,
) -> int:
    """Handle pending explore requests. Returns how many were processed.

    Someone is waiting in the app, so up to `workers` searches run side by
    side (each request still makes only a handful of searches in total).
    """
    now = now or datetime.now(timezone.utc)
    pending = store.pending_explore_requests(max_requests)
    if not pending:
        return 0
    prefs = store.get_preferences()
    eligible = {a["iata_code"] for a in store.departure_airports(list(prefs.get("departure_countries") or []))}
    today = (now + timedelta(hours=8)).date()
    currency = prefs.get("currency") or "MYR"
    only, blocked = airline_rules(None, prefs)

    for req in pending:
        rid = str(req["id"])
        store.update_explore_request(rid, {"status": "running", "started_at": now.isoformat()})
        try:
            r = resolve_request(req, prefs, eligible, today)
        except ExploreConfigError as e:
            store.update_explore_request(rid, {"status": "failed", "error": str(e), "finished_at": now.isoformat()})
            continue

        plan = plan_explore(r, int(prefs.get("explore_searches_per_request") or 6))
        searches = len(plan)
        failures: list[str] = []
        all_rows: list[dict[str, Any]] = []

        def one(job: tuple[str, date, int | None]) -> tuple[tuple[str, date, int | None], list[dict[str, Any]] | str]:
            origin, depart, nights = job
            try:
                return job, explorer(origin, depart, nights, r["passengers"], r["region"], prefs)
            except SourceError as e:
                log.warning("Explore %s %s failed: %s", origin, depart, e)
                return job, str(e)

        with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
            for (origin, depart, nights), found in pool.map(one, plan):
                if isinstance(found, str):
                    failures.append(found)
                    continue
                all_rows.extend(store.insert_explore_results(to_result_rows(rid, origin, depart, nights, found, currency)))

        # Confirm the cheapest candidates with a real flight search.
        def confirm(cand: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]] | str]:
            q = SearchQuery(
                origin=cand["origin"], destination=cand["destination_airport"],
                trip_type="round_trip" if cand.get("return_date") else "one_way",
                depart_date=parse_date(cand["depart_date"]), return_date=parse_date(cand.get("return_date")),
                passengers=r["passengers"], cabin=prefs.get("cabin") or "economy",
                max_stops=prefs.get("max_stops") or "any", baggage=prefs.get("baggage") or "carry_on",
                checked_bags=int(prefs.get("checked_bags") or 0), currency=currency, max_results=1,
                airlines_only=only, airlines_blocked=blocked,
            )
            try:
                fares = source.search(q)
            except SourceError as e:
                return cand, str(e)
            fares = keep_allowed(fares, only, blocked)
            add_sellers(source, fares[:1])
            return cand, strip_private(fares)

        picks = pick_to_confirm(all_rows, r["budget"], int(prefs.get("explore_confirm_top") or 0))
        with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
            for cand, fares in pool.map(confirm, picks):
                if isinstance(fares, str):
                    store.update_explore_result(cand["id"], {"confirm_error": fares[:300]})
                    continue
                if not fares:
                    store.update_explore_result(cand["id"], {"confirm_error": "No bookable fare found for these dates."})
                    continue
                saved = store.insert_observations([{**fares[0], "watch_id": None, "run_id": None}])
                store.update_explore_result(cand["id"], {
                    "confirmed_observation_id": saved[0]["id"] if saved else None,
                    "confirmed_price": fares[0]["price"],
                    "confirmed_at": datetime.now(timezone.utc).isoformat(),
                })

        destinations = len({x.get("destination_airport") or x["destination_name"] for x in all_rows})
        status = "failed" if searches and len(failures) == searches else "done"
        store.update_explore_request(rid, {
            "status": status,
            "error": failures[0][:300] if status == "failed" else None,
            "finished_at": datetime.now(timezone.utc).isoformat(),
            "searches": searches,
            "destinations": destinations,
        })
        log.info("Explore request %s: %d searches, %d destinations, %s", rid, searches, destinations, status)
    return len(pending)
