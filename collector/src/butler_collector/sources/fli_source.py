"""Flight source backed by fli (Google Flights, MIT): https://github.com/punitarani/fli

fli is unofficial. Keep the request rate low (the plan says every 6 to 12
hours per route) and expect it to break when Google changes its pages; the
pinned version in pyproject.toml and the raw payload kept on each row make
that recoverable.
"""

from __future__ import annotations

import logging
from typing import Any

from butler_collector.models import SearchQuery
from butler_collector.sources.base import SourceError, base_observation

log = logging.getLogger(__name__)

_CABIN = {
    "economy": "ECONOMY",
    "premium_economy": "PREMIUM_ECONOMY",
    "business": "BUSINESS",
    "first": "FIRST",
}
_STOPS = {
    "any": "ANY",
    "non_stop": "NON_STOP",
    "one_stop": "ONE_STOP_OR_FEWER",
    "two_stops": "TWO_OR_FEWER_STOPS",
}


def _code(obj: Any) -> str | None:
    """IATA code from a fli Airport/Airline enum (member name), or a plain string."""
    if obj is None:
        return None
    name = getattr(obj, "name", None)
    if isinstance(name, str):
        return name.lstrip("_")
    return str(obj)


def _iso(dt: Any) -> str | None:
    return dt.isoformat() if dt is not None else None


def verify_url(q: SearchQuery) -> str:
    from fli.core.links import google_flights_url

    return google_flights_url(
        q.origin,
        q.destination,
        q.depart_date.isoformat(),
        q.return_date.isoformat() if q.return_date else None,
        currency=q.currency,
        country="MY",
    )


def build_filters(q: SearchQuery):
    """Translate a SearchQuery into fli's FlightSearchFilters."""
    from fli.models import (
        Airport,
        FlightSearchFilters,
        FlightSegment,
        MaxStops,
        PassengerInfo,
        SeatType,
        SortBy,
        TripType,
    )

    try:
        origin = Airport[q.origin]
        destination = Airport[q.destination]
    except KeyError as e:
        raise SourceError(f"fli does not know airport code {e.args[0]}") from None

    segments = [
        FlightSegment(
            departure_airport=[[origin, 0]],
            arrival_airport=[[destination, 0]],
            travel_date=q.depart_date.isoformat(),
        )
    ]
    if q.return_date:
        segments.append(
            FlightSegment(
                departure_airport=[[destination, 0]],
                arrival_airport=[[origin, 0]],
                travel_date=q.return_date.isoformat(),
            )
        )
    try:
        passengers = PassengerInfo(
            adults=q.passengers.adults,
            children=q.passengers.children,
            infants_in_seat=q.passengers.infants_in_seat,
            infants_on_lap=q.passengers.infants_on_lap,
        )
    except ValueError as e:
        raise SourceError(f"Invalid travellers: {e}") from None

    return FlightSearchFilters(
        trip_type=TripType.ROUND_TRIP if q.return_date else TripType.ONE_WAY,
        passenger_info=passengers,
        flight_segments=segments,
        stops=MaxStops[_STOPS[q.max_stops]],
        seat_type=SeatType[_CABIN[q.cabin]],
        sort_by=SortBy.CHEAPEST,
        # Bag filters are ignored by fli's current transport, so prices are
        # stored as quoted (price_includes_bags = false) and the value engine
        # adds bag fees from bags_wanted.
    )


def to_observations(q: SearchQuery, results: list[Any] | None, url: str) -> list[dict[str, Any]]:
    """Convert fli results (FlightResult, or (outbound, return) tuples) to rows."""
    rows: list[dict[str, Any]] = []
    for item in results or []:
        legs_out = item[0] if isinstance(item, tuple) else item
        legs_back = item[1] if isinstance(item, tuple) and len(item) > 1 else None
        # For round trips Google puts the whole-trip price on the outbound row.
        price = legs_out.price
        if price is None:
            continue
        out_legs = list(legs_out.legs or [])
        back_legs = list(legs_back.legs or []) if legs_back is not None else []
        airlines: list[str] = []
        for leg in out_legs + back_legs:
            code = _code(leg.airline)
            if code and code not in airlines:
                airlines.append(code)
        row = base_observation("fli", q)
        row.update(
            {
                "price": round(float(price), 2),
                "currency": (legs_out.currency or q.currency).upper(),
                "price_includes_bags": False,
                "stops": legs_out.stops + (legs_back.stops if legs_back is not None else 0),
                "duration_minutes": legs_out.duration
                + (legs_back.duration if legs_back is not None else 0),
                "airlines": airlines,
                "flight_numbers": [
                    f"{_code(leg.airline)}{leg.flight_number}" for leg in out_legs + back_legs
                ],
                "depart_time": _iso(out_legs[0].departure_datetime) if out_legs else None,
                "arrive_time": _iso(out_legs[-1].arrival_datetime) if out_legs else None,
                "return_depart_time": _iso(back_legs[0].departure_datetime) if back_legs else None,
                "return_arrive_time": _iso(back_legs[-1].arrival_datetime) if back_legs else None,
                "self_transfer": bool(legs_out.self_transfer)
                or bool(legs_back is not None and legs_back.self_transfer),
                "verify_url": url,
                "raw": {
                    "outbound": legs_out.model_dump(mode="json"),
                    "return": legs_back.model_dump(mode="json") if legs_back is not None else None,
                },
            }
        )
        rows.append(row)
    rows.sort(key=lambda r: r["price"])
    rows = rows[: q.max_results]
    for rank, row in enumerate(rows, start=1):
        row["rank_in_search"] = rank
    return rows


class FliSource:
    name = "fli"

    def __init__(self, client: Any | None = None, top_n: int = 5):
        self._client = client
        self._top_n = top_n

    def _search_client(self):
        if self._client is None:
            from fli.search import SearchFlights

            self._client = SearchFlights()
        return self._client

    def search(self, query: SearchQuery) -> list[dict[str, Any]]:
        filters = build_filters(query)
        try:
            results = self._search_client().search(
                filters, top_n=self._top_n, currency=query.currency, country="MY"
            )
        except SourceError:
            raise
        except Exception as e:  # fli raises its own error family; keep the run alive
            raise SourceError(f"{type(e).__name__}: {e}") from e
        rows = to_observations(query, results, verify_url(query))
        log.info("%s: %d fares", query.label(), len(rows))
        return rows
