import json

import httpx
import pytest

from butler_collector.airports import parse_airports
from butler_collector.cli import PREFERENCE_FIELDS, build_parser, parse_assignments, watch_fields_from_args
from butler_collector.store import StoreError, SupabaseStore, normalize_url

CSV = """id,ident,type,name,latitude_deg,longitude_deg,elevation_ft,continent,iso_country,iso_region,municipality,scheduled_service,icao_code,iata_code,gps_code,local_code,home_link,wikipedia_link,keywords
1,WMKK,large_airport,Kuala Lumpur International Airport,2.745,101.709,69,AS,MY,MY-10,Sepang,yes,WMKK,KUL,WMKK,,,,
2,WMKP,large_airport,Penang International Airport,5.297,100.276,11,AS,MY,MY-07,Penang,yes,WMKP,PEN,WMKP,,,,
3,WMXX,heliport,Some Heliport,1,1,1,AS,MY,MY-10,X,no,,HHH,,,,,
4,WMYY,small_airport,No Code Strip,1,1,1,AS,MY,MY-10,X,no,,,,,,,
5,WSSS,large_airport,Singapore Changi Airport,1.35,103.99,22,AS,SG,SG-04,Singapore,yes,WSSS,SIN,WSSS,,,,
6,VTBS,large_airport,Suvarnabhumi Airport,13.68,100.74,5,AS,TH,TH-10,Bangkok,yes,VTBS,BKK,VTBS,,,,
"""


def test_parse_airports_filters_by_country_and_type():
    rows = parse_airports(CSV, ["MY"])
    assert [r["iata_code"] for r in rows] == ["KUL", "PEN"]
    assert rows[0]["scheduled_service"] is True
    assert rows[0]["latitude"] == pytest.approx(2.745)
    assert [r["iata_code"] for r in parse_airports(CSV, ["MY", "SG"])] == ["KUL", "PEN", "SIN"]
    # Destinations: every scheduled airport worldwide is added for search.
    assert [r["iata_code"] for r in parse_airports(CSV, ["MY"], destinations=True)] == ["BKK", "KUL", "PEN", "SIN"]


def make_store(handler):
    client = httpx.Client(transport=httpx.MockTransport(handler))
    return SupabaseStore("https://x.supabase.co", "service-key", client=client)


def test_store_sends_service_key_and_filters_due_watches():
    seen = {}

    def handler(request):
        seen["url"] = str(request.url)
        seen["auth"] = request.headers["authorization"]
        return httpx.Response(200, json=[{"id": "w1"}])

    from datetime import datetime, timezone

    rows = make_store(handler).due_watches(datetime(2026, 12, 2, tzinfo=timezone.utc), 10)
    assert rows == [{"id": "w1"}]
    assert seen["auth"] == "Bearer service-key"
    assert "/rest/v1/watches" in seen["url"] and "active=is.true" in seen["url"]
    assert "next_check_at=lte.2026-12-02T00%3A00%3A00%2B00%3A00" in seen["url"]


def test_new_style_secret_key_goes_only_in_apikey_header():
    seen = {}

    def handler(request):
        seen.update(request.headers)
        return httpx.Response(200, json=[{"id": 1}])

    client = httpx.Client(transport=httpx.MockTransport(handler))
    SupabaseStore("https://x.supabase.co", "sb_secret_abc", client=client).get_preferences()
    assert seen["apikey"] == "sb_secret_abc" and "authorization" not in seen


def test_store_bulk_inserts_observations_and_raises_on_error():
    bodies = []

    def ok(request):
        body = json.loads(request.content)
        bodies.append(body)
        assert request.headers["prefer"] == "return=representation"
        return httpx.Response(201, json=[{**r, "id": i} for i, r in enumerate(body, 1)])

    assert make_store(ok).insert_observations([{"price": 1}, {"price": 2}]) == [{"price": 1, "id": 1}, {"price": 2, "id": 2}]
    assert bodies == [[{"price": 1}, {"price": 2}]]
    assert make_store(ok).insert_observations([]) == []

    with pytest.raises(StoreError, match="401"):
        make_store(lambda r: httpx.Response(401, text="bad key")).get_preferences()


def test_comparables_query_uses_both_date_bounds():
    from datetime import date, datetime, timezone

    seen = {}

    def handler(request):
        seen["params"] = request.url.params.multi_items()
        return httpx.Response(200, json=[])

    o = {"origin": "KUL", "destination": "BKK", "trip_type": "round_trip", "cabin": "economy", "adults": 2}
    make_store(handler).comparable_observations(o, date(2027, 3, 1), date(2027, 3, 31), datetime(2026, 6, 1, tzinfo=timezone.utc))
    p = seen["params"]
    assert ("depart_date", "gte.2027-03-01") in p and ("depart_date", "lte.2027-03-31") in p
    assert ("adults", "eq.2") in p and ("rank_in_search", "eq.1") in p


