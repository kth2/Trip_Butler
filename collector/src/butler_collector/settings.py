"""Turn a watch row plus the preferences row into a ResolvedWatch.

A watch column that is NULL inherits the matching preference. Nothing has a
built-in value here: if neither the watch nor preferences says something
(for example no departure airport was ever chosen), resolution fails with a
message the user can act on, instead of guessing.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from butler_collector.models import (
    BAGGAGE,
    CABINS,
    MAX_STOPS,
    OVERRIDABLE,
    TRIP_TYPES,
    Passengers,
    ResolvedWatch,
    airline_rules,
    parse_date,
)

# Each check is several Google Flights searches, so not more often than this.
MIN_INTERVAL_HOURS = 3


class WatchConfigError(ValueError):
    """The watch cannot be searched until a setting is fixed."""


def _pick(watch: dict[str, Any], prefs: dict[str, Any], key: str) -> Any:
    value = watch.get(key)
    return prefs.get(key) if value is None else value


def nights_options(nmin: int | None, nmax: int | None, flexible: list[int] | None) -> list[int]:
    """Trip lengths to try. A fixed range wins; otherwise the flexible list."""
    if nmin is not None and nmax is not None:
        return list(range(int(nmin), int(nmax) + 1))
    if nmin is not None:
        return [int(nmin)]
    if nmax is not None:
        return [int(nmax)]
    opts = sorted({int(n) for n in (flexible or []) if int(n) >= 0})
    if not opts:
        raise WatchConfigError(
            "Trip length is flexible but preferences.flexible_nights_options is empty. "
            "Set a trip length on the watch or add options to preferences."
        )
    return opts


def resolve_watch(
    watch: dict[str, Any],
    prefs: dict[str, Any],
    departure_airports: set[str],
    today: date,
) -> ResolvedWatch:
    wid = str(watch["id"])

    dest_type = watch.get("destination_type") or "airport"
    if dest_type != "airport":
        raise WatchConfigError(
            f"Destination type '{dest_type}' is not searchable yet (phase 1 searches airports). "
            "Set destination_type to 'airport' with an IATA code."
        )
    destination = (watch.get("destination") or "").strip().upper()
    if len(destination) != 3:
        raise WatchConfigError("Destination must be a 3-letter airport code, e.g. BKK.")

    origins = watch.get("origins")
    if not origins:
        origins = prefs.get("default_origins") or []
    origins = [o.strip().upper() for o in origins if o and o.strip()]
    if not origins:
        raise WatchConfigError(
            "No departure airport chosen. Set preferences.default_origins or the watch's origins."
        )
    if departure_airports:
        bad = [o for o in origins if o not in departure_airports]
        if bad:
            raise WatchConfigError(
                f"Departure airport(s) {', '.join(bad)} are not in your departure countries "
                f"({', '.join(prefs.get('departure_countries') or [])}). "
                "Add the country in preferences.departure_countries or pick another airport."
            )
    if destination in origins:
        raise WatchConfigError("Destination is the same as a departure airport.")

    trip_type = watch.get("trip_type") or "round_trip"
    if trip_type not in TRIP_TYPES:
        raise WatchConfigError(f"Unknown trip_type '{trip_type}'.")

    window_start = int(prefs["window_start_days"])
    window_end = int(prefs["window_end_days"])
    depart_from = parse_date(watch.get("depart_from")) or today + timedelta(days=window_start)
    depart_to = parse_date(watch.get("depart_to")) or today + timedelta(days=window_end)
    # Never search the past; Google refuses yesterday's dates.
    earliest = today + timedelta(days=1)
    depart_from = max(depart_from, earliest)
    if depart_to < depart_from:
        raise WatchConfigError(
            f"The travel window ended ({depart_to.isoformat()}). Move the dates or pause the watch."
        )

    values = {k: _pick(watch, prefs, k) for k in OVERRIDABLE}
    passengers = Passengers(
        adults=int(values["adults"] or 0),
        children=int(values["children"] or 0),
        infants_in_seat=int(values["infants_in_seat"] or 0),
        infants_on_lap=int(values["infants_on_lap"] or 0),
    )
    if not 1 <= passengers.total <= 9:
        raise WatchConfigError("Travellers must add up to between 1 and 9.")
    if passengers.infants_on_lap > passengers.adults:
        raise WatchConfigError("Each lap infant needs an adult.")

    cabin, max_stops, baggage = values["cabin"], values["max_stops"], values["baggage"]
    if cabin not in CABINS:
        raise WatchConfigError(f"Unknown cabin '{cabin}'.")
    if max_stops not in MAX_STOPS:
        raise WatchConfigError(f"Unknown max_stops '{max_stops}'.")
    if baggage not in BAGGAGE:
        raise WatchConfigError(f"Unknown baggage '{baggage}'.")

    interval = int(values["check_interval_hours"])
    if interval < MIN_INTERVAL_HOURS:
        raise WatchConfigError(f"Check interval must be at least {MIN_INTERVAL_HOURS} hours.")

    if trip_type == "round_trip":
        nights = nights_options(
            values["trip_nights_min"], values["trip_nights_max"], prefs.get("flexible_nights_options")
        )
    else:
        nights = []

    budget = values["budget_myr"]
    target = watch.get("target_price_myr")
    only, blocked = airline_rules(watch, prefs)
    return ResolvedWatch(
        id=wid,
        name=watch.get("name"),
        origins=origins,
        destination=destination,
        trip_type=trip_type,
        depart_from=depart_from,
        depart_to=depart_to,
        nights_options=nights,
        passengers=passengers,
        cabin=cabin,
        max_stops=max_stops,
        baggage=baggage,
        checked_bags=int(values["checked_bags"] or 0),
        budget_myr=float(budget) if budget is not None else None,
        check_interval_hours=interval,
        searches_per_check=int(prefs["searches_per_check"]),
        results_per_search=int(prefs["results_per_search"]),
        currency=str(prefs["currency"]),
        search_cursor=int(watch.get("search_cursor") or 0),
        airlines_only=only,
        airlines_blocked=blocked,
        target_price_myr=float(target) if target is not None and float(target) > 0 else None,
    )
