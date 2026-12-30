"""Database access through Supabase's REST API (PostgREST).

The collector uses the service role key, which bypasses row level security.
Keep that key only in GitHub Actions secrets or your own machine, never in
the app.
"""

from __future__ import annotations

import os
from datetime import date, datetime
from typing import Any, Iterable, Protocol

import httpx


class StoreError(RuntimeError):
    pass


class Store(Protocol):
    def get_preferences(self) -> dict[str, Any]: ...
    def update_preferences(self, fields: dict[str, Any]) -> dict[str, Any]: ...
    def departure_airports(self, countries: list[str]) -> list[dict[str, Any]]: ...
    def upsert_airports(self, rows: list[dict[str, Any]]) -> int: ...
    def due_watches(self, now: datetime, limit: int) -> list[dict[str, Any]]: ...
    def list_watches(self) -> list[dict[str, Any]]: ...
    def create_watch(self, fields: dict[str, Any]) -> dict[str, Any]: ...
    def update_watch(self, watch_id: str, fields: dict[str, Any]) -> None: ...
    def delete_watch(self, watch_id: str) -> None: ...
    def start_run(self, source: str, trigger: str) -> str: ...
    def finish_run(self, run_id: str, fields: dict[str, Any]) -> None: ...
    def insert_observations(self, rows: list[dict[str, Any]]) -> list[dict[str, Any]]: ...
    def comparable_observations(self, obs: dict[str, Any], start: date, end: date, since: datetime) -> list[dict[str, Any]]: ...
    def upsert_scores(self, rows: list[dict[str, Any]]) -> None: ...
    def score_id(self, observation_id: int, engine_version: str) -> int | None: ...
    def recent_observations(self, since: datetime, limit: int) -> list[dict[str, Any]]: ...
    def last_alert(self, watch_id: str) -> dict[str, Any] | None: ...
    def create_alert(self, fields: dict[str, Any]) -> dict[str, Any]: ...
    def update_alert(self, alert_id: str, fields: dict[str, Any]) -> None: ...
    def push_subscriptions(self) -> list[dict[str, Any]]: ...
    def update_push_subscription(self, sub_id: str, fields: dict[str, Any]) -> None: ...
    def delete_push_subscription(self, sub_id: str) -> None: ...
    def get_config(self, keys: list[str]) -> dict[str, str]: ...
    def set_config(self, key: str, value: str, secret: bool) -> None: ...
    def daily_health(self, days: int) -> list[dict[str, Any]]: ...
    def pending_explore_requests(self, limit: int) -> list[dict[str, Any]]: ...
    def due_hotel_watches(self, now: datetime, limit: int) -> list[dict[str, Any]]: ...
    def update_hotel_watch(self, watch_id: str, fields: dict[str, Any]) -> None: ...
    def insert_hotel_observations(self, rows: list[dict[str, Any]]) -> list[dict[str, Any]]: ...
    def insert_hotel_scores(self, rows: list[dict[str, Any]]) -> None: ...
    def hotel_history(self, watch_id: str, since: datetime, checkin: date | None = None,
                      checkout: date | None = None) -> list[float]: ...
    def trip_flight(self, watch_id: str) -> dict[str, Any] | None: ...
    def last_hotel_alert(self, watch_id: str) -> dict[str, Any] | None: ...
    def fx_rate(self, base: str, quote: str, since: date) -> float | None: ...
    def save_fx_rate(self, row: dict[str, Any]) -> None: ...
    def update_explore_request(self, request_id: str, fields: dict[str, Any]) -> None: ...
    def insert_explore_results(self, rows: list[dict[str, Any]]) -> list[dict[str, Any]]: ...
    def update_explore_result(self, result_id: int, fields: dict[str, Any]) -> None: ...


def normalize_url(url: str) -> str:
    """Accept the project URL however it was copied: with or without a trailing
    slash or the /rest/v1 (or /auth/v1) suffix."""
    u = url.strip().rstrip("/")
    for suffix in ("/rest/v1", "/auth/v1"):
        if u.endswith(suffix):
            u = u[: -len(suffix)]
    return u.rstrip("/")


def uniform_rows(rows: Any) -> Any:
    """PostgREST bulk inserts need every row to have the same keys; fill gaps with None."""
    if not isinstance(rows, list) or len(rows) < 2 or not all(isinstance(r, dict) for r in rows):
        return rows
    keys: list[str] = []
    for r in rows:
        keys.extend(k for k in r if k not in keys)
    return [{k: r.get(k) for k in keys} for r in rows]


