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
from butler_collector.sources.fli_source import to_observations

MIGRATIONS = Path(__file__).resolve().parents[2] / "supabase" / "migrations"


def _pg_bin() -> Path | None:
    for cand in [os.environ.get("PG_BIN"), *sorted(Path("/usr/lib/postgresql").glob("*/bin"), reverse=True)]:
        if cand and (Path(cand) / "initdb").exists():
            return Path(cand)
    found = shutil.which("initdb")
    return Path(found).parent if found else None


PG_BIN = _pg_bin()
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


def test_interval_below_six_hours_rejected(psql):
    with pytest.raises(subprocess.CalledProcessError):
        psql("update preferences set check_interval_hours = 1")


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
    rows = to_observations(q, [(out, back)], "https://example")
    for r in rows:
        r.update(watch_id=wid, run_id=rid, observed_at="2026-12-02T04:00:00+00:00")
    payload = json.dumps(rows).replace("'", "''")
    cols = ",".join(rows[0].keys())
    psql(f"insert into flight_observations ({cols}) "
         f"select {cols} from json_populate_recordset(null::flight_observations, '{payload}')")
    got = json.loads(psql("select row_to_json(o) from flight_observations o"))
    assert float(got["price"]) == 512.3 and got["airlines"] == ["AK"] and got["return_date"] == "2027-03-15"
    # Scores live in their own table and start empty.
    assert psql("select count(*) from flight_scores") == "0"
    psql("update collector_runs set status='ok', searches_attempted=1, observations_written=1")
    assert psql("select runs || '/' || ok_runs from collector_daily_health") == "1/1"
