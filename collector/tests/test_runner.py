from datetime import datetime, timedelta, timezone

from butler_collector.runner import run_once
from butler_collector.sources.base import SourceError, base_observation

NOW = datetime(2026, 12, 2, 4, 0, tzinfo=timezone.utc)


class FakeSource:
    name = "fake"

    def __init__(self, fail_on=()):
        self.fail_on = set(fail_on)
        self.queries = []

    def search(self, q):
        self.queries.append(q)
        if len(self.queries) in self.fail_on:
            raise SourceError("blocked")
        row = base_observation("fake", q)
        row.update(price=100.0 + len(self.queries), currency=q.currency, rank_in_search=1, stops=0)
        return [row]


def run(store, source, **kw):
    return run_once(store, source, now=NOW, sleep=lambda s: None, **kw)


def test_nothing_due_writes_no_run(store):
    store.add_watch(destination="BKK", next_check_at=(NOW + timedelta(hours=1)).isoformat())
    assert run(store, FakeSource()) is None
    assert store.runs == {}


def test_due_watch_is_searched_stored_and_rescheduled_by_its_interval(store):
    w = store.add_watch(destination="BKK", check_interval_hours=6)
    stats = run(store, FakeSource(), trigger="schedule")
    assert stats.status == "ok"
    assert stats.searches_attempted == 6
    assert len(store.observations) == 6
    run_id = next(iter(store.runs))
    assert all(o["watch_id"] == w["id"] and o["run_id"] == run_id for o in store.observations)
    saved = store.watches[w["id"]]
    assert saved["next_check_at"] == (NOW + timedelta(hours=6)).isoformat()
    assert saved["search_cursor"] == 1
    assert saved["last_status"] == "ok"
    assert stats.scored == 6 and len(store.scores) == 6  # scored, but no Buy yet: too little history
    assert stats.alerts == 0
    run_row = store.runs[run_id]
    assert run_row["status"] == "ok" and run_row["observations_written"] == 6 and run_row["trigger"] == "schedule"


def test_interval_comes_from_preferences_when_watch_has_none(store):
    store.update_preferences({"check_interval_hours": 24})
    w = store.add_watch(destination="BKK")
    run(store, FakeSource())
    assert store.watches[w["id"]]["next_check_at"] == (NOW + timedelta(hours=24)).isoformat()


def test_some_searches_failing_is_partial_and_keeps_the_rest(store):
    w = store.add_watch(destination="BKK")
    stats = run(store, FakeSource(fail_on={2, 4}))
    assert stats.status == "partial"
    assert len(store.observations) == 4
    assert store.watches[w["id"]]["last_status"] == "partial"
    assert store.watches[w["id"]]["consecutive_failures"] == 0


def test_all_failing_marks_failed_and_counts_up(store):
    w = store.add_watch(destination="BKK", consecutive_failures=2)
    stats = run(store, FakeSource(fail_on=range(1, 100)))
    assert stats.status == "failed"
    assert store.watches[w["id"]]["consecutive_failures"] == 3
    assert next(iter(store.runs.values()))["status"] == "failed"


def test_config_error_skips_watch_and_explains(store):
    store.update_preferences({"default_origins": []})
    w = store.add_watch(destination="BKK")
    ok = store.add_watch(destination="NRT", origins=["PEN"])
    src = FakeSource()
    stats = run(store, src)
    assert store.watches[w["id"]]["last_status"] == "config_error"
    assert "No departure airport" in store.watches[w["id"]]["last_error"]
    assert store.watches[ok["id"]]["last_status"] == "ok"
    assert {q.origin for q in src.queries} == {"PEN"}
    assert stats.status == "partial"


def test_paused_watch_is_ignored(store):
    store.add_watch(destination="BKK", active=False)
    assert run(store, FakeSource()) is None


def test_dry_run_stores_nothing(store):
    w = store.add_watch(destination="BKK")
    stats = run(store, FakeSource(), dry_run=True)
    assert stats.observations_written == 6
    assert store.observations == [] and store.runs == {}
    assert store.watches[w["id"]]["last_status"] is None


def test_scoring_failure_never_loses_prices(store, monkeypatch):
    import butler_collector.runner as runner

    def broken(*a, **k):
        raise RuntimeError("bug")

    monkeypatch.setattr(runner, "score_and_alert", broken)
    store.add_watch(destination="BKK")
    stats = run(store, FakeSource())
    assert len(store.observations) == 6
    assert stats.status == "partial" and "scoring" in stats.errors[0]["error"]