def _in(values: Iterable[str]) -> str:
    return "in.(" + ",".join(f'"{v}"' for v in values) + ")"


class SupabaseStore:
    def __init__(self, url: str, service_key: str, client: httpx.Client | None = None):
        if not url or not service_key:
            raise StoreError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.")
        self._client = client or httpx.Client(timeout=30)
        self._base = normalize_url(url) + "/rest/v1"
        self._headers = {"apikey": service_key, "Content-Type": "application/json"}
        if not service_key.startswith("sb_"):
            # Legacy JWT keys also go in Authorization; new sb_secret_ keys only in apikey.
            self._headers["Authorization"] = f"Bearer {service_key}"

    @classmethod
    def from_env(cls) -> "SupabaseStore":
        return cls(os.environ.get("SUPABASE_URL", ""), os.environ.get("SUPABASE_SERVICE_ROLE_KEY", ""))

    # -- low level ---------------------------------------------------------
    def _req(
        self,
        method: str,
        table: str,
        params: dict[str, str] | list[tuple[str, str]] | None = None,
        json: Any = None,
        prefer: str | None = None,
    ) -> Any:
        headers = dict(self._headers)
        if prefer:
            headers["Prefer"] = prefer
        if method == "POST":
            json = uniform_rows(json)
        resp = self._client.request(
            method, f"{self._base}/{table}", params=params, json=json, headers=headers
        )
        if resp.status_code >= 400:
            raise StoreError(f"{method} {table} failed ({resp.status_code}): {resp.text[:500]}")
        if not resp.content:
            return None
        return resp.json()

    # -- preferences -------------------------------------------------------
    def get_preferences(self) -> dict[str, Any]:
        rows = self._req("GET", "preferences", {"id": "eq.1", "select": "*"})
        if not rows:
            raise StoreError("The preferences row is missing. Apply the migrations first.")
        return rows[0]

    def update_preferences(self, fields: dict[str, Any]) -> dict[str, Any]:
        fields = {**fields, "updated_at": datetime.now().astimezone().isoformat()}
        rows = self._req("PATCH", "preferences", {"id": "eq.1"}, fields, "return=representation")
        return rows[0]

    # -- airports ----------------------------------------------------------
    def departure_airports(self, countries: list[str]) -> list[dict[str, Any]]:
        if not countries:
            return []
        return self._req(
            "GET",
            "airports",
            {
                "country_code": _in(countries),
                "scheduled_service": "is.true",
                "select": "iata_code,name,municipality,country_code",
                "order": "country_code,iata_code",
            },
        )

    def upsert_airports(self, rows: list[dict[str, Any]]) -> int:
        for i in range(0, len(rows), 1000):
            self._req(
                "POST",
                "airports",
                {"on_conflict": "iata_code"},
                rows[i : i + 1000],
                "resolution=merge-duplicates,return=minimal",
            )
        return len(rows)

    # -- watches -----------------------------------------------------------
    def due_watches(self, now: datetime, limit: int) -> list[dict[str, Any]]:
        return self._req(
            "GET",
            "watches",
            {
                "active": "is.true",
                "next_check_at": f"lte.{now.isoformat()}",
                "order": "next_check_at.asc",
                "limit": str(limit),
                "select": "*",
            },
        )

    def list_watches(self) -> list[dict[str, Any]]:
        return self._req("GET", "watches", {"select": "*", "order": "created_at.asc"})

    def create_watch(self, fields: dict[str, Any]) -> dict[str, Any]:
        rows = self._req("POST", "watches", None, fields, "return=representation")
        return rows[0]

    def update_watch(self, watch_id: str, fields: dict[str, Any]) -> None:
        self._req("PATCH", "watches", {"id": f"eq.{watch_id}"}, fields, "return=minimal")

    def delete_watch(self, watch_id: str) -> None:
        self._req("DELETE", "watches", {"id": f"eq.{watch_id}"}, None, "return=minimal")

    # -- runs and observations --------------------------------------------
    def start_run(self, source: str, trigger: str) -> str:
        rows = self._req(
            "POST", "collector_runs", None, {"source": source, "trigger": trigger}, "return=representation"
        )
        return rows[0]["id"]

    def finish_run(self, run_id: str, fields: dict[str, Any]) -> None:
        self._req("PATCH", "collector_runs", {"id": f"eq.{run_id}"}, fields, "return=minimal")

    def insert_observations(self, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Insert raw rows; returns them with their new ids."""
        if not rows:
            return []
        return self._req("POST", "flight_observations", {"select": "*"}, rows, "return=representation")

    def comparable_observations(
        self, obs: dict[str, Any], start: date, end: date, since: datetime
    ) -> list[dict[str, Any]]:
        params = [
            ("select", "price,currency,stops,trip_type,adults,children,infants_in_seat,"
             "bags_wanted,checked_bags_wanted,price_includes_bags,airlines"),
            ("origin", f"eq.{obs['origin']}"),
            ("destination", f"eq.{obs['destination']}"),
            ("trip_type", f"eq.{obs['trip_type']}"),
            ("cabin", f"eq.{obs['cabin']}"),
            ("adults", f"eq.{int(obs['adults'])}"),
            ("children", f"eq.{int(obs.get('children') or 0)}"),
            ("infants_in_seat", f"eq.{int(obs.get('infants_in_seat') or 0)}"),
            ("infants_on_lap", f"eq.{int(obs.get('infants_on_lap') or 0)}"),
            ("rank_in_search", "eq.1"),
            ("depart_date", f"gte.{start.isoformat()}"),
            ("depart_date", f"lte.{end.isoformat()}"),
            ("observed_at", f"gte.{since.isoformat()}"),
            ("limit", "5000"),
        ]
        return self._req("GET", "flight_observations", params)

    def recent_observations(self, since: datetime, limit: int) -> list[dict[str, Any]]:
        return self._req(
            "GET",
            "flight_observations",
            {"select": "*", "observed_at": f"gte.{since.isoformat()}", "order": "observed_at.asc", "limit": str(limit)},
        )

    def watch_observations(self, watch_id: str, since: datetime) -> list[dict[str, Any]]:
        """One route's fares, newest first (the database returns at most 1000)."""
        return self._req(
            "GET",
            "flight_observations",
            {"select": "*", "watch_id": f"eq.{watch_id}", "observed_at": f"gte.{since.isoformat()}",
             "order": "observed_at.desc", "limit": "1000"},
        )

    def upsert_scores(self, rows: list[dict[str, Any]]) -> None:
        if rows:
            self._req(
                "POST", "flight_scores", {"on_conflict": "observation_id,engine_version"}, rows,
                "resolution=merge-duplicates,return=minimal",
            )

    def score_id(self, observation_id: int, engine_version: str) -> int | None:
        rows = self._req(
            "GET", "flight_scores",
            {"select": "id", "observation_id": f"eq.{observation_id}", "engine_version": f"eq.{engine_version}"},
        )
        return rows[0]["id"] if rows else None

    # -- alerts and push ----------------------------------------------------
    def last_alert(self, watch_id: str) -> dict[str, Any] | None:
        rows = self._req(
            "GET", "alerts",
            {"select": "*", "watch_id": f"eq.{watch_id}", "order": "created_at.desc", "limit": "1"},
        )
        return rows[0] if rows else None

    def create_alert(self, fields: dict[str, Any]) -> dict[str, Any]:
        return self._req("POST", "alerts", None, fields, "return=representation")[0]

    def update_alert(self, alert_id: str, fields: dict[str, Any]) -> None:
        self._req("PATCH", "alerts", {"id": f"eq.{alert_id}"}, fields, "return=minimal")

    def push_subscriptions(self) -> list[dict[str, Any]]:
        return self._req("GET", "push_subscriptions", {"select": "*"})

    def update_push_subscription(self, sub_id: str, fields: dict[str, Any]) -> None:
        self._req("PATCH", "push_subscriptions", {"id": f"eq.{sub_id}"}, fields, "return=minimal")

    def delete_push_subscription(self, sub_id: str) -> None:
        self._req("DELETE", "push_subscriptions", {"id": f"eq.{sub_id}"}, None, "return=minimal")

    def get_config(self, keys: list[str]) -> dict[str, str]:
        rows = self._req("GET", "app_config", {"select": "key,value", "key": _in(keys)})
        return {r["key"]: r["value"] for r in rows}

    def set_config(self, key: str, value: str, secret: bool) -> None:
        self._req(
            "POST", "app_config", {"on_conflict": "key"},
            {"key": key, "value": value, "secret": secret, "updated_at": datetime.now().astimezone().isoformat()},
            "resolution=merge-duplicates,return=minimal",
        )

    def daily_health(self, days: int) -> list[dict[str, Any]]:
        return self._req("GET", "collector_daily_health", {"select": "*", "limit": str(days)})

    # -- explore (phase 3) --------------------------------------------------
    def pending_explore_requests(self, limit: int) -> list[dict[str, Any]]:
        """Pending requests, plus any stuck 'running' for over 30 minutes."""
        from datetime import timedelta, timezone

        stale = (datetime.now(timezone.utc) - timedelta(minutes=30)).isoformat()
        return self._req(
            "GET",
            "explore_requests",
            {
                "select": "*",
                "or": f"(status.eq.pending,and(status.eq.running,started_at.lt.{stale}))",
                "order": "created_at.asc",
                "limit": str(limit),
            },
        )

    def update_explore_request(self, request_id: str, fields: dict[str, Any]) -> None:
        self._req("PATCH", "explore_requests", {"id": f"eq.{request_id}"}, fields, "return=minimal")

    def insert_explore_results(self, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if not rows:
            return []
        return self._req("POST", "explore_results", {"select": "*"}, rows, "return=representation")

    def update_explore_result(self, result_id: int, fields: dict[str, Any]) -> None:
        self._req("PATCH", "explore_results", {"id": f"eq.{result_id}"}, fields, "return=minimal")

    # -- hotels ------------------------------------------------------------
    def due_hotel_watches(self, now: datetime, limit: int) -> list[dict[str, Any]]:
        return self._req("GET", "hotel_watches", {
            "active": "is.true", "next_check_at": f"lte.{now.isoformat()}",
            "order": "next_check_at.asc", "limit": str(limit), "select": "*",
        })

    def update_hotel_watch(self, watch_id: str, fields: dict[str, Any]) -> None:
        self._req("PATCH", "hotel_watches", {"id": f"eq.{watch_id}"}, fields, "return=minimal")

    def insert_hotel_observations(self, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if not rows:
            return []
        return self._req("POST", "hotel_observations", {"select": "*"}, rows, "return=representation")

    def insert_hotel_scores(self, rows: list[dict[str, Any]]) -> None:
        if rows:
            self._req("POST", "hotel_scores", {"on_conflict": "observation_id,engine_version"}, rows,
                      "resolution=merge-duplicates,return=minimal")

    def hotel_history(self, watch_id: str, since: datetime, checkin: date | None = None,
                      checkout: date | None = None) -> list[float]:
        params = [
            ("select", "total_myr,hotel_observations!inner(hotel_watch_id,checkin,checkout)"),
            ("hotel_observations.hotel_watch_id", f"eq.{watch_id}"),
            ("computed_at", f"gte.{since.isoformat()}"),
            ("total_myr", "not.is.null"),
        ]
        if checkin is not None:
            params.append(("hotel_observations.checkin", f"eq.{checkin.isoformat()}"))
        if checkout is not None:
            params.append(("hotel_observations.checkout", f"eq.{checkout.isoformat()}"))
        rows = self._req("GET", "hotel_scores", params)
        return [float(r["total_myr"]) for r in rows]

    def trip_flight(self, watch_id: str) -> dict[str, Any] | None:
        rows = self._req("GET", "trip_flight_times", {"select": "*", "watch_id": f"eq.{watch_id}", "limit": "1"})
        return rows[0] if rows else None

    def last_hotel_alert(self, watch_id: str) -> dict[str, Any] | None:
        rows = self._req("GET", "alerts", {"select": "*", "hotel_watch_id": f"eq.{watch_id}",
                                           "order": "created_at.desc", "limit": "1"})
        return rows[0] if rows else None

    def fx_rate(self, base: str, quote: str, since: date) -> float | None:
        rows = self._req("GET", "fx_rates", {"select": "rate", "base": f"eq.{base}", "quote": f"eq.{quote}",
                                             "rate_date": f"gte.{since.isoformat()}", "order": "rate_date.desc",
                                             "limit": "1"})
        return float(rows[0]["rate"]) if rows else None

    def save_fx_rate(self, row: dict[str, Any]) -> None:
        self._req("POST", "fx_rates", {"on_conflict": "rate_date,base,quote,source"}, row,
                  "resolution=merge-duplicates,return=minimal")
