"""Fallback flight source: SerpApi's Google Flights API (https://serpapi.com/google-flights-api).

Paid beyond 250 searches a month, so it is only used when fli fails, only
when a SERPAPI_KEY secret is set, and at most `max_calls` times per run.
"""

from __future__ import annotations

import logging
import math
from datetime import date, datetime, timedelta, timezone
from typing import Any, Callable

import httpx

from butler_collector.models import SearchQuery, airlines_allowed
from butler_collector.sources.base import SourceError, base_observation, keep_choices
from butler_collector.sources.fli_source import verify_url

log = logging.getLogger(__name__)

_CLASS = {"economy": 1, "premium_economy": 2, "business": 3, "first": 4}
_STOPS = {"any": 0, "non_stop": 1, "one_stop": 2, "two_stops": 3}


def _ts(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return datetime.strptime(value, "%Y-%m-%d %H:%M").isoformat()
    except ValueError:
        return None


def to_observations(q: SearchQuery, data: dict[str, Any], url: str) -> list[dict[str, Any]]:
    options = (data.get("best_flights") or []) + (data.get("other_flights") or [])
    insights = data.get("price_insights") or {}
    rows = []
    for opt in options:
        price = opt.get("price")
        flights = opt.get("flights") or []
        if price is None or not flights:
            continue
        airlines: list[str] = []
        for f in flights:
            code = (f.get("flight_number") or "").split(" ")[0]
            if code and code not in airlines:
                airlines.append(code)
        # Before trimming, so airlines you ruled out don't use up the places.
        if not airlines_allowed(airlines, q.airlines_only, q.airlines_blocked):
            continue
        row = base_observation("serpapi", q)
        row.update(
            {
                "price": round(float(price), 2),
                "currency": q.currency,
                "price_includes_bags": False,
                "stops": max(0, len(flights) - 1),
                "duration_minutes": opt.get("total_duration"),
                "airlines": airlines,
                "flight_numbers": [(f.get("flight_number") or "").replace(" ", "") for f in flights],
                "depart_time": _ts((flights[0].get("departure_airport") or {}).get("time")),
                "arrive_time": _ts((flights[-1].get("arrival_airport") or {}).get("time")),
                "return_depart_time": None,
                "return_arrive_time": None,
                "self_transfer": False,
                "verify_url": url,
                "raw": {"option": opt, "price_insights": insights},
            }
        )
        rows.append(row)
    return keep_choices(rows, q.max_results)


class SerpApiSource:
    name = "serpapi"

    def __init__(self, api_key: str, client: httpx.Client | None = None):
        self.api_key = api_key
        self.client = client or httpx.Client(timeout=60)

    def search(self, q: SearchQuery) -> list[dict[str, Any]]:
        params = {
            "engine": "google_flights",
            "departure_id": q.origin,
            "arrival_id": q.destination,
            "outbound_date": q.depart_date.isoformat(),
            "type": 1 if q.return_date else 2,
            "currency": q.currency,
            "gl": "my",
            "hl": "en",
            "adults": q.passengers.adults,
            "children": q.passengers.children,
            "infants_in_seat": q.passengers.infants_in_seat,
            "infants_on_lap": q.passengers.infants_on_lap,
            "travel_class": _CLASS[q.cabin],
            "stops": _STOPS[q.max_stops],
            "api_key": self.api_key,
        }
        if q.return_date:
            params["return_date"] = q.return_date.isoformat()
        try:
            resp = self.client.get("https://serpapi.com/search.json", params=params)
            data = resp.json()
        except Exception as e:
            raise SourceError(f"SerpApi: {type(e).__name__}") from e
        if resp.status_code >= 400 or data.get("error"):
            raise SourceError(f"SerpApi: {data.get('error') or resp.status_code}")
        return to_observations(q, data, verify_url(q))


class FallbackSource:
    """Try the primary source; if it fails, try the fallback within a budget.

    SerpApi's free plan is 250 searches a month, so the fallback is spent
    carefully: no more a day than the month's remaining allowance spread over
    the days left. `begin_check` shares the day's allowance between the route
    checks due that day; searches outside a route check get at most one per
    route and `max_calls` per run. When a `store` is given the month's count is kept
    in app_config, so separate runs share one budget.

    After `trip_after` failures in a row the primary is skipped for the rest
    of the run: when Google has changed its page every fli search fails, and
    each failure costs seconds of retries.
    """

    def __init__(self, primary: Any, fallback: Any | None, max_calls: int = 3, store: Any = None,
                 monthly_limit: int = 240, trip_after: int = 3, today: Callable[[], date] | None = None):
        self.primary, self.fallback, self.max_calls = primary, fallback, max_calls
        self.name = primary.name
        self.fallback_calls = 0
        self.store, self.monthly_limit, self.trip_after = store, monthly_limit, trip_after
        self._today = today or (lambda: datetime.now(timezone.utc).date())
        self._routes: set[tuple[str, str]] = set()
        self._chosen: list[SearchQuery] | None = None
        self._fails_in_row = 0
        self._last_error: SourceError | None = None

    @property
    def primary_down(self) -> bool:
        return self._fails_in_row >= self.trip_after

    def begin_check(self, queries: list[SearchQuery], turn: int, checks_per_day: float) -> None:
        """Choose which of one route check's searches may use the fallback.

        The day's allowance is shared evenly between the checks expected that
        day (at least one each), spread over the travel window and starting at
        `turn`, so different dates are priced each time.
        """
        _, _, daily = self._allowance()
        n = len(queries)
        k = min(n, max(1, int(daily / max(checks_per_day, 1))))
        self._chosen = [queries[(turn + j * n // k) % n] for j in range(k)] if n else []

    def _may_fall_back(self, q: SearchQuery) -> bool:
        if self.fallback is None:
            return False
        if self._chosen is not None:
            return q in self._chosen
        return self.fallback_calls < self.max_calls and (q.origin, q.destination) not in self._routes

    def search(self, q: SearchQuery) -> list[dict[str, Any]]:
        if not self.primary_down:
            try:
                rows = self.primary.search(q)
                self._fails_in_row = 0
                return rows
            except SourceError as e:
                self._fails_in_row += 1
                self._last_error = e
                if self.primary_down:
                    log.warning("%s failed %d times in a row; skipping it for the rest of this run.",
                                self.primary.name, self._fails_in_row)
                err = e
        else:
            err = SourceError(f"{self.primary.name} skipped after repeated failures ({self._last_error})")
        if not self._may_fall_back(q):
            raise err
        if not self._take_budget():
            raise SourceError(f"{err} (SerpApi monthly allowance used up)") from err
        self.fallback_calls += 1
        self._routes.add((q.origin, q.destination))
        log.info("%s failed (%s); trying %s", self.primary.name, err, self.fallback.name)
        return self.fallback.search(q)

    def _allowance(self) -> tuple[int, int, int]:
        """(used this month, used today, limit for today)."""
        today = self._today()
        month = day = 0
        if self.store is not None:
            month_key, day_key = self._keys(today)
            try:
                got = self.store.get_config([month_key, day_key])
                month, day = int(got.get(month_key) or 0), int(got.get(day_key) or 0)
            except Exception as e:  # a counting problem must not stop the search
                log.warning("Could not read the SerpApi count: %s", e)
        next_month = (today.replace(day=28) + timedelta(days=4)).replace(day=1)
        days_left = (next_month - today).days
        # Spread what was left this morning over the rest of the month (today
        # included), but never more than twice an even share: SerpApi's own
        # month starts on the sign-up date, so a big month-end burst could eat
        # into the searches it counts for the next weeks.
        left = max(0, self.monthly_limit - month + day)
        return month, day, min(math.ceil(left / days_left), 2 * math.ceil(self.monthly_limit / 30))

    @staticmethod
    def _keys(today: date) -> tuple[str, str]:
        return f"serpapi_calls_{today:%Y-%m}", f"serpapi_calls_{today:%Y-%m-%d}"

    def _take_budget(self) -> bool:
        """Count one fallback search against the month, if the month allows it."""
        if self.store is None:
            return True
        month, day, daily = self._allowance()
        if month >= self.monthly_limit or day >= daily:
            log.info("SerpApi allowance: %d used this month, %d today (limit today %d); not used.", month, day, daily)
            return False
        month_key, day_key = self._keys(self._today())
        try:
            self.store.set_config(month_key, str(month + 1), secret=False)
            self.store.set_config(day_key, str(day + 1), secret=False)
        except Exception as e:
            log.warning("Could not save the SerpApi count: %s", e)
        return True

    def sellers(self, row: dict[str, Any]) -> dict[str, Any] | None:
        lookup = getattr(self.primary, "sellers", None)
        return lookup(row) if lookup else None
