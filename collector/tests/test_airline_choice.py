from datetime import datetime, timezone

from butler_collector.engine import score_and_alert
from butler_collector.models import airline_rules, airlines_allowed
from butler_collector.runner import keep_allowed, run_once
from butler_collector.sources.base import base_observation
from butler_collector.sources.fli_source import build_filters
from test_fli_source import query

NOW = datetime(2026, 12, 2, 4, 0, tzinfo=timezone.utc)


def test_rules_follow_settings_unless_the_route_has_its_own():
    prefs = {"airlines_only": [], "airlines_blocked": ["ak", "FD", "bad!"]}
    assert airline_rules({}, prefs) == ((), ("AK", "FD"))
    assert airline_rules({"airlines_blocked": []}, prefs) == ((), ())          # route: no limit
    assert airline_rules({"airlines_only": ["MH", "AK"]}, prefs) == (("MH",), ("AK", "FD"))


def test_allowed_checks_every_flight_of_the_fare():
    assert airlines_allowed(["MH"], (), ())
    assert not airlines_allowed(["MH", "AK"], (), ("AK",))      # one leg on a blocked airline
    assert airlines_allowed(["MH", "SQ"], ("MH", "SQ"), ())
    assert not airlines_allowed(["MH", "TR"], ("MH", "SQ"), ())  # one leg outside "only"
    assert not airlines_allowed([], ("MH",), ())                   # unknown airline, "only" set
    assert airlines_allowed([], (), ("AK",))


def test_google_is_asked_for_the_chosen_airlines():
    from dataclasses import replace

    f = build_filters(replace(query(), airlines_only=("MH", "SQ", "XX"), airlines_blocked=("AK",)))
    assert [a.name for a in f.airlines] == ["MH", "SQ"]  # unknown codes are left to the per-fare check
    assert [a.name for a in f.airlines_exclude] == ["AK"]
    plain = build_filters(query())
    assert plain.airlines is None and plain.airlines_exclude is None


def test_keep_allowed_reranks():
    rows = [{"price": 90, "airlines": ["AK"]}, {"price": 120, "airlines": ["MH"]}, {"price": 100, "airlines": ["SQ"]}]
    kept = keep_allowed(rows, (), ("AK",))
    assert [(r["price"], r["rank_in_search"]) for r in kept] == [(100, 1), (120, 2)]


class MixedSource:
    """Cheapest fare is always on AirAsia, then Malaysia Airlines."""

    name = "fake"

    def search(self, q):
        out = []
        for rank, (price, code) in enumerate([(80.0, "AK"), (150.0, "MH")], start=1):
            row = base_observation("fake", q)
            row.update(price=price, currency="MYR", rank_in_search=rank, stops=0, airlines=[code])
            out.append(row)
        return out


def test_blocked_airline_is_never_stored_or_alerted(store):
    store.update_preferences({"airlines_blocked": ["AK"]})
    store.add_watch(destination="BKK")
    run_once(store, MixedSource(), now=NOW, sleep=lambda s: None)
    assert store.observations and all(o["airlines"] == ["MH"] for o in store.observations)
    assert all(o["rank_in_search"] == 1 for o in store.observations)


def test_route_choice_overrides_settings(store):
    store.update_preferences({"airlines_blocked": ["AK"]})
    store.add_watch(destination="BKK", airlines_blocked=[])
    run_once(store, MixedSource(), now=NOW, sleep=lambda s: None)
    assert {o["airlines"][0] for o in store.observations} == {"AK", "MH"}


def test_history_leaves_out_ruled_out_airlines(store):
    # Old cheap AirAsia fares in the history must not make MH look expensive.
    q = query()
    old = []
    for i in range(40):
        row = base_observation("fake", q)
        row.update(price=60.0 + i, currency="MYR", rank_in_search=1, stops=0, airlines=["AK"], watch_id="w")
        old.append(row)
    for i in range(40):
        row = base_observation("fake", q)
        row.update(price=200.0 + i, currency="MYR", rank_in_search=1, stops=0, airlines=["MH"], watch_id="w")
        old.append(row)
    store.insert_observations(old)
    new = base_observation("fake", q)
    new.update(price=150.0, currency="MYR", rank_in_search=1, stops=0, airlines=["MH"], watch_id="w")
    saved = store.insert_observations([new])
    prefs = store.get_preferences()
    oid = saved[0]["id"]
    score_and_alert(store, prefs, "w", None, None, saved, NOW)
    unfiltered = dict(next(v for (o, _), v in store.scores.items() if o == oid))
    score_and_alert(store, prefs, "w", None, None, saved, NOW, airlines=((), ("AK",)))
    filtered = next(v for (o, _), v in store.scores.items() if o == oid)
    assert unfiltered["comparable_count"] == 81 and unfiltered["verdict"] != "buy"
    assert filtered["comparable_count"] == 41 and filtered["verdict"] == "buy"
