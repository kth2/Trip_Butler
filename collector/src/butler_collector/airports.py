"""Departure airport list from OurAirports (public domain): https://ourairports.com/data/

All airports with an IATA code in preferences.departure_countries (MY by
default, add SG for Singapore) are synced, plus every airport worldwide with
scheduled flights so the app can search destinations by name. Departure
choices are still limited to departure_countries.
"""

from __future__ import annotations

import csv
import io
import logging
import os
import time
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any

import httpx

log = logging.getLogger(__name__)

DEFAULT_URL = "https://davidmegginson.github.io/ourairports-data/airports.csv"
AIRPORT_TYPES = {"large_airport", "medium_airport", "small_airport"}


def parse_airports(csv_text: str, countries: list[str], destinations: bool = False) -> list[dict[str, Any]]:
    """Airports in `countries`; with destinations=True, also every airport
    elsewhere that has scheduled flights (so the app can search destinations)."""
    wanted = {c.upper() for c in countries}
    now = datetime.now(timezone.utc).isoformat()
    rows = []
    for r in csv.DictReader(io.StringIO(csv_text)):
        country = (r.get("iso_country") or "").upper()
        iata = (r.get("iata_code") or "").strip().upper()
        if len(iata) != 3 or r.get("type") not in AIRPORT_TYPES:
            continue
        scheduled = (r.get("scheduled_service") or "").lower() == "yes"
        if country not in wanted and not (destinations and scheduled):
            continue

        def num(key: str) -> float | None:
            try:
                return float(r[key])
            except (KeyError, TypeError, ValueError):
                return None

        rows.append(
            {
                "iata_code": iata,
                "icao_code": (r.get("icao_code") or r.get("gps_code") or None) or None,
                "name": r.get("name") or iata,
                "municipality": r.get("municipality") or None,
                "region": r.get("iso_region") or None,
                "country_code": country,
                "airport_type": r.get("type"),
                "scheduled_service": scheduled,
                "latitude": num("latitude_deg"),
                "longitude": num("longitude_deg"),
                "source": "ourairports",
                "updated_at": now,
            }
        )
    # One row per IATA code (the file has the odd duplicate); prefer scheduled service.
    best: dict[str, dict[str, Any]] = {}
    for row in rows:
        cur = best.get(row["iata_code"])
        if cur is None or (row["scheduled_service"] and not cur["scheduled_service"]):
            best[row["iata_code"]] = row
    return sorted(best.values(), key=lambda x: x["iata_code"])


def fetch_airports_csv(url: str | None = None) -> str:
    url = url or os.environ.get("OURAIRPORTS_URL") or DEFAULT_URL
    resp = httpx.get(url, timeout=60, follow_redirects=True)
    resp.raise_for_status()
    return resp.text


# -- Chinese names from Wikidata (CC0) ------------------------------------------
#
# OurAirports has English names only. Wikidata has Chinese labels for most
# airports with an IATA code and for the cities they serve. Labels come in
# script variants: zh-hans / zh-cn / zh-my / zh-sg are Simplified, zh-hant /
# zh-tw / zh-hk / zh-mo are Traditional, plain "zh" can be either (the app
# converts it to the script you chose).

WIKIDATA_SPARQL = "https://query.wikidata.org/sparql"
ZH_LANGS = ("zh", "zh-hans", "zh-hant", "zh-cn", "zh-tw", "zh-hk", "zh-mo", "zh-sg", "zh-my")
HANS = ("zh-hans", "zh-cn", "zh-my", "zh-sg", "zh")
HANT = ("zh-hant", "zh-tw", "zh-hk", "zh-mo", "zh")
_LANG_FILTER = ", ".join(f'"{x}"' for x in ZH_LANGS)

# One query per batch of codes: asking for every airport at once runs past
# Wikidata's 60-second limit and fails with a 500.
BATCH = 300

AIRPORT_ZH_QUERY = """
SELECT ?iata ?lang ?label WHERE {{
  VALUES ?iata {{ {codes} }}
  ?a wdt:P238 ?iata .
  FILTER NOT EXISTS {{ ?a wdt:P576 ?closed }}
  ?a rdfs:label ?label .
  BIND(LANG(?label) AS ?lang)
  FILTER(?lang IN ({langs}))
}}"""

CITY_ZH_QUERY = """
SELECT ?iata ?city ?en ?lang ?label WHERE {{
  VALUES ?iata {{ {codes} }}
  ?a wdt:P238 ?iata ; wdt:P931 ?city .
  FILTER NOT EXISTS {{ ?a wdt:P576 ?closed }}
  OPTIONAL {{ ?city rdfs:label ?en . FILTER(LANG(?en) = "en") }}
  ?city rdfs:label ?label .
  BIND(LANG(?label) AS ?lang)
  FILTER(?lang IN ({langs}))
}}"""


