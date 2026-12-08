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
    "buy_percentile": 20,
    "min_comparable_medium": 10,
    "min_comparable_high": 30,
    "history_days": 180,
    "checked_bag_fee_myr": 80,
    "stop_penalty_myr": 40,
    "alert_cooldown_hours": 24,
    "alert_min_drop_pct": 5,
    "alerts_enabled": True,
    "explore_searches_per_request": 6,
    "explore_confirm_top": 5,
    "hotel_min_checks": 6,
    "hotel_results_per_check": 15,
    "airlines_only": [],
    "airlines_blocked": [],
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
        self.scores: dict[tuple, dict[str, Any]] = {}
        self.alerts: list[dict[str, Any]] = []
        self.subs: list[dict[str, Any]] = []
        self.config: dict[str, tuple[str, bool]] = {}
        self._next_id = 1
        self.explore_requests: dict[str, dict[str, Any]] = {}
        self.explore_results: list[dict[str, Any]] = []
        self.hotel_watches: dict[str, dict[str, Any]] = {}
        self.hotel_observations: list[dict[str, Any]] = []
        self.hotel_scores: list[dict[str, Any]] = []
        self.fx: dict[tuple, float] = {}
        self.trip_flights: dict[str, dict[str, Any]] = {}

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
        out = []
        for r in copy.deepcopy(rows):
            r.setdefault("cabin", "economy")
            r.setdefault("adults", 1)
            r["id"] = self._next_id
            self._next_id += 1
            out.append(r)
        self.observations.extend(out)
        return copy.deepcopy(out)

    def comparable_observations(self, obs, start, end, since):
        from butler_collector.engine import comparable_key

        k = comparable_key(obs)
        return [
            copy.deepcopy(o) for o in self.observations
            if o.get("rank_in_search") == 1 and comparable_key(o) == k
        ]

    def recent_observations(self, since, limit):
        return copy.deepcopy(self.observations[:limit])

    def upsert_scores(self, rows):
        for r in rows:
            key = (r["observation_id"], r["engine_version"])
            r = dict(r)
            r["id"] = self.scores.get(key, {}).get("id") or len(self.scores) + 1
            self.scores[key] = r

    def score_id(self, observation_id, engine_version):
        s = self.scores.get((observation_id, engine_version))
        return s["id"] if s else None

    def last_alert(self, watch_id):
        mine = [a for a in self.alerts if a["watch_id"] == watch_id]
        return copy.deepcopy(mine[-1]) if mine else None

    def create_alert(self, fields):
        row = {"id": str(uuid.uuid4()), "created_at": fields.pop("created_at", None), **fields}
        if row["created_at"] is None:
            row["created_at"] = datetime.now().astimezone().isoformat()
        self.alerts.append(row)
        return copy.deepcopy(row)

    def update_alert(self, alert_id, fields):
        for a in self.alerts:
            if a["id"] == alert_id:
                a.update(fields)

    def push_subscriptions(self):
        return copy.deepcopy(self.subs)

    def update_push_subscription(self, sub_id, fields):
        for s in self.subs:
            if s["id"] == sub_id:
                s.update(fields)

    def delete_push_subscription(self, sub_id):
        self.subs = [s for s in self.subs if s["id"] != sub_id]

    def pending_explore_requests(self, limit):
        return [copy.deepcopy(r) for r in self.explore_requests.values() if r["status"] == "pending"][:limit]

    def update_explore_request(self, request_id, fields):
        self.explore_requests[request_id].update(fields)

    def insert_explore_results(self, rows):
        out = []
        for r in copy.deepcopy(rows):
            r["id"] = len(self.explore_results) + 1
            self.explore_results.append(r)
            out.append(copy.deepcopy(r))
        return out

    def update_explore_result(self, result_id, fields):
        self.explore_results[result_id - 1].update(fields)

    def get_config(self, keys):
        return {k: v for k, (v, _) in self.config.items() if k in keys}

    def set_config(self, key, value, secret):
        self.config[key] = (value, secret)

    def daily_health(self, days):
        return []

    # hotels
    def add_hotel_watch(self, **fields):
        wid = str(uuid.uuid4())
        row = {"id": wid, "name": None, "active": True, "trip_watch_id": None, "city": "Bangkok",
               "hotel_query": None, "checkin": "2027-01-12", "checkout": "2027-01-16", "adults": None,
               "rooms": 1, "min_stars": None, "min_rating": None, "budget_night_myr": None,
               "check_interval_hours": None, "next_check_at": "2000-01-01T00:00:00+00:00",
               "consecutive_failures": 0}
        row.update(fields)
        self.hotel_watches[wid] = row
        return wid

    def due_hotel_watches(self, now, limit):
        return [copy.deepcopy(w) for w in self.hotel_watches.values()
                if w["active"] and w["next_check_at"] <= now.isoformat()][:limit]

    def update_hotel_watch(self, watch_id, fields):
        self.hotel_watches[watch_id].update(fields)

    def insert_hotel_observations(self, rows):
        out = []
        for r in copy.deepcopy(rows):
            r["id"] = self._next_id
            self._next_id += 1
            self.hotel_observations.append(r)
            out.append(copy.deepcopy(r))
        return out

    def insert_hotel_scores(self, rows):
        self.hotel_scores.extend(copy.deepcopy(rows))

    def hotel_history(self, watch_id, since, checkin=None, checkout=None):
        ids = {o["id"] for o in self.hotel_observations if o["hotel_watch_id"] == watch_id
               and (checkin is None or o.get("checkin", checkin.isoformat()) == checkin.isoformat())
               and (checkout is None or o.get("checkout", checkout.isoformat()) == checkout.isoformat())}
        return [float(s["total_myr"]) for s in self.hotel_scores if s["observation_id"] in ids and s["total_myr"] is not None]

    def trip_flight(self, watch_id):
        return copy.deepcopy(self.trip_flights.get(watch_id))

    def last_hotel_alert(self, watch_id):
        got = [a for a in self.alerts if a.get("hotel_watch_id") == watch_id]
        return copy.deepcopy(got[-1]) if got else None

    def fx_rate(self, base, quote, since):
        return self.fx.get((base, quote))

    def save_fx_rate(self, row):
        self.fx[(row["base"], row["quote"])] = row["rate"]


@pytest.fixture
def store():
    return MemoryStore({"default_origins": ["KUL"]})
