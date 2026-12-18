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


def leg_stops(row: dict[str, Any]) -> int | None:
    """Stops on the busier direction: 0 is direct both ways, 1 is at most one
    stop each way. A round trip with one stop each way is a "1 stop" choice,
    not "2 stops", which is how the stops setting reads too."""
    raw = row.get("raw") or {}
    legs = [raw.get("outbound"), raw.get("return")]
    counts = [leg.get("stops") for leg in legs if isinstance(leg, dict) and leg.get("stops") is not None]
    if counts:
        return max(int(c) for c in counts)
    stops = row.get("stops")
    return int(stops) if stops is not None else None


def keep_choices(rows: list[dict[str, Any]], n: int) -> list[dict[str, Any]]:
    """The n cheapest fares, plus the cheapest of each stop count (direct,
    1 stop, ...) and the fastest fare when the n cheapest leave them out, so the
    app can show "cheaper" against "faster". Cheapest first, ranked from 1."""
    ordered = sorted(rows, key=lambda r: float(r["price"]))
    kept = ordered[:n]
    picked = {id(r) for r in kept}
    extra: list[dict[str, Any]] = []
    seen: set[int | None] = {leg_stops(r) for r in kept}
    for r in ordered[n:]:
        s = leg_stops(r)
        if s not in seen:
            seen.add(s)
            extra.append(r)
            picked.add(id(r))
    timed = [r for r in ordered if r.get("duration_minutes")]
    if timed:
        fastest = min(timed, key=lambda r: (r["duration_minutes"], float(r["price"])))
        if id(fastest) not in picked:
            extra.append(fastest)
    kept = sorted(kept + extra, key=lambda r: float(r["price"]))
    for rank, row in enumerate(kept, start=1):
        row["rank_in_search"] = rank
    return kept
