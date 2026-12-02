"""Departure airport list from OurAirports (public domain): https://ourairports.com/data/

Only countries listed in preferences.departure_countries are synced (MY by
default, add SG for Singapore). Destination codes are not limited to this
table: any airport fli knows can be a destination.
"""

from __future__ import annotations

import csv
import io
import os
from datetime import datetime, timezone
from typing import Any

import httpx

DEFAULT_URL = "https://davidmegginson.github.io/ourairports-data/airports.csv"
AIRPORT_TYPES = {"large_airport", "medium_airport", "small_airport"}


def parse_airports(csv_text: str, countries: list[str]) -> list[dict[str, Any]]:
    wanted = {c.upper() for c in countries}
    now = datetime.now(timezone.utc).isoformat()
    rows = []
    for r in csv.DictReader(io.StringIO(csv_text)):
        country = (r.get("iso_country") or "").upper()
        iata = (r.get("iata_code") or "").strip().upper()
        if country not in wanted or len(iata) != 3 or r.get("type") not in AIRPORT_TYPES:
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
                "scheduled_service": (r.get("scheduled_service") or "").lower() == "yes",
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
