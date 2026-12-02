"""Database access through Supabase's REST API (PostgREST).

The collector uses the service role key, which bypasses row level security.
Keep that key only in GitHub Actions secrets or your own machine, never in
the app.
"""

from __future__ import annotations

import os
from datetime import datetime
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
    def insert_observations(self, rows: list[dict[str, Any]]) -> int: ...
    def daily_health(self, days: int) -> list[dict[str, Any]]: ...


def _in(values: Iterable[str]) -> str:
    return "in.(" + ",".join(f'"{v}"' for v in values) + ")"


class SupabaseStore:
    def __init__(self, url: str, service_key: str, client: httpx.Client | None = None):
        if not url or not service_key:
            raise StoreError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.")
        self._client = client or httpx.Client(timeout=30)
        self._base = url.rstrip("/") + "/rest/v1"
        self._headers = {
            "apikey": service_key,
            "Authorization": f"Bearer {service_key}",
            "Content-Type": "application/json",
        }

    @classmethod
    def from_env(cls) -> "SupabaseStore":
        return cls(os.environ.get("SUPABASE_URL", ""), os.environ.get("SUPABASE_SERVICE_ROLE_KEY", ""))

    # -- low level ---------------------------------------------------------
    def _req(
        self,
        method: str,
        table: str,
        params: dict[str, str] | None = None,
        json: Any = None,
        prefer: str | None = None,
    ) -> Any:
        headers = dict(self._headers)
        if prefer:
            headers["Prefer"] = prefer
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
        if not rows:
            return 0
        self._req(
            "POST",
            "airports",
            {"on_conflict": "iata_code"},
            rows,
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

    def insert_observations(self, rows: list[dict[str, Any]]) -> int:
        if not rows:
            return 0
        self._req("POST", "flight_observations", None, rows, "return=minimal")
        return len(rows)

    def daily_health(self, days: int) -> list[dict[str, Any]]:
        return self._req("GET", "collector_daily_health", {"select": "*", "limit": str(days)})
