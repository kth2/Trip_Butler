"""Apply the Supabase migrations to a throwaway Postgres and insert real
collector output, so the SQL and the Python rows can't drift apart.

Skipped when Postgres binaries (initdb, pg_ctl, psql) aren't available.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
from datetime import date, datetime
from pathlib import Path

import pytest
from fli.models import Airline, Airport, FlightLeg, FlightResult

from butler_collector.models import Passengers, SearchQuery
from butler_collector.sources.fli_source import sellers_fields, strip_private, to_observations

MIGRATIONS = Path(__file__).resolve().parents[2] / "supabase" / "migrations"


def _pg_bin() -> Path | None:
    for cand in [os.environ.get("PG_BIN"), *sorted(Path("/usr/lib/postgresql").glob("*/bin"), reverse=True)]:
        if cand and (Path(cand) / "initdb").exists():
            return Path(cand)
    found = shutil.which("initdb")
    return Path(found).parent if found else None


PG_BIN = _pg_bin()

# The parts of a Supabase database the migrations rely on.
SUPABASE_STUB = """
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
"""

OWNER = "11111111-1111-1111-1111-111111111111"
STRANGER = "22222222-2222-2222-2222-222222222222"


def as_user(uid: str, sql: str) -> str:
    return (f"begin; set local role authenticated; "
            f"select set_config('request.jwt.claim.sub', '{uid}', true); {sql}; commit;")
pytestmark = pytest.mark.skipif(PG_BIN is None, reason="Postgres not installed")


@pytest.fixture(scope="module")
def psql():
    tmp = tempfile.mkdtemp()
    data, sock = os.path.join(tmp, "data"), os.path.join(tmp, "sock")
    os.makedirs(sock)
    user_args = []
    if os.geteuid() == 0:  # Postgres refuses to run as root
        shutil.chown(tmp, "postgres", "postgres")
        user_args = ["runuser", "-u", "postgres", "--"]
        for d in (data, sock):
            os.makedirs(d, exist_ok=True)
            shutil.chown(d, "postgres", "postgres")
    run = lambda *a: subprocess.run([*user_args, *a], check=True, capture_output=True, text=True)
    run(str(PG_BIN / "initdb"), "-D", data, "-A", "trust", "-U", "postgres")
    run(str(PG_BIN / "pg_ctl"), "-D", data, "-l", os.path.join(tmp, "pg.log"),
        "-o", f"-k {sock} -c listen_addresses=''", "-w", "start")

    def q(sql: str) -> str:
        return run(str(PG_BIN / "psql"), "-h", sock, "-U", "postgres", "-v", "ON_ERROR_STOP=1",
                   "-qAt", "-c", sql).stdout.strip()

    try:
        q(SUPABASE_STUB)
        for f in sorted(MIGRATIONS.glob("*.sql")):
            q(f.read_text())
        yield q
    finally:
        subprocess.run([*user_args, str(PG_BIN / "pg_ctl"), "-D", data, "-m", "immediate", "stop"],
                       capture_output=True)
        shutil.rmtree(tmp, ignore_errors=True)


def test_defaults_match_the_plan(psql):
    row = json.loads(psql("select row_to_json(p) from preferences p"))
    assert row["default_origins"] == []           # chosen on first launch, never assumed
    assert row["adults"] == 1
    assert row["budget_myr"] is None               # flexible
    assert row["trip_nights_min"] is None          # flexible
    assert row["check_interval_hours"] == 12
    assert row["baggage"] == "carry_on"
    assert row["score_weights"] == {"flight": 25, "hotel": 25, "experiences": 20, "transport": 15, "affordability": 15}


def test_test_fixture_mirrors_db_defaults(psql):
    from conftest import DB_DEFAULT_PREFERENCES

    row = json.loads(psql("select row_to_json(p) from preferences p"))
    for key, value in DB_DEFAULT_PREFERENCES.items():
        assert row[key] == value, key


def test_seeded_malaysian_airports(psql):
    codes = psql("select string_agg(iata_code, ',' order by iata_code) from airports where country_code='MY'").split(",")
    assert {"KUL", "PEN", "BKI", "KCH", "JHB", "SZB", "LGK"} <= set(codes)
    assert psql("select country_code from airports where iata_code='SIN'") == "SG"


def test_interval_below_three_hours_rejected(psql):
    with pytest.raises(subprocess.CalledProcessError):
        psql("update preferences set check_interval_hours = 2")
    psql("update preferences set check_interval_hours = 3")
    psql("update preferences set check_interval_hours = 12")
    wid = psql("insert into watches (destination, check_interval_hours) values ('NRT', 3) returning id").splitlines()[0]
    with pytest.raises(subprocess.CalledProcessError):
        psql(f"update watches set check_interval_hours = 1 where id = '{wid}'")
    # Exactly one interval rule per table: the old 6-hour ones are gone.
    for t in ("preferences", "watches", "hotel_watches"):
        n = psql(f"select count(*) from pg_constraint where conrelid = '{t}'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%check_interval_hours%'")
        assert n == "1", t
    psql(f"delete from watches where id = '{wid}'")


def test_target_price_column(psql):
    wid = psql("insert into watches (destination, target_price_myr) values ('HND', 899) returning id").splitlines()[0]
    assert psql(f"select target_price_myr from watches where id = '{wid}'") == "899.00"
    with pytest.raises(subprocess.CalledProcessError):
        psql(f"update watches set target_price_myr = 0 where id = '{wid}'")
    psql(f"delete from watches where id = '{wid}'")


def test_collector_rows_insert_cleanly(psql):
    wid = psql("insert into watches (destination, origins) values ('BKK', '{KUL}') returning id").splitlines()[0]
    rid = psql("insert into collector_runs (source) values ('fli') returning id").splitlines()[0]
    q = SearchQuery("KUL", "BKK", "round_trip", date(2027, 3, 10), date(2027, 3, 15), Passengers(2), "economy",
                    "any", "carry_on", 0, "MYR", 5)
    out = FlightResult(legs=[FlightLeg(airline=Airline.AK, flight_number="882", departure_airport=Airport.KUL,
                                       arrival_airport=Airport.BKK, departure_datetime=datetime(2027, 3, 10, 7),
                                       arrival_datetime=datetime(2027, 3, 10, 8, 10), duration=130)],
                       price=512.3, currency="MYR", duration=130, stops=0)
    back = FlightResult(legs=[FlightLeg(airline=Airline.AK, flight_number="883", departure_airport=Airport.BKK,
                                        arrival_airport=Airport.KUL, departure_datetime=datetime(2027, 3, 15, 9),
                                        arrival_datetime=datetime(2027, 3, 15, 12, 10), duration=130)],
                        price=None, duration=130, stops=0)
    rows = to_observations(q, [(out, back)], "https://example", lambda item: "https://www.google.com/travel/flights/booking?tfs=x")
    from fli.models import BookingOption
    rows[0].update(sellers_fields([BookingOption(vendor_name="AirAsia", is_airline_direct=True, price=512.3, currency="MYR", booking_url="https://airasia.example"),
                                   BookingOption(vendor_name="Trip.com", price=530, currency="MYR", booking_url="https://trip.example")]))
    rows = strip_private(rows)
    for r in rows:
        r.update(watch_id=wid, run_id=rid, observed_at="2026-12-02T04:00:00+00:00")
    payload = json.dumps(rows).replace("'", "''")
    cols = ",".join(rows[0].keys())
    psql(f"insert into flight_observations ({cols}) "
         f"select {cols} from json_populate_recordset(null::flight_observations, '{payload}')")
    got = json.loads(psql("select row_to_json(o) from flight_observations o"))
    assert float(got["price"]) == 512.3 and got["airlines"] == ["AK"] and got["return_date"] == "2027-03-15"
    assert got["airline_names"] == ["AirAsia"] and got["seller_name"] == "AirAsia" and got["seller_is_airline"] is True
    assert got["booking_url"].startswith("https://www.google.com/travel/flights/booking?") and len(got["sellers"]) == 2
    # Scores live in their own table and start empty.
    assert psql("select count(*) from flight_scores") == "0"
    psql("update collector_runs set status='ok', searches_attempted=1, observations_written=1")
    assert psql("select runs || '/' || ok_runs from collector_daily_health") == "1/1"


def test_first_account_owns_the_app_and_others_see_nothing(psql):
    psql(f"insert into auth.users values ('{OWNER}'), ('{STRANGER}')")
    assert psql(as_user(OWNER, "select claim_ownership()")).splitlines()[-1] == "t"
    assert psql(as_user(STRANGER, "select claim_ownership()")).splitlines()[-1] == "f"
    # Owner reads and edits settings and watches; the stranger gets nothing.
    assert psql(as_user(OWNER, "select count(*) from preferences")).splitlines()[-1] == "1"
    assert psql(as_user(STRANGER, "select count(*) from preferences")).splitlines()[-1] == "0"
    assert psql(as_user(STRANGER, "select count(*) from flight_observations")).splitlines()[-1] == "0"
    psql(as_user(OWNER, "update preferences set adults = 2"))
    psql(as_user(STRANGER, "update preferences set adults = 5"))
    assert psql("select adults from preferences") == "2"
    psql(as_user(OWNER, "insert into watches (destination) values ('NRT')"))
    with pytest.raises(subprocess.CalledProcessError):
        psql(as_user(STRANGER, "insert into watches (destination) values ('HND')"))
    # The app may read the public push key but never the private one.
    psql("insert into app_config (key, value, secret) values ('vapid_public_key','pub',false), ('vapid_private_key','priv',true)")
    assert psql(as_user(OWNER, "select string_agg(key, ',') from app_config")).splitlines()[-1] == "vapid_public_key"
    # Raw prices are read-only for the app: a delete matches no rows and an insert is refused.
    before = psql("select count(*) from flight_observations")
    psql(as_user(OWNER, "delete from flight_observations"))
    assert psql("select count(*) from flight_observations") == before != "0"
    with pytest.raises(subprocess.CalledProcessError):
        psql(as_user(OWNER, "insert into flight_scores (observation_id, engine_version, comparable_count, verdict, confidence) "
                            "select id, 'x', 0, 'buy', 'low' from flight_observations limit 1"))


def test_app_views_work(psql):
    best = psql("select origin || destination || ' ' || price from watch_best_current")
    assert best.startswith("KULBKK 512.3")
    assert psql("select count(*) from watch_price_daily") == "1"


def test_migrations_can_run_twice(psql):
    for f in sorted(MIGRATIONS.glob("*.sql")):
        psql(f.read_text())


def test_edited_route_hides_old_destination_fares(psql):
    wid = psql("insert into watches (destination, origins) values ('CTU', '{PEN}') returning id").splitlines()[0]
    psql(f"insert into flight_observations (watch_id, source, origin, destination, trip_type, depart_date, adults, cabin, price, currency) "
         f"values ('{wid}', 'fli', 'PEN', 'CTU', 'round_trip', '2027-01-10', 1, 'economy', 900, 'MYR')")
    assert psql(f"select destination from watch_best_current where watch_id = '{wid}'") == "CTU"
    psql(f"update watches set destination = 'TPE' where id = '{wid}'")
    assert psql(f"select count(*) from watch_best_current where watch_id = '{wid}'") == "0"
    assert psql(f"select count(*) from watch_price_daily where watch_id = '{wid}'") == "0"
    psql(f"insert into flight_observations (watch_id, source, origin, destination, trip_type, depart_date, adults, cabin, price, currency) "
         f"values ('{wid}', 'fli', 'PEN', 'TPE', 'round_trip', '2027-01-10', 1, 'economy', 700, 'MYR')")
    assert psql(f"select destination || price from watch_best_current where watch_id = '{wid}'") == "TPE700.00"


def test_chart_only_uses_the_current_group(psql):
    wid = psql("insert into watches (destination, origins) values ('TFU', '{PEN}') returning id").splitlines()[0]
    ins = ("insert into flight_observations (watch_id, source, origin, destination, trip_type, depart_date, adults, cabin, "
           "price, currency, observed_at) values ('{w}', 'fli', 'PEN', 'TFU', 'round_trip', '2027-03-02', {a}, 'economy', "
           "{p}, 'MYR', '{t}')")
    psql(ins.format(w=wid, a=1, p=1600, t="2026-12-15T05:00:00Z"))
    psql(ins.format(w=wid, a=2, p=3800, t="2026-12-18T05:00:00Z"))
    daily = f"select string_agg(min_price::int::text, ',' order by day_myt) from watch_price_daily where watch_id = '{wid}'"
    old = psql("select adults from preferences where id = 1")
    psql("update preferences set adults = 1 where id = 1")
    # Route leaves travellers blank: the Settings default (1 adult) decides.
    try:
        assert psql(daily) == "1600"
        psql("update preferences set adults = 2 where id = 1")
        assert psql(daily) == "3800"
        psql(f"update watches set adults = 1 where id = '{wid}'")
        assert psql(daily) == "1600"
    finally:
        psql(f"update preferences set adults = {old} where id = 1")


def test_day_details_and_price_insights(psql):
    wid = psql("insert into watches (destination, origins, adults) values ('ICN', '{KUL}', 1) returning id").splitlines()[0]
    old = json.dumps({"price_insights": {"lowest_price": 900, "typical_price_range": [950, 1300], "price_history": [[1766000000, 990]]}})
    new = json.dumps({"price_insights": {"lowest_price": 800, "typical_price_range": [950, 1300], "price_history": [[1766000000, 990], [1766086400, 800]]}})
    for depart, price, raw, at in [("2099-03-10", 900, old, "2026-12-18T05:00:00Z"), ("2099-03-10", 1000, old, "2026-12-18T05:00:00Z"),
                                   ("2099-03-10", 800, new, "2026-12-19T05:00:00Z"), ("2099-03-12", 850, "{}", "2026-12-19T06:00:00Z"),
                                   ("2020-03-10", 1200, new, "2026-12-20T05:00:00Z")]:
        psql(f"insert into flight_observations (watch_id, source, origin, destination, trip_type, depart_date, adults, cabin, price, currency, raw, observed_at) "
             f"values ('{wid}', 'serpapi', 'KUL', 'ICN', 'round_trip', '{depart}', 1, 'economy', {price}, 'MYR', '{raw}', '{at}')")
    assert psql(f"select string_agg(day_myt || ' ' || min_price::int || ' ' || fares || ' ' || depart_date, ', ' order by day_myt) "
                f"from watch_day_best where watch_id = '{wid}'") == \
        "2026-12-18 900 2 2099-03-10, 2026-12-19 800 2 2099-03-10, 2026-12-20 1200 1 2020-03-10"
    # Latest search per travel dates, and only dates still ahead.
    assert psql(f"select price::int || ' ' || lowest_price || ' ' || typical_low || ' ' || typical_high || ' ' || jsonb_array_length(price_history) "
                f"from watch_price_insights where watch_id = '{wid}'") == "800 800 950 1300 2"


def test_explore_tables_and_check_now(psql):
    assert psql(as_user(OWNER, "insert into explore_requests (depart_from, depart_to, budget_myr) values ('2027-03-01','2027-03-31',1500) returning status")).splitlines()[-1] == "pending"
    assert psql(as_user(STRANGER, "select count(*) from explore_requests")).splitlines()[-1] == "0"
    # Token is write-only: saved, reported as saved, never readable.
    assert psql(as_user(OWNER, "select github_token_saved()")).splitlines()[-1] == "f"
    psql(as_user(OWNER, "select set_github_token('ghp_secret')"))
    assert psql(as_user(OWNER, "select github_token_saved()")).splitlines()[-1] == "t"
    assert psql(as_user(OWNER, "select count(*) from app_config where key = 'github_token'")).splitlines()[-1] == "0"
    with pytest.raises(subprocess.CalledProcessError):
        psql(as_user(STRANGER, "select set_github_token('evil')"))
    assert psql(as_user(STRANGER, "select run_collector_now()")).splitlines()[-1] == "not_owner"
    # No repo recorded yet -> nothing sent.
    assert psql(as_user(OWNER, "select run_collector_now()")).splitlines()[-1] == "missing_token"
    psql("insert into app_config (key, value) values ('github_repo', 'kth2/Trip_Butler')")
    # pg_net isn't installed in this test database.
    assert psql(as_user(OWNER, "select run_collector_now()")).splitlines()[-1] == "unavailable"
    status = json.loads(psql(as_user(OWNER, "select collector_start_status()")).splitlines()[-1])
    assert status == {"token_saved": True, "last_start_at": None, "http_status": None, "error": None}
    assert psql(as_user(STRANGER, "select collector_start_status() is null")).splitlines()[-1] == "t"

    # A stand-in for pg_net: the request is kept, and GitHub's answer is shown.
    psql("""
      create schema net;
      create table net._http_response (id bigint primary key, status_code int, error_msg text);
      create sequence net.req_seq;
      create function net.http_post(url text, body jsonb, headers jsonb) returns bigint
        language sql as $$ select nextval('net.req_seq') $$;
    """)
    try:
        assert psql(as_user(OWNER, "select run_collector_now()")).splitlines()[-1] == "started"
        assert psql(as_user(OWNER, "select run_collector_now()")).splitlines()[-1] == "recently_started"
        req = psql("select value from app_config where key = 'last_dispatch_request'")
        psql(f"insert into net._http_response values ({req}, 401, null)")
        status = json.loads(psql(as_user(OWNER, "select collector_start_status()")).splitlines()[-1])
        assert status["http_status"] == 401 and status["last_start_at"]
    finally:
        psql("drop schema net cascade; delete from app_config where key in ('last_dispatch_at', 'last_dispatch_request')")


def test_hotel_tables_views_and_privacy(psql):
    hid = psql(as_user(OWNER, "insert into hotel_watches (city, checkin, checkout, min_stars) "
                              "values ('Bangkok', '2027-01-12', '2027-01-16', 4) returning id")).splitlines()[-1]
    assert psql(as_user(STRANGER, "select count(*) from hotel_watches")).splitlines()[-1] == "0"
    with pytest.raises(subprocess.CalledProcessError):
        psql(as_user(OWNER, "insert into hotel_watches (city, checkin, checkout) values ('X', '2027-01-16', '2027-01-12')"))
    oid = psql(f"insert into hotel_observations (hotel_watch_id, city, checkin, checkout, nights, adults, hotel_name, "
               f"price_total, currency, sellers) values ('{hid}', 'Bangkok', '2027-01-12', '2027-01-16', 4, 2, "
               f"'Centara Life', 239, 'USD', '[{{\"name\":\"Agoda\",\"price\":230}}]') returning id").splitlines()[0]
    psql(f"insert into hotel_scores (observation_id, engine_version, total_myr, nightly_myr, verdict, confidence) "
         f"values ({oid}, 'h1', 1075.5, 268.88, 'not_enough_data', 'low')")
    assert psql(as_user(OWNER, "select hotel_name || ' ' || total_myr from hotel_best_current")).splitlines()[-1] == "Centara Life 1075.50"
    assert psql(as_user(STRANGER, "select count(*) from hotel_best_current")).splitlines()[-1] == "0"
    assert psql(as_user(OWNER, "select count(*) from hotel_price_daily")).splitlines()[-1] == "1"
    psql(f"insert into alerts (hotel_watch_id, hotel_observation_id, title, price, currency, verdict) "
         f"values ('{hid}', {oid}, 'Buy', 1075.5, 'MYR', 'buy')")
    psql(as_user(OWNER, f"update hotel_watches set active = false, booked_at = now(), booked_price = 1000 where id = '{hid}'"))
    assert psql(f"select active from hotel_watches where id = '{hid}'") == "f"


def test_hotel_choice_and_plans(psql):
    sites = json.loads(psql("select booking_sites from preferences"))
    assert [s["name"] for s in sites] == ["Agoda", "Booking.com", "Trip.com", "Hostelworld"]
    assert all(s["on"] and s["url"].startswith("https://") for s in sites)
    assert psql("select plan_stops_per_day || ' ' || plan_radius_km from preferences") == "4 8"
    psql(as_user(OWNER, "insert into hotel_profiles (name_key, hotel_name, city, official_url, shortlisted) values "
                        "('star hostel taichung parklane', 'Star Hostel Taichung Parklane', 'Taichung', 'https://example.tw', true)"))
    # One profile per hotel: saving again updates it.
    psql(as_user(OWNER, "insert into hotel_profiles (name_key, hotel_name, lat, lon) values "
                        "('star hostel taichung parklane', 'Star Hostel Taichung Parklane', 24.14, 120.68) "
                        "on conflict (name_key) do update set lat = excluded.lat, lon = excluded.lon"))
    assert psql("select count(*) || ' ' || lat || ' ' || shortlisted from hotel_profiles group by lat, shortlisted") == "1 24.14 true"
    with pytest.raises(subprocess.CalledProcessError):
        psql(as_user(OWNER, "insert into hotel_profiles (name_key, hotel_name, official_url) values ('x', 'X', 'javascript:alert(1)')"))
    hid = psql("select id from hotel_watches limit 1")
    psql(as_user(OWNER, f"insert into hotel_quotes (hotel_watch_id, hotel_name, seller, price_total, currency, total_myr, fx_rate) "
                        f"values ('{hid}', 'Star Hostel Taichung Parklane', 'Official site', 5600, 'TWD', 784, 0.14)"))
    pid = psql(as_user(OWNER, "insert into trip_plans (city, start_date, end_date, days) values "
                              "('Taichung', '2027-03-10', '2027-03-14', '[{\"date\":\"2027-03-10\",\"items\":[]}]') returning id")).splitlines()[-1]
    assert psql(as_user(OWNER, f"select jsonb_array_length(days) from trip_plans where id = '{pid}'")).splitlines()[-1] == "1"
    for t in ("hotel_profiles", "hotel_quotes", "trip_plans"):
        assert psql(as_user(STRANGER, f"select count(*) from {t}")).splitlines()[-1] == "0"
    with pytest.raises(subprocess.CalledProcessError):
        psql(as_user(STRANGER, "insert into trip_plans (city, start_date, end_date) values ('X', '2027-01-01', '2027-01-02')"))
    with pytest.raises(subprocess.CalledProcessError):
        psql(as_user(OWNER, "insert into trip_plans (city, start_date, end_date) values ('Taichung', '2027-03-14', '2027-03-10')"))
    # Removing a hotel watch keeps its plan, unlinked; its quotes go with it.
    psql(as_user(OWNER, f"update trip_plans set hotel_watch_id = '{hid}' where id = '{pid}'"))
    psql(as_user(OWNER, f"delete from hotel_watches where id = '{hid}'"))
    assert psql(f"select hotel_watch_id is null from trip_plans where id = '{pid}'") == "t"
    assert psql("select count(*) from hotel_quotes") == "0"


def test_trip_flight_times_best_then_booked(psql):
    wid = psql("insert into watches (destination, origins) values ('RMQ', '{KUL}') returning id").splitlines()[0]
    rid = psql("insert into collector_runs (source) values ('fli') returning id").splitlines()[0]
    ids = []
    for price, arrive in ((900, "2027-03-10 13:20"), (700, "2027-03-11 05:40")):
        ids.append(psql(
            f"insert into flight_observations (watch_id, run_id, source, origin, destination, trip_type, depart_date, return_date, "
            f"adults, cabin, price, currency, arrive_time, return_depart_time) values ('{wid}', '{rid}', 'fli', 'KUL', 'RMQ', "
            f"'round_trip', '2027-03-10', '2027-03-14', 1, 'economy', {price}, 'MYR', '{arrive}', '2027-03-15 01:30') returning id"
        ).splitlines()[0])
    row = json.loads(psql(f"select row_to_json(t) from trip_flight_times t where watch_id = '{wid}'"))
    assert (row["observation_id"], row["booked"], row["arrive_time"]) == (int(ids[1]), False, "2027-03-11T05:40:00")
    psql(f"update watches set booked_observation_id = {ids[0]}, booked_at = now() where id = '{wid}'")
    row = json.loads(psql(f"select row_to_json(t) from trip_flight_times t where watch_id = '{wid}'"))
    assert (row["observation_id"], row["booked"]) == (int(ids[0]), True)
    assert psql(as_user(STRANGER, f"select count(*) from trip_flight_times")).splitlines()[-1] == "0"
    prefs = json.loads(psql("select row_to_json(p) from preferences p"))
    assert (prefs["stay_checkin_hour"], prefs["stay_checkout_hour"], prefs["stay_night_before_hour"], prefs["airport_buffer_minutes"]) == (15, 12, 6, 180)


def test_old_alerts_dismiss_themselves(psql):
    assert psql("select alert_auto_dismiss_days from preferences") == "3"
    psql("insert into alerts (title, created_at) values ('old', now() - interval '4 days'), ('new', now() - interval '1 day')")
    assert psql("select dismiss_stale_alerts()") == "1"
    assert psql("select string_agg(title, ',') from alerts where dismissed_at is null") == "new"
    psql("update preferences set alert_auto_dismiss_days = 0")
    psql("insert into alerts (title, created_at) values ('older', now() - interval '9 days')")
    assert psql("select dismiss_stale_alerts()") == "0"
    psql("update preferences set alert_auto_dismiss_days = 3")
    psql("delete from alerts")


def test_best_by_stops_shows_direct_next_to_one_stop(psql):
    wid = psql("insert into watches (destination, origins, max_stops) values ('NRT', '{KUL}', 'one_stop') returning id").splitlines()[0]
    old = psql("insert into collector_runs (source) values ('fli') returning id").splitlines()[0]
    rid = psql("insert into collector_runs (source) values ('fli') returning id").splitlines()[0]

    def fare(run, price, stops, minutes, out=None, back=None, at="2026-12-18 04:00+00"):
        raw = "null" if out is None else f"""'{{"outbound": {{"stops": {out}}}, "return": {{"stops": {back}}}}}'"""
        psql(f"insert into flight_observations (watch_id, run_id, source, origin, destination, trip_type, depart_date, return_date, "
             f"adults, cabin, price, currency, stops, duration_minutes, raw, observed_at) values ('{wid}', '{run}', 'fli', 'KUL', 'NRT', "
             f"'round_trip', '2027-03-10', '2027-03-15', 1, 'economy', {price}, 'MYR', {stops}, {minutes}, {raw}, '{at}')")

    fare(old, 100, 0, 400, at="2026-12-17 04:00+00")  # an older check is ignored
    fare(rid, 900, 2, 1500, 1, 1)
    fare(rid, 950, 1, 1100, 1, 0)
    fare(rid, 1400, 0, 880, 0, 0)
    fare(rid, 1500, 0, 860, 0, 0)
    got = psql(f"select leg_stops || ':' || price || ':' || fastest_minutes from watch_best_by_stops where watch_id = '{wid}' order by leg_stops")
    assert got.splitlines() == ["0:1400.00:860", "1:900.00:1100"]
    assert psql(as_user(STRANGER, "select count(*) from watch_best_by_stops")).splitlines()[-1] == "0"