def test_settings_assignments_parse_types():
    out = parse_assignments(
        ["default_origins=kul, pen", "adults=2", "budget_myr=flexible", "check_interval_hours=6", "flexible_nights_options=4,6"],
        PREFERENCE_FIELDS,
    )
    assert out == {
        "default_origins": ["KUL", "PEN"], "adults": 2, "budget_myr": None,
        "check_interval_hours": 6, "flexible_nights_options": [4, 6],
    }
    with pytest.raises(SystemExit):
        parse_assignments(["nope=1"], PREFERENCE_FIELDS)
    with pytest.raises(SystemExit):
        parse_assignments(["cabin=luxury"], PREFERENCE_FIELDS)


def test_watch_add_only_sets_what_was_given():
    args = build_parser().parse_args(["watch", "add", "--to", "nrt"])
    assert watch_fields_from_args(args) == {"destination_type": "airport", "destination": "NRT", "trip_type": "round_trip"}
    args = build_parser().parse_args(
        ["watch", "add", "--to", "TPE", "--from", "kul,bki", "--one-way", "--dates", "2027-04-01..2027-04-20",
         "--adults", "2", "--interval", "6", "--nights", "4-7"]
    )
    f = watch_fields_from_args(args)
    assert f["origins"] == ["KUL", "BKI"] and f["trip_type"] == "one_way"
    assert (f["depart_from"], f["depart_to"]) == ("2027-04-01", "2027-04-20")
    assert (f["trip_nights_min"], f["trip_nights_max"]) == (4, 7)
    assert f["adults"] == 2 and f["check_interval_hours"] == 6


@pytest.mark.parametrize("raw", [
    "https://x.supabase.co", "https://x.supabase.co/", " https://x.supabase.co/rest/v1/ ", "https://x.supabase.co/auth/v1",
])
def test_project_url_is_normalized(raw):
    assert normalize_url(raw) == "https://x.supabase.co"


def test_bulk_insert_rows_get_the_same_keys():
    from butler_collector.store import uniform_rows

    got = uniform_rows([{"price": 1, "seller_name": "AirAsia"}, {"price": 2}])
    assert got == [{"price": 1, "seller_name": "AirAsia"}, {"price": 2, "seller_name": None}]
    assert uniform_rows({"a": 1}) == {"a": 1}


def _b(**kw):
    return {k: {"value": v} for k, v in kw.items()}


def test_zh_names_pick_script_and_matching_city():
    from butler_collector.airports import add_zh_names, zh_names

    airports = [
        _b(iata="KUL", lang="zh-hans", label="吉隆坡国际机场"),
        _b(iata="KUL", lang="zh-hant", label="吉隆坡國際機場"),
        _b(iata="TPE", lang="zh", label="臺灣桃園國際機場"),
    ]
    cities = [
        _b(iata="KUL", city="Q1", en="Kuala Lumpur", lang="zh-hans", label="吉隆坡"),
        _b(iata="KUL", city="Q2", en="Sepang", lang="zh-hans", label="雪邦"),
        _b(iata="TPE", city="Q3", en="Taipei", lang="zh-tw", label="臺北"),
    ]
    got = zh_names(airports, cities, {"KUL": "Sepang", "TPE": "Taoyuan"})
    assert got["KUL"] == {"name_zh_hans": "吉隆坡国际机场", "name_zh_hant": "吉隆坡國際機場",
                          "city_zh_hans": "雪邦", "city_zh_hant": None}
    # Plain "zh" fills both; the app converts it to the chosen script.
    assert got["TPE"]["name_zh_hans"] == got["TPE"]["name_zh_hant"] == "臺灣桃園國際機場"
    assert got["TPE"]["city_zh_hant"] == "臺北"

    rows = parse_airports(CSV, ["MY"])
    asked = []

    def fetch(q):
        asked.append(q)
        return cities if "P931" in q else airports

    assert add_zh_names(rows, fetch=fetch, pause=lambda: None) == 1
    # One small query per batch of codes, naming only the airports being synced.
    assert len(asked) == 2 and '"KUL" "PEN"' in asked[0] and "VALUES" in asked[1]
    assert rows[0]["name_zh_hans"] == "吉隆坡国际机场" and rows[1]["name_zh_hans"] is None


def test_zh_names_failure_leaves_rows_alone():
    from butler_collector.airports import add_zh_names

    rows = parse_airports(CSV, ["MY"])

    def boom(q):
        raise httpx.ConnectError("no route")

    assert add_zh_names(rows, fetch=boom, pause=lambda: None) == 0
    assert "name_zh_hans" not in rows[0]


def test_zh_queries_batch_and_retry():
    from butler_collector.airports import add_zh_names, zh_queries

    assert len(zh_queries([f"A{i:02d}" for i in range(70)], batch=30)) == 3
    rows = parse_airports(CSV, ["MY"])
    calls = {"n": 0}

    def flaky(q):
        calls["n"] += 1
        if calls["n"] == 1:
            raise httpx.ReadTimeout("slow")
        return []

    assert add_zh_names(rows, fetch=flaky, pause=lambda: None) == 0
    assert calls["n"] == 3 and rows[0]["name_zh_hans"] is None
