from datetime import date, datetime, timezone

from butler_collector.hotels import follow_flight, run_hotels
from butler_collector.stay import stay_from_flight

PREFS = {"stay_checkin_hour": 15, "stay_checkout_hour": 12, "stay_night_before_hour": 6, "airport_buffer_minutes": 180,
         "arrival_transfer_minutes": 90}


def flight(arrive=None, ret=None, **kw):
    return {"depart_date": "2027-03-10", "return_date": "2027-03-14", "arrive_time": arrive, "return_depart_time": ret, **kw}


def test_daytime_flights():
    s = stay_from_flight(flight("2027-03-10T13:20:00", "2027-03-14T14:05:00"), PREFS)
    assert (s.checkin, s.checkout) == (date(2027, 3, 10), date(2027, 3, 14))
    assert s.notes[0] == "You land Wed 10 Mar at 13:20."


def test_early_landing_books_the_night_before():
    s = stay_from_flight(flight("2027-03-11T05:40:00", "2027-03-14T14:05:00"), PREFS)
    assert s.checkin == date(2027, 3, 10)
    assert "night before" in s.note
    off = stay_from_flight(flight("2027-03-11T05:40:00", None), {**PREFS, "stay_night_before_hour": 0})
    assert off.checkin == date(2027, 3, 11)
    assert "early check-in" in off.note  # 05:40 is long before 15:00


def test_morning_landing_mentions_the_wait():
    s = stay_from_flight(flight("2027-03-10T08:10:00", "2027-03-14T14:05:00"), PREFS)
    assert s.checkin == date(2027, 3, 10)
    assert "about 5.5 hours before the usual 15:00 check-in" in s.note


def test_late_night_flight_home_checks_out_the_day_before():
    s = stay_from_flight(flight("2027-03-10T13:20:00", "2027-03-15T01:30:00"), PREFS)
    assert s.checkout == date(2027, 3, 14)
    assert "evening before" in s.note


def test_evening_flight_home_mentions_late_checkout():
    s = stay_from_flight(flight("2027-03-10T13:20:00", "2027-03-14T21:30:00"), PREFS)
    assert s.checkout == date(2027, 3, 14)
    assert "late check-out" in s.note


def test_no_times_uses_the_dates_and_one_way_has_no_checkout():
    s = stay_from_flight(flight(), PREFS)
    assert (s.checkin, s.checkout) == (date(2027, 3, 10), date(2027, 3, 14))
    one = stay_from_flight({"depart_date": "2027-03-10", "arrive_time": "2027-03-10T16:00:00"}, PREFS)
    assert one.checkout is None
    assert stay_from_flight({}, PREFS) is None


def test_follow_flight_moves_the_watch_and_compares_only_same_dates(store, monkeypatch):
    store.prefs.update(PREFS)
    store.trip_flights["trip1"] = flight("2027-03-11T05:40:00", "2027-03-15T01:30:00")
    wid = store.add_hotel_watch(trip_watch_id="trip1", follow_flight=True, city="Taichung",
                                checkin="2027-03-01", checkout="2027-03-03")
    today = date(2026, 12, 8)
    moved = follow_flight(store, store.hotel_watches[wid], store.prefs, today)
    assert moved["checkin"] == "2027-03-10" and moved["checkout"] == "2027-03-14"
    assert "night before" in moved["dates_note"]
    # Not following: nothing changes.
    other = store.add_hotel_watch(trip_watch_id="trip1", follow_flight=False)
    assert follow_flight(store, store.hotel_watches[other], store.prefs, today) == {}
    # No price for the route yet.
    lone = store.add_hotel_watch(trip_watch_id="nope", follow_flight=True)
    assert "once the route has a price" in follow_flight(store, store.hotel_watches[lone], store.prefs, today)["dates_note"]

    class Source:
        name = "google_hotels"
        seen = []

        def search(self, city, checkin, checkout, adults):
            self.seen.append((checkin, checkout))
            return [{"hotel_name": "Star Hostel", "price_total": 200.0, "currency": "USD", "price_nightly": 50.0}]

        def sellers(self, url):
            return []

    del store.hotel_watches[other], store.hotel_watches[lone]
    # An old price for other dates must not count as history for the new dates.
    store.hotel_observations.append({"id": 999, "hotel_watch_id": wid, "checkin": "2027-03-01", "checkout": "2027-03-03"})
    store.hotel_scores.append({"observation_id": 999, "total_myr": 100.0})
    src = Source()
    run_hotels(store, src, now=datetime(2026, 12, 8, 4, tzinfo=timezone.utc), sleep=lambda s: None, fx_fetch=lambda c: {"rates": {"MYR": 4.5}})
    assert src.seen == [(date(2027, 3, 10), date(2027, 3, 14))]
    assert store.hotel_watches[wid]["checkin"] == "2027-03-10"
    assert "First check for this stay" in " ".join(store.hotel_scores[-1]["reasons"])
