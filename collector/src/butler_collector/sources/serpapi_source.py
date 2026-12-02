"""Fallback flight source: SerpApi's Google Flights API (https://serpapi.com/google-flights-api).

Paid beyond 250 searches a month, so it is only used when fli fails, only
when a SERPAPI_KEY secret is set, and at most `max_calls` times per run.
"""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Any

import httpx

from butler_collector.models import SearchQuery
from butler_collector.sources.base import SourceError, base_observation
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
    rows.sort(key=lambda r: r["price"])
    rows = rows[: q.max_results]
    for rank, row in enumerate(rows, start=1):
        row["rank_in_search"] = rank
    return rows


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
    """Try the primary source; if it fails, try the fallback a limited number of times."""

    def __init__(self, primary: Any, fallback: Any | None, max_calls: int = 3):
        self.primary, self.fallback, self.max_calls = primary, fallback, max_calls
        self.name = primary.name
        self.fallback_calls = 0

    def search(self, q: SearchQuery) -> list[dict[str, Any]]:
        try:
            return self.primary.search(q)
        except SourceError as e:
            if self.fallback is None or self.fallback_calls >= self.max_calls:
                raise
            self.fallback_calls += 1
            log.info("%s failed (%s); trying %s", self.primary.name, e, self.fallback.name)
            return self.fallback.search(q)

    def sellers(self, row: dict[str, Any]) -> dict[str, Any] | None:
        lookup = getattr(self.primary, "sellers", None)
        return lookup(row) if lookup else None