def zh_queries(codes: list[str], batch: int = BATCH) -> list[tuple[str, str]]:
    """(airport query, city query) for each batch of IATA codes."""
    clean = sorted({c for c in codes if len(c) == 3 and c.isalnum()})
    out = []
    for i in range(0, len(clean), batch):
        values = " ".join(f'"{c}"' for c in clean[i : i + batch])
        out.append((AIRPORT_ZH_QUERY.format(codes=values, langs=_LANG_FILTER),
                    CITY_ZH_QUERY.format(codes=values, langs=_LANG_FILTER)))
    return out


def _val(b: dict[str, Any], key: str) -> str:
    return ((b.get(key) or {}).get("value") or "").strip()


def _pick(labels: dict[str, str], order: tuple[str, ...]) -> str | None:
    for lang in order:
        if labels.get(lang):
            return labels[lang][:200]
    return None


def zh_names(airport_bindings: list[dict[str, Any]], city_bindings: list[dict[str, Any]],
             municipalities: dict[str, str | None] | None = None) -> dict[str, dict[str, str | None]]:
    """IATA code -> {name_zh_hans, name_zh_hant, city_zh_hans, city_zh_hant} from
    SPARQL result bindings. When an airport serves several cities, the one
    whose English name matches OurAirports' municipality wins."""
    names: dict[str, dict[str, str]] = {}
    for b in airport_bindings:
        iata = _val(b, "iata").upper()
        if len(iata) != 3:
            continue
        names.setdefault(iata, {}).setdefault(_val(b, "lang").lower(), _val(b, "label"))
    cities: dict[str, dict[str, dict[str, str]]] = {}  # iata -> city id -> labels (+ "_en")
    for b in city_bindings:
        iata = _val(b, "iata").upper()
        if len(iata) != 3:
            continue
        labels = cities.setdefault(iata, {}).setdefault(_val(b, "city"), {"_en": _val(b, "en")})
        labels.setdefault(_val(b, "lang").lower(), _val(b, "label"))
    out: dict[str, dict[str, str | None]] = {}
    for iata in set(names) | set(cities):
        n = names.get(iata, {})
        choice: dict[str, str] = {}
        options = list(cities.get(iata, {}).values())
        if options:
            want = ((municipalities or {}).get(iata) or "").lower()
            match = [o for o in options if want and o["_en"] and (o["_en"].lower() in want or want in o["_en"].lower())]
            choice = (match or options)[0]
        row = {
            "name_zh_hans": _pick(n, HANS),
            "name_zh_hant": _pick(n, HANT),
            "city_zh_hans": _pick(choice, HANS),
            "city_zh_hant": _pick(choice, HANT),
        }
        if any(row.values()):
            out[iata] = row
    return out


def _sparql(query: str, fetch: Callable[[str], Any] | None = None) -> list[dict[str, Any]]:
    if fetch is not None:
        return fetch(query)
    resp = httpx.post(
        WIKIDATA_SPARQL,
        data={"query": query},
        headers={"Accept": "application/sparql-results+json", "User-Agent": "TripButler/1.0 (personal airport list sync)"},
        timeout=90,
    )
    resp.raise_for_status()
    return resp.json()["results"]["bindings"]


def add_zh_names(rows: list[dict[str, Any]], fetch: Callable[[str], Any] | None = None,
                 pause: Callable[[], None] | None = None) -> int:
    """Add Chinese names to airport rows in place. Returns how many got one.
    If Wikidata can't be reached the rows are left alone, so names saved by an
    earlier sync are kept (the upsert only touches columns it sends). A batch
    that fails is tried once more; if it still fails, the whole step is skipped
    for the same reason."""
    airports: list[dict[str, Any]] = []
    cities: list[dict[str, Any]] = []
    wait = pause or (lambda: time.sleep(1))
    try:
        for i, (aq, cq) in enumerate(zh_queries([r["iata_code"] for r in rows])):
            if i:
                wait()
            for q, into in ((aq, airports), (cq, cities)):
                try:
                    into.extend(_sparql(q, fetch))
                except Exception:  # noqa: BLE001 - one retry after a pause
                    wait()
                    into.extend(_sparql(q, fetch))
    except Exception as e:  # noqa: BLE001 - Chinese names are a nice-to-have
        log.warning("Chinese airport names skipped: %s: %s", type(e).__name__, e)
        return 0
    found = zh_names(airports, cities, {r["iata_code"]: r.get("municipality") for r in rows})
    keys = ("name_zh_hans", "name_zh_hant", "city_zh_hans", "city_zh_hant")
    n = 0
    for r in rows:
        z = found.get(r["iata_code"])
        r.update({k: (z or {}).get(k) for k in keys})
        n += 1 if z else 0
    return n
