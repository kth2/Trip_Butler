"""Decide which searches to run for a watch on this check.

Every search is one request to an unofficial source, so a check only makes a
small, user-set number of them (preferences.searches_per_check). To still
cover the whole travel window over time, the date/length combinations are
spread evenly across the window and a cursor stored on the watch shifts the
picks by one on every check. After a few checks every combination has been
priced at least once, and the history fills in evenly.
"""

from __future__ import annotations

from datetime import date, timedelta

from butler_collector.models import ResolvedWatch, SearchQuery


def date_combos(w: ResolvedWatch) -> list[tuple[date, date | None]]:
    days = (w.depart_to - w.depart_from).days + 1
    departs = [w.depart_from + timedelta(days=i) for i in range(days)]
    if w.trip_type == "one_way":
        return [(d, None) for d in departs]
    return [(d, d + timedelta(days=n)) for d in departs for n in w.nights_options]


def spread_pick(n_items: int, budget: int, cursor: int) -> list[int]:
    """Pick up to `budget` indices spread evenly over n_items, shifted by cursor.

    Consecutive cursors pick disjoint sets until the whole range is covered,
    then the cycle repeats.
    """
    if n_items <= 0 or budget <= 0:
        return []
    if n_items <= budget:
        return list(range(n_items))
    # Slices differ by at most one item, so the last dates are covered too.
    starts = [i * n_items // budget for i in range(budget + 1)]
    return [a + cursor % (b - a) for a, b in zip(starts, starts[1:])]


def paid_turn(w: ResolvedWatch) -> int:
    """Which of this check's searches the paid fallback should start with.

    Search k of a check always falls in the k-th slice of the travel window, so
    a fallback that only affords a few searches has to move to another slice
    each time or the later dates are never priced. The start moves on every
    check, and shifts once more after each full pass over the window, so every
    date is reached in the end.
    """
    per_origin = max(1, w.searches_per_check // max(1, len(w.origins)))
    stride = max(1, len(date_combos(w)) // per_origin)
    return w.search_cursor % stride + w.search_cursor // stride


def plan_searches(w: ResolvedWatch) -> tuple[list[SearchQuery], int]:
    """Return this check's searches and the cursor to store for the next check."""
    combos = date_combos(w)
    # The budget is per watch, shared by its origins, but every origin gets at least one.
    per_origin = max(1, w.searches_per_check // max(1, len(w.origins)))
    picks = spread_pick(len(combos), per_origin, w.search_cursor)
    queries = [
        SearchQuery(
            origin=origin,
            destination=w.destination,
            trip_type=w.trip_type,
            depart_date=combos[i][0],
            return_date=combos[i][1],
            passengers=w.passengers,
            cabin=w.cabin,
            max_stops=w.max_stops,
            baggage=w.baggage,
            checked_bags=w.checked_bags,
            currency=w.currency,
            max_results=w.results_per_search,
            airlines_only=w.airlines_only,
            airlines_blocked=w.airlines_blocked,
        )
        for i in picks
        for origin in w.origins
    ]
    return queries, w.search_cursor + 1
