from datetime import date

import httpx
import pytest

from butler_collector.models import Passengers, SearchQuery
from butler_collector.sources.base import SourceError
from butler_collector.sources.serpapi_source import FallbackSource, SerpApiSource

Q = SearchQuery("KUL", "NRT", "one_way", date(2027, 4, 2), None, Passengers(2), "economy", "any",
                "carry_on", 0, "MYR", 3)

DATA = {
    "best_flights": [
        {"price": 1450, "total_duration": 420, "flights": [
            {"flight_number": "D7 522", "departure_airport": {"id": "KUL", "time": "2027-04-02 23:45"},
             "arrival_airport": {"id": "NRT", "time": "2027-04-03 07:45"}}]},
    ],
    "other_flights": [
        {"price": 1200, "total_duration": 600, "flights": [
            {"flight_number": "MH 70", "departure_airport": {"id": "KUL", "time": "2027-04-02 09:00"}},
            {"flight_number": "JL 30", "arrival_airport": {"id": "NRT", "time": "2027-04-02 22:00"}}]},
    ],
    "price_insights": {"typical_price_range": [1300, 1900]},
}


def test_serpapi_rows_and_request():
    seen = {}

    def handler(req):
        seen.update(dict(req.url.params))
        return httpx.Response(200, json=DATA)

    rows = SerpApiSource("k", httpx.Client(transport=httpx.MockTransport(handler))).search(Q)
    assert seen["departure_id"] == "KUL" and seen["type"] == "2" and seen["adults"] == "2" and seen["currency"] == "MYR"
    assert [r["price"] for r in rows] == [1200, 1450]
    assert rows[0]["airlines"] == ["MH", "JL"] and rows[0]["stops"] == 1 and rows[0]["source"] == "serpapi"
    assert rows[0]["raw"]["price_insights"]["typical_price_range"] == [1300, 1900]


def test_serpapi_error_is_source_error():
    src = SerpApiSource("k", httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(401, json={"error": "Invalid API key"}))))
    with pytest.raises(SourceError, match="Invalid API key"):
        src.search(Q)


class Failing:
    name = "fli"

    def search(self, q):
        raise SourceError("blocked")


class Ok:
    name = "serpapi"

    def search(self, q):
        return [{"price": 1}]


def _q(dest, day=2):
    return SearchQuery("KUL", dest, "one_way", date(2027, 4, day), None, Passengers(2), "economy", "any",
                       "carry_on", 0, "MYR", 3)


def test_fallback_is_capped():
    src = FallbackSource(Failing(), Ok(), max_calls=2)
    assert src.search(_q("NRT")) == [{"price": 1}]
    assert src.search(_q("BKK")) == [{"price": 1}]
    with pytest.raises(SourceError):
        src.search(_q("TPE"))
    with pytest.raises(SourceError):
        FallbackSource(Failing(), None).search(Q)


def test_fallback_once_per_route_per_run():
    src = FallbackSource(Failing(), Ok(), max_calls=5)
    assert src.search(_q("NRT", 2)) == [{"price": 1}]
    with pytest.raises(SourceError):
        src.search(_q("NRT", 9))


class Counting:
    name = "fli"

    def __init__(self, fail=True):
        self.calls, self.fail = 0, fail

    def search(self, q):
        self.calls += 1
        if self.fail:
            raise SourceError("shape changed")
        return [{"price": 2}]


def test_primary_skipped_after_repeated_failures():
    primary = Counting()
    src = FallbackSource(primary, None, trip_after=3)
    for d in range(1, 7):
        with pytest.raises(SourceError):
            src.search(_q("NRT", d))
    assert primary.calls == 3


def test_primary_success_resets_failure_count():
    primary = Counting()
    src = FallbackSource(primary, None, trip_after=2)
    with pytest.raises(SourceError):
        src.search(Q)
    primary.fail = False
    assert src.search(Q) == [{"price": 2}]
    primary.fail = True
    with pytest.raises(SourceError):
        src.search(Q)
    assert primary.calls == 3  # still trying: the failures were not in a row


class Cfg:
    def __init__(self, values=None):
        self.values = dict(values or {})

    def get_config(self, keys):
        return {k: self.values[k] for k in keys if k in self.values}

    def set_config(self, key, value, secret):
        self.values[key] = value


def test_monthly_budget_is_counted_and_spread():
    cfg = Cfg()
    # 30 Apr: one day left, 240 to spend -> plenty today.
    src = FallbackSource(Failing(), Ok(), max_calls=10, store=cfg, today=lambda: date(2027, 4, 30))
    for dest in ("NRT", "BKK", "TPE"):
        assert src.search(_q(dest)) == [{"price": 1}]
    assert cfg.values["serpapi_calls_2027-04"] == "3" and cfg.values["serpapi_calls_2027-04-30"] == "3"


def test_daily_share_and_month_limit():
    # 1 Apr: 30 days left, 240 left -> 8 a day; 8 already used today.
    cfg = Cfg({"serpapi_calls_2027-04": "8", "serpapi_calls_2027-04-01": "8"})
    src = FallbackSource(Failing(), Ok(), store=cfg, today=lambda: date(2027, 4, 1))
    with pytest.raises(SourceError, match="allowance"):
        src.search(_q("NRT"))
    cfg = Cfg({"serpapi_calls_2027-04": "240"})
    src = FallbackSource(Failing(), Ok(), store=cfg, today=lambda: date(2027, 4, 20))
    with pytest.raises(SourceError, match="allowance"):
        src.search(_q("NRT"))


def _days(n, dest="NRT"):
    return [_q(dest, d) for d in range(1, n + 1)]


def _paid(src, queries):
    got = []
    for q in queries:
        try:
            src.search(q)
            got.append(q.depart_date.day)
        except SourceError:
            pass
    return got


def test_two_checks_of_the_same_route_share_the_day():
    # 1 Apr: 8 searches for today, 4 route checks a day -> 2 for each check.
    cfg = Cfg()
    src = FallbackSource(Failing(), Ok(), store=cfg, today=lambda: date(2027, 4, 1))
    queries = _days(6)
    src.begin_check(queries, 0, 4)
    assert _paid(src, queries) == [1, 4]
    src.begin_check(queries, 1, 4)
    assert _paid(src, queries) == [2, 5]
    assert cfg.values["serpapi_calls_2027-04"] == "4"


def test_every_check_gets_one_until_the_day_is_spent():
    cfg = Cfg({"serpapi_calls_2027-04": "7", "serpapi_calls_2027-04-01": "7"})
    src = FallbackSource(Failing(), Ok(), store=cfg, today=lambda: date(2027, 4, 1))
    queries = _days(6)
    src.begin_check(queries, 3, 40)
    assert _paid(src, queries) == [4]
    src.begin_check(queries, 4, 40)
    assert _paid(src, queries) == []  # the day's 8 are used


def test_month_end_burst_is_limited():
    src = FallbackSource(Failing(), Ok(), store=Cfg(), today=lambda: date(2027, 4, 30))
    assert src._allowance() == (0, 0, 16)


def test_ruled_out_airlines_do_not_use_up_the_places():
    from dataclasses import replace

    def opt(code, price):
        return {"price": price, "total_duration": 400, "flights": [{"flight_number": f"{code} 1"}]}

    data = {"other_flights": [opt("AK", 100 + i) for i in range(5)] + [opt("MH", 300 + i) for i in range(3)]}
    src = SerpApiSource("k", httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, json=data))))
    rows = src.search(replace(Q, airlines_blocked=("AK",)))
    assert [r["price"] for r in rows] == [300, 301, 302]
