"""Flight source backed by fli (Google Flights, MIT): https://github.com/punitarani/fli

fli is unofficial. Keep the request rate low (the plan says every 6 to 12
hours per route) and expect it to break when Google changes its pages; the
pinned version in pyproject.toml and the raw payload kept on each row make
that recoverable.
"""

from __future__ import annotations

import logging
from typing import Any, Callable

from butler_collector.models import SearchQuery, airlines_allowed
from butler_collector.sources.base import SourceError, base_observation, keep_choices, leg_stops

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

    only = fli_airlines(q.airlines_only)
    blocked = fli_airlines(q.airlines_blocked)
    return FlightSearchFilters(
        airlines=only or None,
        airlines_exclude=blocked or None,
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


def fli_airlines(codes: Any) -> list[Any]:
    """fli Airline members for IATA codes. Codes fli does not know are left to
    the check on each fare (see airlines_allowed)."""
    from fli.models import Airline

    out = []
    for c in codes or ():
        member = Airline.__members__.get(c) or Airline.__members__.get(f"_{c}")
        if member is not None:
            out.append(member)
    return out


def _airline_name(obj: Any) -> str | None:
    value = getattr(obj, "value", None)
    return value if isinstance(value, str) and value else _code(obj)


def to_observations(
    q: SearchQuery,
    results: list[Any] | None,
    url: str,
    booking_url: Callable[[Any], str | None] | None = None,
) -> list[dict[str, Any]]:
    """Convert fli results (FlightResult, or (outbound, return) tuples) to rows.

    Each row keeps the fli result under "_ref" so the cheapest one's sellers
    can be looked up afterwards; strip_private() removes it before storing.
    """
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
        names: list[str] = []
        for leg in out_legs + back_legs:
            code = _code(leg.airline)
            if code and code not in airlines:
                airlines.append(code)
                names.append(_airline_name(leg.airline) or code)
        page = None
        if booking_url is not None:
            try:
                page = booking_url(item)
            except Exception:  # a missing link must never lose a price
                page = None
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
                "airline_names": names,
                "booking_url": page if page and "/booking?" in page else None,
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
                "_ref": item,
            }
        )
        if not airlines_allowed(airlines, q.airlines_only, q.airlines_blocked):
            continue
        rows.append(row)
    return keep_choices(rows, q.max_results)


class FliSource:
    name = "fli"

    def __init__(self, client: Any | None = None, top_n: int = 5):
        self._client = client
        self._top_n = top_n

    def search(self, query: SearchQuery) -> list[dict[str, Any]]:
        filters = build_filters(query)
        # A client per search: fli keeps the session needed for the sellers
        # lookup on the client, and searches may run side by side.
        client = self._client if self._client is not None else self._new_client()
        try:
            results = client.search(filters, top_n=self._top_n, currency=query.currency, country="MY")
        except SourceError:
            raise
        except Exception as e:  # fli raises its own error family; keep the run alive
            raise SourceError(f"{type(e).__name__}: {e}") from e
        rows = self._rows(query, client, filters, results)

        # "Up to 1 stop" includes direct flights, but Google's cheapest list
        # (and fli's round-trip pairing of only its top few outbounds) can
        # leave every direct flight out. One more search for direct flights
        # only, so the app can show cheaper against faster. Explore keeps one
        # fare a search and skips this.
        if query.max_stops != "non_stop" and query.max_results > 1 and not any(leg_stops(r) == 0 for r in rows):
            direct = self._direct(query, client, filters)
            if direct:
                rows = keep_choices(rows + direct, query.max_results)
        log.info("%s: %d fares", query.label(), len(rows))
        return rows

    def _rows(self, query: SearchQuery, client: Any, filters: Any, results: Any) -> list[dict[str, Any]]:
        def page(item: Any) -> str | None:
            build = getattr(client, "build_flight_booking_url", None)
            if build is None:
                return None
            return build(
                item, currency=query.currency, country="MY",
                seat_type=filters.seat_type, passenger_info=filters.passenger_info,
            )

        rows = to_observations(query, results, verify_url(query), page)
        # The session of this search, taken now: a later search on the same
        # client replaces it, and the sellers lookup needs the one it came from.
        session = getattr(client, "_last_session_id", None)
        for r in rows:
            r["_ref"] = (r["_ref"], client, filters, session, query.currency)
        return rows

    def _direct(self, query: SearchQuery, client: Any, filters: Any) -> list[dict[str, Any]]:
        """Direct flights only. Never fails the search: the main fares stand."""
        from fli.models import MaxStops

        only_direct = filters.model_copy(deep=True)
        only_direct.stops = MaxStops.NON_STOP
        try:
            results = client.search(only_direct, top_n=min(self._top_n, 2), currency=query.currency, country="MY")
            return [r for r in self._rows(query, client, only_direct, results) if leg_stops(r) == 0]
        except Exception as e:
            log.info("%s: direct-only search failed: %s", query.label(), e)
            return []

    def _new_client(self):
        from fli.search import SearchFlights

        return SearchFlights()

    def sellers(self, row: dict[str, Any]) -> dict[str, Any] | None:
        """Ask Google who sells this exact fare, cheapest first. One request.

        Returns the seller_* fields for the row, or None if Google listed none.
        """
        ref = row.get("_ref")
        if not isinstance(ref, tuple) or len(ref) != 5:
            return None
        item, client, filters, session, currency = ref
        try:
            options = client.get_booking_options(item, filters, currency=currency, country="MY", session_id=session)
        except Exception as e:
            raise SourceError(f"sellers: {type(e).__name__}: {e}") from e
        return sellers_fields(options)


def sellers_fields(options: list[Any]) -> dict[str, Any] | None:
    listed = []
    for o in options or []:
        # Google's click-through works like tapping the seller on Google Flights;
        # the raw seller link is the fallback.
        url = getattr(o, "google_click_url", None) or getattr(o, "booking_url", None)
        price = getattr(o, "price", None)
        name = getattr(o, "vendor_name", None)
        if price is None or not name:
            continue
        listed.append({
            "name": name,
            "price": round(float(price), 2),
            "currency": (getattr(o, "currency", None) or "").upper() or None,
            "is_airline": bool(getattr(o, "is_airline_direct", False)),
            "fare": getattr(o, "fare_name", None),
            "url": url,
        })
    if not listed:
        return None
    # Cheapest first; the airline itself wins a tie.
    listed.sort(key=lambda x: (x["price"], not x["is_airline"]))
    best = listed[0]
    return {
        "seller_name": best["name"],
        "seller_is_airline": best["is_airline"],
        "seller_price": best["price"],
        "seller_url": best["url"],
        "sellers": listed[:6],
    }


def strip_private(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Drop in-memory helpers (keys starting with _) before storing rows."""
    return [{k: v for k, v in r.items() if not k.startswith("_")} for r in rows]
