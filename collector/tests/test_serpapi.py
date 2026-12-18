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


def test_fallback_is_capped():
    src = FallbackSource(Failing(), Ok(), max_calls=2)
    assert src.search(Q) == [{"price": 1}]
    assert src.search(Q) == [{"price": 1}]
    with pytest.raises(SourceError):
        src.search(Q)
    with pytest.raises(SourceError):
        FallbackSource(Failing(), None).search(Q)
