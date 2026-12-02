from datetime import date, datetime, timezone

import pytest

from butler_collector.explore import (
    ExploreConfigError,
    pick_to_confirm,
    process_explore_requests,
    resolve_request,
)
from butler_collector.sources.base import SourceError, base_observation
from conftest import DB_DEFAULT_PREFERENCES as PREFS

NOW = datetime(2026, 12, 2, 4, 0, tzinfo=timezone.utc)
TODAY = date(2026, 12, 2)


def req(**kw):
    base = {"id": "r1", "origins": None, "region": "asia", "depart_from": "2027-03-01", "depart_to": "2027-03-31",
            "nights_min": None, "nights_max": None, "one_way": False, "budget_myr": None, "adults": None,
            "children": None, "infants_in_seat": None, "infants_on_lap": None, "status": "pending"}
    base.update(kw)
    return base


def test_resolve_uses_settings_for_blanks_and_never_guesses():
    prefs = {**PREFS, "default_origins": ["PEN"], "adults": 2}
    r = resolve_request(req(), prefs, {"PEN", "KUL"}, TODAY)
    assert r["origins"] == ["PEN"] and r["passengers"].adults == 2
    assert r["nights"] == [3, 5, 7] and len(r["dates"]) == 31
    with pytest.raises(ExploreConfigError, match="No departure"):
        resolve_request(req(), PREFS, {"PEN"}, TODAY)
    with pytest.raises(ExploreConfigError):
        resolve_request(req(origins=["SIN"]), prefs, {"PEN"}, TODAY)
    assert resolve_request(req(nights_min=4, nights_max=6), prefs, set(), TODAY)["nights"] == [4, 5, 6]
    assert resolve_request(req(one_way=True), prefs, set(), TODAY)["nights"] == [None]


def test_pick_to_confirm_cheapest_per_destination_within_budget():
    rows = [
        {"id": 1, "destination_airport": "BKK", "price": 400},
        {"id": 2, "destination_airport": "BKK", "price": 350},
        {"id": 3, "destination_airport": "TPE", "price": 900},
        {"id": 4, "destination_airport": "NRT", "price": 2500},
        {"id": 5, "destination_airport": None, "price": 100},
    ]
    assert [r["id"] for r in pick_to_confirm(rows, 1000, 5)] == [2, 3]
    assert [r["id"] for r in pick_to_confirm(rows, None, 2)] == [2, 3]


class Source:
    name = "fli"

    def __init__(self, fail=()):
        self.fail, self.calls = set(fail), []

    def search(self, q):
        self.calls.append(q)
        if q.destination in self.fail:
            raise SourceError("blocked")
        row = base_observation("fli", q)
        row.update(price=333.0, currency="MYR", rank_in_search=1, stops=0)
        return [row]


def explorer(origin, depart, nights, pax, region, prefs):
    return [
        {"name": "Bangkok", "country": "Thailand", "destination_airport": "BKK", "price": 300 + depart.day, "currency": "MYR"},
        {"name": "Taipei", "country": "Taiwan", "destination_airport": "TPE", "price": 800, "currency": "MYR"},
        {"name": "Tokyo", "country": "Japan", "destination_airport": "NRT", "price": 2400, "currency": "MYR"},
        {"name": "Nowhere", "price": None},
    ]


def test_process_request_stores_raw_results_and_confirms_top(store):
    store.update_preferences({"default_origins": ["KUL"], "explore_searches_per_request": 2, "explore_confirm_top": 5})
    store.explore_requests["r1"] = req(budget_myr=1000, nights_min=5, nights_max=5)
    src = Source(fail={"TPE"})
    assert process_explore_requests(store, src, explorer=explorer, now=NOW, sleep=lambda s: None) == 1
    r = store.explore_requests["r1"]
    assert r["status"] == "done" and r["searches"] == 2 and r["destinations"] == 3
    assert len(store.explore_results) == 6  # 2 searches x 3 priced destinations
    assert {q.destination for q in src.calls} == {"BKK", "TPE"}  # NRT is over budget
    bkk = [x for x in store.explore_results if x.get("confirmed_price")]
    assert len(bkk) == 1 and bkk[0]["destination_airport"] == "BKK" and bkk[0]["confirmed_observation_id"]
    assert any(x.get("confirm_error") == "blocked" for x in store.explore_results)
    assert store.observations[0]["watch_id"] is None  # confirmed fare is stored as a raw observation
    assert all(x["return_date"] for x in store.explore_results)


def test_request_without_departure_airport_fails_with_reason(store):
    store.update_preferences({"default_origins": []})
    store.explore_requests["r1"] = req()
    process_explore_requests(store, Source(), explorer=explorer, now=NOW, sleep=lambda s: None)
    assert store.explore_requests["r1"]["status"] == "failed"
    assert "departure" in store.explore_requests["r1"]["error"]


def test_all_explore_searches_failing_marks_failed(store):
    def broken(*a):
        raise SourceError("rejected")

    store.explore_requests["r1"] = req()
    process_explore_requests(store, Source(), explorer=broken, now=NOW, sleep=lambda s: None)
    assert store.explore_requests["r1"]["status"] == "failed"
