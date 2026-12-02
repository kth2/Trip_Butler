from datetime import date, timedelta

import pytest

from butler_collector.models import Passengers, ResolvedWatch
from butler_collector.planner import date_combos, plan_searches, spread_pick
from butler_collector.settings import WatchConfigError, nights_options, resolve_watch

TODAY = date(2026, 12, 2)
ELIGIBLE = {"KUL", "PEN", "BKI"}


def resolve(store, **watch):
    w = store.add_watch(**watch)
    return resolve_watch(w, store.get_preferences(), ELIGIBLE, TODAY)


def test_watch_inherits_every_blank_from_preferences(store):
    store.update_preferences({"adults": 2, "children": 1, "check_interval_hours": 6, "trip_nights_min": 4, "trip_nights_max": 5})
    r = resolve(store, destination="bkk")
    assert r.origins == ["KUL"]
    assert r.destination == "BKK"
    assert r.passengers == Passengers(2, 1, 0, 0)
    assert r.check_interval_hours == 6
    assert r.nights_options == [4, 5]
    assert r.depart_from == TODAY + timedelta(days=14)
    assert r.depart_to == TODAY + timedelta(days=120)


def test_watch_overrides_win(store):
    r = resolve(
        store, destination="NRT", origins=["PEN", "BKI"], adults=3, cabin="business",
        trip_type="one_way", depart_from="2027-03-01", depart_to="2027-03-10", check_interval_hours=24,
    )
    assert r.origins == ["PEN", "BKI"]
    assert r.passengers.adults == 3
    assert r.cabin == "business"
    assert r.nights_options == []
    assert (r.depart_from, r.depart_to) == (date(2027, 3, 1), date(2027, 3, 10))
    assert r.check_interval_hours == 24


def test_no_departure_airport_chosen_is_an_error_not_a_guess(store):
    store.update_preferences({"default_origins": []})
    with pytest.raises(WatchConfigError, match="No departure airport"):
        resolve(store, destination="BKK")


def test_origin_outside_departure_countries_is_rejected(store):
    with pytest.raises(WatchConfigError, match="SIN"):
        resolve(store, destination="BKK", origins=["SIN"])


def test_singapore_allowed_once_country_added(store):
    store.update_preferences({"departure_countries": ["MY", "SG"]})
    w = store.add_watch(destination="BKK", origins=["SIN"])
    r = resolve_watch(w, store.get_preferences(), ELIGIBLE | {"SIN"}, TODAY)
    assert r.origins == ["SIN"]


def test_flexible_trip_length_uses_preference_options(store):
    assert resolve(store, destination="BKK").nights_options == [3, 5, 7]
    assert nights_options(None, None, [7, 3, 3]) == [3, 7]
    with pytest.raises(WatchConfigError):
        nights_options(None, None, [])


def test_window_in_the_past_is_reported(store):
    with pytest.raises(WatchConfigError, match="window ended"):
        resolve(store, destination="BKK", depart_from="2026-01-01", depart_to="2026-01-05")


def test_window_start_never_before_tomorrow(store):
    r = resolve(store, destination="BKK", depart_from="2026-11-01", depart_to="2026-12-20")
    assert r.depart_from == TODAY + timedelta(days=1)


@pytest.mark.parametrize("bad", [{"adults": 0}, {"adults": 1, "infants_on_lap": 2}, {"adults": 10}])
def test_traveller_limits(store, bad):
    with pytest.raises(WatchConfigError):
        resolve(store, destination="BKK", **bad)


def test_non_airport_destination_not_yet_searchable(store):
    with pytest.raises(WatchConfigError, match="phase 1"):
        resolve(store, destination_type="country", destination="JP")


def test_spread_pick_covers_everything_over_successive_checks():
    n, budget = 107, 6
    seen = set()
    stride = n // budget
    for cursor in range(stride):
        picks = spread_pick(n, budget, cursor)
        assert len(picks) == budget == len(set(picks))
        seen.update(picks)
    # Every index up to stride*budget is covered; the tail is under one stride.
    assert set(range(stride * budget)) <= seen


def test_spread_pick_small_window_takes_all():
    assert spread_pick(3, 6, 5) == [0, 1, 2]
    assert spread_pick(0, 6, 0) == []


def _resolved(**kw):
    base = dict(
        id="w", name=None, origins=["KUL"], destination="BKK", trip_type="round_trip",
        depart_from=date(2027, 3, 1), depart_to=date(2027, 3, 31), nights_options=[3, 5],
        passengers=Passengers(1), cabin="economy", max_stops="any", baggage="carry_on",
        checked_bags=0, budget_myr=None, check_interval_hours=12, searches_per_check=6,
        results_per_search=5, currency="MYR", search_cursor=0,
    )
    base.update(kw)
    return ResolvedWatch(**base)


def test_round_trip_combos_pair_dates_with_lengths():
    combos = date_combos(_resolved())
    assert len(combos) == 31 * 2
    assert combos[0] == (date(2027, 3, 1), date(2027, 3, 4))
    assert combos[1] == (date(2027, 3, 1), date(2027, 3, 6))


def test_plan_respects_budget_and_advances_cursor():
    qs, cursor = plan_searches(_resolved(search_cursor=4))
    assert len(qs) == 6
    assert cursor == 5
    assert all(q.currency == "MYR" and q.max_results == 5 for q in qs)
    assert len({(q.depart_date, q.return_date) for q in qs}) == 6


def test_plan_shares_budget_across_origins_with_minimum_one_each():
    qs, _ = plan_searches(_resolved(origins=["KUL", "PEN"]))
    assert len(qs) == 6
    assert {q.origin for q in qs} == {"KUL", "PEN"}
    qs, _ = plan_searches(_resolved(origins=["KUL", "PEN", "BKI"], searches_per_check=2))
    assert len(qs) == 3
