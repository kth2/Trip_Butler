from datetime import date, datetime

import pytest
from fli.models import Airline, Airport, FlightLeg, FlightResult, MaxStops, SeatType, TripType

from butler_collector.models import Passengers, SearchQuery
from butler_collector.sources.base import SourceError
from butler_collector.sources.fli_source import FliSource, build_filters, to_observations


def query(**kw):
    base = dict(
        origin="KUL", destination="BKK", trip_type="round_trip", depart_date=date(2027, 3, 10),
        return_date=date(2027, 3, 15), passengers=Passengers(2, 1), cabin="economy",
        max_stops="one_stop", baggage="checked", checked_bags=1, currency="MYR", max_results=2,
    )
    base.update(kw)
    return SearchQuery(**base)


def leg(airline, num, frm, to, dep, arr, minutes):
    return FlightLeg(
        airline=airline, flight_number=num, departure_airport=frm, arrival_airport=to,
        departure_datetime=dep, arrival_datetime=arr, duration=minutes,
    )


def result(price, airline=Airline.AK, out=True, stops=0):
    if out:
        legs = [leg(airline, "882", Airport.KUL, Airport.BKK, datetime(2027, 3, 10, 7, 0), datetime(2027, 3, 10, 8, 10), 130)]
    else:
        legs = [leg(airline, "883", Airport.BKK, Airport.KUL, datetime(2027, 3, 15, 9, 0), datetime(2027, 3, 15, 12, 10), 130)]
    return FlightResult(legs=legs, price=price, currency="MYR", duration=130, stops=stops)


def test_build_filters_round_trip():
    f = build_filters(query())
    assert f.trip_type == TripType.ROUND_TRIP
    assert f.stops == MaxStops.ONE_STOP_OR_FEWER
    assert f.seat_type == SeatType.ECONOMY
    assert f.passenger_info.adults == 2 and f.passenger_info.children == 1
    assert len(f.flight_segments) == 2
    assert f.flight_segments[1].travel_date == "2027-03-15"


def test_unknown_airport_is_a_source_error():
    with pytest.raises(SourceError, match="QQQ"):
        build_filters(query(destination="QQQ"))


def test_round_trip_rows_take_price_from_outbound_and_rank_cheapest_first():
    results = [
        (result(900.0), result(None, out=False)),
        (result(450.5, airline=Airline.FD), result(None, airline=Airline.FD, out=False)),
        (result(700.0), result(None, out=False)),
    ]
    rows = to_observations(query(), results, "https://verify")
    assert [r["price"] for r in rows] == [450.5, 700.0]  # max_results = 2
    top = rows[0]
    assert top["rank_in_search"] == 1
    assert top["airlines"] == ["FD"]
    assert top["flight_numbers"] == ["FD882", "FD883"]
    assert top["duration_minutes"] == 260
    assert top["return_date"] == "2027-03-15"
    assert top["return_depart_time"] == "2027-03-15T09:00:00"
    assert top["adults"] == 2 and top["children"] == 1
    assert top["bags_wanted"] == "checked" and top["checked_bags_wanted"] == 1
    assert top["price_includes_bags"] is False
    assert top["verify_url"] == "https://verify"
    assert top["raw"]["outbound"]["price"] == 450.5


def test_results_without_price_are_dropped():
    q = query(trip_type="one_way", return_date=None)
    rows = to_observations(q, [result(None), result(199.0)], "u")
    assert len(rows) == 1 and rows[0]["price"] == 199.0 and rows[0]["return_date"] is None


class FakeClient:
    def __init__(self, results=None, exc=None):
        self.results, self.exc, self.calls = results, exc, []

    def search(self, filters, top_n, currency, country):
        self.calls.append((filters, top_n, currency, country))
        if self.exc:
            raise self.exc
        return self.results


def test_source_asks_for_myr_and_wraps_errors():
    client = FakeClient(results=[result(300.0)])
    rows = FliSource(client=client).search(query(trip_type="one_way", return_date=None))
    assert rows[0]["price"] == 300.0
    assert client.calls[0][2] == "MYR"
    assert "google.com/travel/flights" in rows[0]["verify_url"]
    with pytest.raises(SourceError, match="ConnectionError"):
        FliSource(client=FakeClient(exc=ConnectionError("blocked"))).search(query())


def test_sellers_pick_cheapest_and_airline_wins_tie():
    from types import SimpleNamespace as NS

    from butler_collector.sources.fli_source import sellers_fields

    got = sellers_fields([
        NS(vendor_name="Trip.com", price=500, currency="myr", is_airline_direct=False, booking_url="https://t", google_click_url=None, fare_name=None),
        NS(vendor_name="AirAsia", price=500, currency="MYR", is_airline_direct=True, booking_url=None, google_click_url="https://g", fare_name="Value"),
        NS(vendor_name="NoPrice", price=None, currency="MYR", is_airline_direct=False, booking_url="x", google_click_url=None, fare_name=None),
    ])
    assert got["seller_name"] == "AirAsia" and got["seller_is_airline"] and got["seller_url"] == "https://g"
    assert [s["name"] for s in got["sellers"]] == ["AirAsia", "Trip.com"]
    assert sellers_fields([]) is None


def test_add_sellers_only_asks_for_the_cheapest_and_never_fails():
    from butler_collector.runner import add_sellers

    asked = []

    class Src:
        def sellers(self, row):
            asked.append(row["price"])
            return {"seller_name": "MAS"}

    rows = [{"price": 300, "_ref": 1}, {"price": 200, "_ref": 2}, {"price": 100}]
    add_sellers(Src(), rows)
    assert asked == [200] and rows[1]["seller_name"] == "MAS"

    class Broken:
        def sellers(self, row):
            raise RuntimeError("boom")

    add_sellers(Broken(), [{"price": 1, "_ref": 1}])  # no exception
