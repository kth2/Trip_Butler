"""The shape every flight data source shares.

A source takes a SearchQuery and returns raw observation rows ready to insert
into `flight_observations`. It never scores, filters by budget, or converts
currency: that is the value engine's job, done later and re-runnable.
Swapping fli for SerpApi (phase 2) means adding another class with this shape.
"""

from __future__ import annotations

from typing import Any, Protocol

from butler_collector.models import SearchQuery


class SourceError(RuntimeError):
    """A search failed. The run carries on with the next search."""


class FlightSource(Protocol):
    name: str

    def search(self, query: SearchQuery) -> list[dict[str, Any]]:
        """Return observation rows, cheapest first. Raise SourceError on failure."""
        ...


def base_observation(source: str, q: SearchQuery) -> dict[str, Any]:
    """Columns every observation of this query shares."""
    return {
        "source": source,
        "origin": q.origin,
        "destination": q.destination,
        "trip_type": q.trip_type,
        "depart_date": q.depart_date.isoformat(),
        "return_date": q.return_date.isoformat() if q.return_date else None,
        "adults": q.passengers.adults,
        "children": q.passengers.children,
        "infants_in_seat": q.passengers.infants_in_seat,
        "infants_on_lap": q.passengers.infants_on_lap,
        "cabin": q.cabin,
        "bags_wanted": q.baggage,
        "checked_bags_wanted": q.checked_bags,
    }