def test_route_saved_during_a_run_is_searched_before_it_ends(store, monkeypatch):
    """The app starts a run when a route is saved; if one is already busy,
    that run picks the new route up instead of leaving it for hours."""
    from butler_collector import cli

    first = store.add_watch(destination="BKK", check_interval_hours=6)
    source = FakeSource()
    added = {}
    real_search = source.search

    def search(q):
        if not added:  # the person saves a new route while the first one is searched
            added["w"] = store.add_watch(destination="NRT", check_interval_hours=6)
        return real_search(q)

    source.search = search
    monkeypatch.setattr(cli, "_store", lambda: store)
    monkeypatch.setattr(cli, "_source", lambda store=None: source)
    monkeypatch.setattr(cli, "explore", lambda *a: None)
    monkeypatch.setattr(cli, "hotels", lambda *a: None)
    store.update_preferences({"request_delay_seconds": 0})
    assert cli.main(["run", "--trigger", "dispatch:app"]) == 0
    checked = {store.watches[first["id"]]["last_checked_at"] is not None, store.watches[added["w"]["id"]]["last_checked_at"] is not None}
    assert checked == {True}
    assert {o["destination"] for o in store.observations} == {"BKK", "NRT"}


def test_search_progress_is_shown_then_cleared(store):
    a = store.add_watch(destination="BKK")
    b = store.add_watch(destination="NRT")
    seen = []
    orig = store.update_watch

    def spy(wid, fields):
        if "search_progress" in fields and len(fields) == 1:
            p = fields["search_progress"]
            seen.append((wid, p and {k: v for k, v in p.items() if k not in ("at", "started")}))
        orig(wid, fields)

    store.update_watch = spy
    run(store, FakeSource())
    assert seen[:2] == [(a["id"], {"stage": "queued", "ahead": 0}), (b["id"], {"stage": "queued", "ahead": 1})]
    assert (a["id"], {"stage": "searching", "done": 0, "total": 6}) in seen
    assert (a["id"], {"stage": "searching", "done": 3, "total": 6}) in seen
    assert (a["id"], {"stage": "saving", "done": 6, "total": 6}) in seen
    assert store.watches[a["id"]]["search_progress"] is None
    assert store.watches[b["id"]]["search_progress"] is None


def test_unfinished_route_progress_is_cleared(store):
    w = store.add_watch(destination="BKK")
    run(store, FakeSource(), deadline_seconds=-1)
    assert store.watches[w["id"]]["search_progress"] is None
    assert store.watches[w["id"]].get("last_checked_at") is None


def test_paid_searches_reach_every_travel_date():
    """With fli down, one paid search a check must still cover the whole window."""
    from datetime import date
    from types import SimpleNamespace

    from butler_collector.models import Passengers
    from butler_collector.planner import date_combos, paid_turn, plan_searches

    w = SimpleNamespace(
        depart_from=date(2027, 3, 4), depart_to=date(2027, 5, 4), trip_type="round_trip", nights_options=[7],
        searches_per_check=6, origins=["PEN"], destination="TFU", passengers=Passengers(1), cabin="economy",
        max_stops="one_stop", baggage="carry_on", checked_bags=0, currency="MYR", results_per_search=5,
        airlines_only=(), airlines_blocked=(), search_cursor=0,
    )
    seen, first_week = set(), set()
    for c in range(200):
        w.search_cursor = c
        queries, _ = plan_searches(w)
        seen.add(queries[paid_turn(w) % len(queries)].depart_date)
        if c < 6:
            first_week.add(queries[paid_turn(w) % len(queries)].depart_date.month)
    assert len(seen) == len(date_combos(w)) == 62
    assert first_week == {3, 4}


def test_two_routes_to_the_same_place_both_get_fares_when_fli_is_down(store):
    from datetime import date

    from butler_collector.sources.serpapi_source import FallbackSource

    class Down:
        name = "fli"

        def search(self, q):
            raise SourceError("shape changed")

    a = store.add_watch(destination="TFU", check_interval_hours=12)
    b = store.add_watch(destination="TFU", check_interval_hours=12)
    source = FallbackSource(Down(), FakeSource(), store=store, today=lambda: date(2026, 12, 2))
    run(store, source)
    for w in (a, b):
        dates = {o["depart_date"] for o in store.observations if o["watch_id"] == w["id"]}
        assert len(dates) == 2
        assert store.watches[w["id"]]["last_status"] == "partial"


def test_failed_check_is_retried_soon_but_not_forever(store):
    w = store.add_watch(destination="BKK", check_interval_hours=12)
    run(store, FakeSource(fail_on=range(1, 7)))
    assert store.watches[w["id"]]["next_check_at"] == (NOW + timedelta(hours=2)).isoformat()
    store.update_watch(w["id"], {"next_check_at": NOW.isoformat(), "consecutive_failures": 3})
    run(store, FakeSource(fail_on=range(1, 7)))
    assert store.watches[w["id"]]["next_check_at"] == (NOW + timedelta(hours=12)).isoformat()
