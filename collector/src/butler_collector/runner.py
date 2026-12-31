"""One collector run: check every watch that is due, store what was seen.

The schedule (GitHub Actions, hourly) only wakes the collector. Whether a
watch is checked is decided by its own next_check_at, which comes from the
check interval you set, so changing the interval never needs a code change.
"""

from __future__ import annotations

import logging
import random
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any, Callable

from butler_collector.engine import score_and_alert
from butler_collector.models import RunStats, airlines_allowed
from butler_collector.planner import paid_turn, plan_searches
from butler_collector.settings import WatchConfigError, resolve_watch
from butler_collector.sources.base import FlightSource, SourceError
from butler_collector.sources.fli_source import strip_private
from butler_collector.store import Store, StoreError

log = logging.getLogger(__name__)

RETRY_HOURS = 2
QUICK_RETRIES = 3

MYT = timezone(timedelta(hours=8))  # Malaysia time, used for "today" when picking dates


def _err(stats: RunStats, watch_id: str | None, message: str, query: str | None = None) -> None:
    entry: dict[str, Any] = {"watch_id": watch_id, "error": message[:500]}
    if query:
        entry["search"] = query
    stats.errors.append(entry)


def _progress(store: Store, watch_id: str, fields: dict[str, Any] | None, dry_run: bool) -> None:
    """Tell the app how far this route's search has got. Never fails the check."""
    if dry_run:
        return
    value = None if fields is None else {**fields, "at": datetime.now(timezone.utc).isoformat()}
    try:
        store.update_watch(watch_id, {"search_progress": value})
    except Exception as e:
        log.info("Could not save search progress for %s: %s", watch_id, e)


def run_once(
    store: Store,
    source: FlightSource,
    *,
    now: datetime | None = None,
    trigger: str = "manual",
    max_watches: int = 50,
    deadline_seconds: float | None = None,
    sleep: Callable[[float], None] = time.sleep,
    dry_run: bool = False,
    score: bool = True,
    pusher: Any | None = None,
) -> RunStats | None:
    """Check due watches. Returns None when nothing was due (no run row is written)."""
    now = now or datetime.now(timezone.utc)
    started = time.monotonic()
    today: date = now.astimezone(MYT).date()

    prefs = store.get_preferences()
    watches = store.due_watches(now, max_watches)
    if not watches:
        log.info("No watches due.")
        return None

    # Any airport may be a departure (picked near you or typed in the app);
    # departure_countries only sets the app's quick picks.
    eligible: set[str] = set()
    delay = float(prefs.get("request_delay_seconds") or 0)

    stats = RunStats()
    run_id = None if dry_run else store.start_run(source.name, trigger)
    finished: set[str] = set()
    # Every due route is queued first, so the app can say "waiting its turn".
    for i, w in enumerate(watches):
        _progress(store, str(w["id"]), {"stage": "queued", "ahead": i}, dry_run)
    first_request = True
    begin_check = getattr(source, "begin_check", None)
    per_day = checks_per_day(store, prefs) if begin_check else 1.0

    try:
        for watch in watches:
            if deadline_seconds is not None and time.monotonic() - started > deadline_seconds:
                log.warning("Time budget used up; remaining watches stay due for the next run.")
                break
            wid = str(watch["id"])
            stats.watches_checked += 1
            try:
                resolved = resolve_watch(watch, prefs, eligible, today)
            except WatchConfigError as e:
                log.warning("Watch %s skipped: %s", wid, e)
                _err(stats, wid, str(e))
                interval = int(watch.get("check_interval_hours") or prefs["check_interval_hours"])
                if not dry_run:
                    store.update_watch(
                        wid,
                        {
                            "last_checked_at": now.isoformat(),
                            "next_check_at": (now + timedelta(hours=interval)).isoformat(),
                            "last_status": "config_error",
                            "last_error": str(e)[:500],
                        },
                    )
                continue

            queries, next_cursor = plan_searches(resolved)
            if begin_check:
                begin_check(queries, paid_turn(resolved), per_day,
                            window=(resolved.depart_from, resolved.depart_to),
                            nights=resolved.nights_options, cursor=resolved.search_cursor)
            begun = datetime.now(timezone.utc).isoformat()
            _progress(store, wid, {"stage": "searching", "done": 0, "total": len(queries), "started": begun}, dry_run)
            rows: list[dict[str, Any]] = []
            failed = 0
            last_error = None
            for n, q in enumerate(queries, 1):
                if not first_request and delay > 0:
                    sleep(delay + random.uniform(0, delay / 2))
                first_request = False
                stats.searches_attempted += 1
                try:
                    found = source.search(q)
                except SourceError as e:
                    failed += 1
                    last_error = str(e)
                    log.warning("%s failed: %s", q.label(), e)
                    _err(stats, wid, str(e), q.label())
                    found = None
                _progress(store, wid, {"stage": "saving" if n == len(queries) else "searching",
                                       "done": n, "total": len(queries), "started": begun}, dry_run)
                if found is None:
                    continue
                found = keep_allowed(found, q.airlines_only, q.airlines_blocked)
                observed_at = datetime.now(timezone.utc).isoformat()
                for r in found:
                    r["watch_id"] = wid
                    r["run_id"] = run_id
                    r["observed_at"] = observed_at
                rows.extend(found)

            stats.searches_failed += failed
            add_sellers(source, rows, lambda: sleep(delay + random.uniform(0, delay / 2)) if delay > 0 else None)
            rows = strip_private(rows)
            if dry_run:
                stats.observations_written += len(rows)
                for r in rows[:10]:
                    log.info("  %s %s-%s %s %s", r["depart_date"], r["origin"], r["destination"], r["price"], r["currency"])
                continue

            try:
                inserted = store.insert_observations(rows)
            except StoreError as e:
                if "23503" in str(e) and "watch_id" in str(e):
                    log.info("Watch %s was deleted during this run; its fares are not kept.", wid)
                    continue
                raise
            written = len(inserted)
            stats.observations_written += written
            if score and inserted:
                try:
                    result = score_and_alert(
                        store, prefs, wid, resolved.name, resolved.budget_myr, inserted, now, pusher,
                        airlines=(resolved.airlines_only, resolved.airlines_blocked),
                        target_myr=resolved.target_price_myr,
                    )
                    stats.scored += result["scored"]
                    if result["alert"]:
                        stats.alerts += 1
                except Exception as e:  # scoring problems must not lose collected prices
                    log.exception("Scoring failed for watch %s", wid)
                    _err(stats, wid, f"scoring: {type(e).__name__}: {e}")
            if failed == 0:
                status = "ok"
            elif failed < len(queries):
                status = "partial"
            else:
                status = "failed"
            # Nothing came back at all, usually a passing fault: try again soon
            # instead of losing a whole interval, but only a few times.
            wait = resolved.check_interval_hours
            if status == "failed" and int(watch.get("consecutive_failures") or 0) < QUICK_RETRIES:
                wait = min(wait, RETRY_HOURS)
            store.update_watch(
                wid,
                {
                    "last_checked_at": now.isoformat(),
                    "next_check_at": (now + timedelta(hours=wait)).isoformat(),
                    "search_cursor": next_cursor,
                    "last_status": status,
                    "last_error": last_error[:500] if last_error else None,
                    "consecutive_failures": (int(watch.get("consecutive_failures") or 0) + 1)
                    if status == "failed"
                    else 0,
                    "search_progress": None,
                },
            )
            finished.add(wid)
            log.info("Watch %s: %d searches, %d failed, %d fares stored", wid, len(queries), failed, written)
    except Exception as e:
        _err(stats, None, f"{type(e).__name__}: {e}")
        if run_id:
            store.finish_run(run_id, _run_fields(stats, "failed"))
        raise
    finally:
        # Routes this run did not finish (out of time, an error, a bad setting)
        # must not show a progress bar that never moves.
        for w in watches:
            if str(w["id"]) not in finished:
                _progress(store, str(w["id"]), None, dry_run)

    if run_id:
        store.finish_run(run_id, _run_fields(stats, stats.status))
    return stats


