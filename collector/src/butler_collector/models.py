"""Plain data shapes shared by the collector.

Rows come from the database as dicts; these dataclasses give them names and
types. Nothing here holds a default trip profile: every value comes from the
`preferences` row or a `watches` row.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any

CABINS = ("economy", "premium_economy", "business", "first")
MAX_STOPS = ("any", "non_stop", "one_stop", "two_stops")
BAGGAGE = ("carry_on", "checked")
TRIP_TYPES = ("one_way", "round_trip")

# Columns of `preferences` that a watch may override (same name on both tables).
OVERRIDABLE = (
    "adults",
    "children",
    "infants_in_seat",
    "infants_on_lap",
    "cabin",
    "max_stops",
    "baggage",
    "checked_bags",
    "budget_myr",
    "check_interval_hours",
    "trip_nights_min",
    "trip_nights_max",
)


def airline_codes(values: Any) -> tuple[str, ...]:
    """Clean a list of airline codes: upper case, 2 characters, no repeats."""
    out: list[str] = []
    for v in values or []:
        code = str(v or "").strip().upper()
        if len(code) == 2 and code.isalnum() and code not in out:
            out.append(code)
    return tuple(out)


def airline_rules(watch: dict[str, Any] | None, prefs: dict[str, Any]) -> tuple[tuple[str, ...], tuple[str, ...]]:
    """(only, blocked) airline codes for a watch. A watch's own list (even an
    empty one) replaces the setting; NULL follows the setting."""
    watch = watch or {}
    only = watch.get("airlines_only")
    blocked = watch.get("airlines_blocked")
    only = airline_codes(prefs.get("airlines_only") if only is None else only)
    blocked = airline_codes(prefs.get("airlines_blocked") if blocked is None else blocked)
    return tuple(c for c in only if c not in blocked), blocked


def airlines_allowed(airlines: Any, only: tuple[str, ...] | list[str], blocked: tuple[str, ...] | list[str]) -> bool:
    """True when every flight of a fare is by an allowed airline.

    A fare with no airline listed is kept only when no "only" list is set.
    """
    codes = [str(a).upper() for a in (airlines or []) if a]
    if any(c in blocked for c in codes):
        return False
    if only:
        return bool(codes) and all(c in only for c in codes)
    return True


@dataclass(frozen=True)
class Passengers:
    adults: int
    children: int = 0
    infants_in_seat: int = 0
    infants_on_lap: int = 0

    @property
    def total(self) -> int:
        return self.adults + self.children + self.infants_in_seat + self.infants_on_lap


@dataclass(frozen=True)
class SearchQuery:
    """One request to a flight source: one origin, one date (pair), one group."""

    origin: str
    destination: str
    trip_type: str
    depart_date: date
    return_date: date | None
    passengers: Passengers
    cabin: str
    max_stops: str
    baggage: str
    checked_bags: int
    currency: str
    max_results: int
    # IATA airline codes. Empty means no limit.
    airlines_only: tuple[str, ...] = ()
    airlines_blocked: tuple[str, ...] = ()

    def label(self) -> str:
        dates = self.depart_date.isoformat()
        if self.return_date:
            dates += f"..{self.return_date.isoformat()}"
        return f"{self.origin}-{self.destination} {dates}"


@dataclass
class ResolvedWatch:
    """A watch with every blank filled in from preferences, ready to plan."""

    id: str
    name: str | None
    origins: list[str]
    destination: str
    trip_type: str
    depart_from: date
    depart_to: date
    nights_options: list[int]
    passengers: Passengers
    cabin: str
    max_stops: str
    baggage: str
    checked_bags: int
    budget_myr: float | None
    check_interval_hours: int
    searches_per_check: int
    results_per_search: int
    currency: str
    search_cursor: int = 0
    airlines_only: tuple[str, ...] = ()
    airlines_blocked: tuple[str, ...] = ()
    target_price_myr: float | None = None  # alert as soon as a fare is at or under this


@dataclass
class SearchOutcome:
    query: SearchQuery
    observations: list[dict[str, Any]] = field(default_factory=list)
    error: str | None = None


@dataclass
class RunStats:
    watches_checked: int = 0
    searches_attempted: int = 0
    searches_failed: int = 0
    observations_written: int = 0
    scored: int = 0
    alerts: int = 0
    errors: list[dict[str, Any]] = field(default_factory=list)

    def merge(self, other: "RunStats") -> "RunStats":
        """Totals of two passes of one collector run."""
        return RunStats(
            watches_checked=self.watches_checked + other.watches_checked,
            searches_attempted=self.searches_attempted + other.searches_attempted,
            searches_failed=self.searches_failed + other.searches_failed,
            observations_written=self.observations_written + other.observations_written,
            scored=self.scored + other.scored,
            alerts=self.alerts + other.alerts,
            errors=self.errors + other.errors,
        )

    @property
    def status(self) -> str:
        if self.searches_attempted == 0:
            return "failed" if self.errors else "ok"
        if self.searches_failed == 0 and not self.errors:
            return "ok"
        if self.searches_failed >= self.searches_attempted:
            return "failed"
        return "partial"


def parse_date(value: Any) -> date | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    return date.fromisoformat(str(value)[:10])
