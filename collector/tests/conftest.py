from __future__ import annotations

import copy
import uuid
from datetime import datetime
from typing import Any

import pytest

# Mirrors the column defaults in supabase/migrations/*_phase1_schema.sql, so
# tests run against the same starting preferences a fresh database has.
DB_DEFAULT_PREFERENCES: dict[str, Any] = {
    "id": 1,
    "default_origins": [],
    "departure_countries": ["MY"],
    "adults": 1,
    "children": 0,
    "infants_in_seat": 0,
    "infants_on_lap": 0,
    "budget_myr": None,
    "trip_nights_min": None,
    "trip_nights_max": None,
    "flexible_nights_options": [3, 5, 7],
    "window_start_days": 14,
    "window_end_days": 120,
    "cabin": "economy",
    "max_stops": "any",
    "baggage": "carry_on",
    "checked_bags": 0,
    "check_interval_hours": 12,
    "searches_per_check": 6,
    "results_per_search": 5,
    "request_delay_seconds": 3,
    "currency": "MYR",
}

AIRPORTS = [
    {"iata_code": c, "name": c, "municipality": None, "country_code": cc, "scheduled_service": True}
    for c, cc in [("KUL", "MY"), ("PEN", "MY"), ("BKI", "MY"), ("SIN", "SG")]
]


class MemoryStore:
    def __init__(self, prefs: dict[str, Any] | None = None):
        self.prefs = copy.deepcopy(DB_DEFAULT_PREFERENCES)
        if prefs:
            self.prefs.update(prefs)
        self.airports = copy.deepcopy(AIRPORTS)
        self.watches: dict[str, dict[str, Any]] = {}
        self.runs: dict[str, dict[str, Any]] = {}
        self.observations: list[dict[str, Any]] = []

    def get_preferences(self):
        return copy.deepcopy(self.prefs)

    def update_preferences(self, fields):
        self.prefs.update(fields)
        return self.get_preferences()

    def departure_airports(self, countries):
        return [a for a in self.airports if a["country_code"] in countries and a["scheduled_service"]]

    def upsert_airports(self, rows):
        by = {a["iata_code"]: a for a in self.airports}
        by.update({r["iata_code"]: r for r in rows})
        self.airports = list(by.values())
        return len(rows)

    def add_watch(self, **fields):
        wid = str(uuid.uuid4())
        row = {
            "id": wid, "name": None, "active": True, "origins": None, "destination_type": "airport",
            "destination": None, "trip_type": "round_trip", "depart_from": None, "depart_to": None,
            "trip_nights_min": None, "trip_nights_max": None, "adults": None, "children": None,
            "infants_in_seat": None, "infants_on_lap": None, "cabin": None, "max_stops": None,
            "baggage": None, "checked_bags": None, "budget_myr": None, "check_interval_hours": None,
            "next_check_at": "2000-01-01T00:00:00+00:00", "last_checked_at": None, "last_status": None,
            "last_error": None, "consecutive_failures": 0, "search_cursor": 0,
        }
        row.update(fields)
        self.watches[wid] = row
        return row

    def due_watches(self, now, limit):
        due = [
            w for w in self.watches.values()
            if w["active"] and datetime.fromisoformat(w["next_check_at"]) <= now
        ]
        return copy.deepcopy(sorted(due, key=lambda w: w["next_check_at"])[:limit])

    def list_watches(self):
        return list(self.watches.values())

    def create_watch(self, fields):
        return self.add_watch(**fields)

    def update_watch(self, watch_id, fields):
        self.watches[watch_id].update(fields)

    def delete_watch(self, watch_id):
        self.watches.pop(watch_id, None)

    def start_run(self, source, trigger):
        rid = str(uuid.uuid4())
        self.runs[rid] = {"id": rid, "source": source, "trigger": trigger, "status": "running"}
        return rid

    def finish_run(self, run_id, fields):
        self.runs[run_id].update(fields)

    def insert_observations(self, rows):
        self.observations.extend(copy.deepcopy(rows))
        return len(rows)

    def daily_health(self, days):
        return []


@pytest.fixture
def store():
    return MemoryStore({"default_origins": ["KUL"]})