def checks_per_day(store: Store, prefs: dict[str, Any]) -> float:
    """How many route checks a day your active routes ask for, to share the paid searches."""
    try:
        active = [w for w in store.list_watches() if w.get("active")]
    except Exception as e:  # only affects how searches are shared out
        log.info("Could not count the active routes: %s", e)
        return 1.0
    return sum(24 / int(w.get("check_interval_hours") or prefs["check_interval_hours"]) for w in active) or 1.0


def keep_allowed(rows: list[dict[str, Any]], only: Any, blocked: Any) -> list[dict[str, Any]]:
    """Drop fares on airlines you ruled out, and rank the rest again."""
    if not only and not blocked:
        return rows
    kept = [r for r in rows if airlines_allowed(r.get("airlines"), only, blocked)]
    kept.sort(key=lambda r: float(r["price"]) if r.get("price") is not None else float("inf"))
    for rank, r in enumerate(kept, start=1):
        r["rank_in_search"] = rank
    return kept


def add_sellers(source: Any, rows: list[dict[str, Any]], pause: Callable[[], Any] | None = None) -> None:
    """Look up who sells the cheapest fare (one extra request). Never fails the check."""
    lookup = getattr(source, "sellers", None)
    priced = [r for r in rows if r.get("_ref") is not None and r.get("price") is not None]
    if lookup is None or not priced:
        return
    best = min(priced, key=lambda r: float(r["price"]))
    if pause:
        pause()
    try:
        fields = lookup(best)
    except Exception as e:
        log.info("Sellers lookup failed: %s", e)
        return
    if fields:
        best.update(fields)


def _run_fields(stats: RunStats, status: str) -> dict[str, Any]:
    return {
        "finished_at": datetime.now(timezone.utc).isoformat(),
        "status": status,
        "watches_checked": stats.watches_checked,
        "searches_attempted": stats.searches_attempted,
        "searches_failed": stats.searches_failed,
        "observations_written": stats.observations_written,
        "scores_written": stats.scored,
        "alerts_created": stats.alerts,
        "errors": stats.errors[:100],
    }
