"""Deterministic value engine.

A fare is a deal when it is cheap compared with that route's own history for
similar dates, not just cheap in absolute terms. Everything here is plain
arithmetic on stored observations and the rules in `preferences`, so every
verdict can show exactly why it was given. No AI, no invented prices.

Rules (all numbers come from preferences):
  1. Adjusted price = quoted price
       + checked bag fee x bags x seated travellers x flights   (only when you
         want checked bags and the quote did not include them)
       + stop penalty x number of stops
  2. Comparable fares = the cheapest fare of each search for the same route,
     trip type, cabin, travellers and travel month, seen in the last
     `history_days` days.
  3. Percentile = share of comparable fares cheaper than this one (0 = cheapest seen).
  4. Confidence: High with min_comparable_high+ fares, Medium with
     min_comparable_medium+, otherwise Low and the verdict is "not enough data".
  5. Verdict: Buy when percentile <= buy_percentile and (no budget, or adjusted
     price within budget). Otherwise Wait.
  6. Target price: when a route has one and the adjusted price is at or under
     it, the verdict is Buy straight away, even on the very first search with
     no history yet. The target is your own line, so it wins over rule 5.
  7. Usual price: when the search came with Google's usual price range for
     the same travel dates, a fare below that range and within budget is a Buy
     too. It compares the exact dates over about 60 days, so it works on a new
     route and catches a special offer the day it shows up.

Scores are written to flight_scores (never to the observations), tagged with
ENGINE_VERSION, so changing the rules means re-running, not migrating.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any

from butler_collector import localize
from butler_collector.models import airlines_allowed

ENGINE_VERSION = "v2"


def fmt_myr(x: float) -> str:
    return f"RM{x:,.0f}"


def month_bounds(d: date) -> tuple[date, date]:
    start = d.replace(day=1)
    nxt = (start + timedelta(days=32)).replace(day=1)
    return start, nxt - timedelta(days=1)


def comparable_key(o: dict[str, Any]) -> tuple:
    d = date.fromisoformat(str(o["depart_date"])[:10])
    return (
        o["origin"], o["destination"], o["trip_type"], o["cabin"],
        int(o["adults"]), int(o.get("children") or 0),
        int(o.get("infants_in_seat") or 0), int(o.get("infants_on_lap") or 0),
        d.strftime("%Y-%m"),
    )


def adjusted_price(o: dict[str, Any], prefs: dict[str, Any]) -> tuple[float, list[str]]:
    price = float(o["price"])
    notes: list[str] = []
    bags = int(o.get("checked_bags_wanted") or 0)
    if o.get("bags_wanted") == "checked" and bags > 0 and not o.get("price_includes_bags"):
        seated = int(o["adults"]) + int(o.get("children") or 0) + int(o.get("infants_in_seat") or 0)
        flights = 2 if o["trip_type"] == "round_trip" else 1
        fee = float(prefs["checked_bag_fee_myr"]) * bags * seated * flights
        if fee:
            price += fee
            notes.append(
                f"Added {fmt_myr(fee)} for checked bags ({bags} x {seated} traveller(s) x {flights} flight(s) "
                f"at {fmt_myr(float(prefs['checked_bag_fee_myr']))})"
            )
    stops = int(o.get("stops") or 0)
    penalty = float(prefs["stop_penalty_myr"]) * stops
    if penalty:
        price += penalty
        notes.append(f"Added {fmt_myr(penalty)} for {stops} stop(s) (Settings: cost of each stop)")
    if notes:
        notes.append(f"So this fare is compared as {fmt_myr(price)}; you pay {fmt_myr(float(o['price']))}")
    return round(price, 2), notes


@dataclass
class Score:
    observation_id: int
    adjusted_price_myr: float | None
    price_percentile: float | None
    comparable_count: int
    verdict: str
    confidence: str
    reasons: list[str]
    target_hit: bool = False

    def row(self) -> dict[str, Any]:
        return {
            "observation_id": self.observation_id,
            "engine_version": ENGINE_VERSION,
            "comparable_count": self.comparable_count,
            "price_percentile": self.price_percentile,
            "adjusted_price_myr": self.adjusted_price_myr,
            "verdict": self.verdict,
            "confidence": self.confidence,
            "reasons": self.reasons,
        }


def score_observation(
    o: dict[str, Any],
    comparables: list[dict[str, Any]],
    prefs: dict[str, Any],
    budget_myr: float | None,
    target_myr: float | None = None,
    usual: tuple[float, float] | None = None,
) -> Score:
    s = _score_by_history(o, comparables, prefs, budget_myr)
    _apply_usual(o, s, budget_myr, usual)
    if target_myr is None or s.adjusted_price_myr is None or s.adjusted_price_myr > target_myr:
        return s
    s.reasons.append(f"At or under your target of {fmt_myr(target_myr)}, so: Buy.")
    s.verdict = "buy"
    s.target_hit = True
    return s


def _apply_usual(o: dict[str, Any], s: Score, budget_myr: float | None, usual: tuple[float, float] | None) -> None:
    """Rule 7: below Google's usual range for these dates is a Buy."""
    if usual is None or s.adjusted_price_myr is None or s.verdict == "buy" or float(o["price"]) >= usual[0]:
        return
    if budget_myr is not None and s.adjusted_price_myr > budget_myr:
        return
    s.reasons = [r for r in s.reasons if not r.endswith((", so: Wait.", "needed before a verdict."))]
    s.reasons.append(f"Below Google's usual {fmt_myr(usual[0])} to {fmt_myr(usual[1])} for these dates, so: Buy.")
    s.verdict = "buy"
    s.confidence = "high" if s.confidence == "high" else "medium"


def usual_ranges(observations: list[dict[str, Any]]) -> dict[tuple, tuple[float, float]]:
    """Google's usual price range for each search in this check, in the same
    terms as our prices (for the whole group).

    Google's own lowest price from the search tells whether its figures are
    for the group or per seat: the nearer of the two is used.
    """
    cheapest: dict[tuple, dict[str, Any]] = {}
    for o in observations:
        key = search_key(o)
        if key not in cheapest or float(o["price"]) < float(cheapest[key]["price"]):
            cheapest[key] = o
    out = {}
    for key, o in cheapest.items():
        insights = (o.get("raw") or {}).get("price_insights") or {}
        try:
            low, high = (float(x) for x in insights["typical_price_range"])
            ratio = float(o["price"]) / float(insights["lowest_price"])
        except (KeyError, TypeError, ValueError, ZeroDivisionError):
            continue
        if low <= 0 or ratio <= 0:
            continue
        seats = int(o["adults"]) + int(o.get("children") or 0) + int(o.get("infants_in_seat") or 0)
        scale = min((1, seats), key=lambda n: abs(math.log(ratio / n)))
        out[key] = (low * scale, high * scale)
    return out


def search_key(o: dict[str, Any]) -> tuple:
    return o["origin"], o["destination"], str(o["depart_date"])[:10], str(o.get("return_date") or "")[:10]


def _score_by_history(
    o: dict[str, Any],
    comparables: list[dict[str, Any]],
    prefs: dict[str, Any],
    budget_myr: float | None,
) -> Score:
    if (o.get("currency") or "").upper() != "MYR":
        return Score(o["id"], None, None, 0, "not_enough_data", "low",
                     [f"Price is in {o.get('currency')}, not MYR, so it can't be compared yet."])

    adj, notes = adjusted_price(o, prefs)
    history = [adjusted_price(c, prefs)[0] for c in comparables if (c.get("currency") or "").upper() == "MYR"]
    n = len(history)
    d = date.fromisoformat(str(o["depart_date"])[:10])
    route = f"{o['origin']}→{o['destination']} in {d.strftime('%B %Y')}"
    reasons = list(notes)

    if n == 0:
        return Score(o["id"], adj, None, 0, "not_enough_data", "low",
                     reasons + [f"First fare seen for {route}. History builds up with each check."])

    cheaper = sum(1 for h in history if h < adj)
    pct = round(100.0 * cheaper / n, 2)
    low, high = min(history), max(history)
    reasons.append(
        f"{fmt_myr(adj)} is cheaper than {100 - pct:.0f}% of {n} fares seen for {route} "
        f"(range {fmt_myr(low)} to {fmt_myr(high)})."
    )

    if n < int(prefs["min_comparable_medium"]):
        reasons.append(f"Only {n} fares so far; {prefs['min_comparable_medium']} needed before a verdict.")
        return Score(o["id"], adj, pct, n, "not_enough_data", "low", reasons)

    confidence = "high" if n >= int(prefs["min_comparable_high"]) else "medium"
    buy_pct = int(prefs["buy_percentile"])
    within_budget = budget_myr is None or adj <= budget_myr
    if budget_myr is not None:
        reasons.append(
            f"{'Within' if within_budget else 'Over'} your budget of {fmt_myr(budget_myr)}."
        )
    if pct <= buy_pct and within_budget:
        reasons.append(f"In the cheapest {buy_pct}% seen, so: Buy.")
        verdict = "buy"
    else:
        if pct > buy_pct:
            reasons.append(f"Not in the cheapest {buy_pct}% yet, so: Wait.")
        verdict = "wait"
    return Score(o["id"], adj, pct, n, verdict, confidence, reasons)


def should_alert(
    candidate_price: float, last_alert: dict[str, Any] | None, prefs: dict[str, Any], now: datetime
) -> bool:
    if not prefs.get("alerts_enabled", True):
        return False
    if not last_alert:
        return True
    created = datetime.fromisoformat(str(last_alert["created_at"]).replace("Z", "+00:00"))
    if now - created >= timedelta(hours=int(prefs["alert_cooldown_hours"])):
        return True
    last_price = last_alert.get("price")
    if last_price is None:
        return False
    drop = float(prefs["alert_min_drop_pct"]) / 100.0
    return candidate_price <= float(last_price) * (1 - drop)


def alert_text(o: dict[str, Any], s: Score, watch_name: str | None, lang: str | None = "en") -> tuple[str, str]:
    d1 = str(o["depart_date"])[:10]
    dates = localize.dates(d1, str(o["return_date"])[:10] if o.get("return_date") else None, lang)
    title = localize.flight_title(s.target_hit, f"{o['origin']}→{o['destination']}", fmt_myr(float(o["price"])), watch_name, lang)
    airlines = ", ".join(o.get("airlines") or [])
    return title, localize.body([dates, airlines], s.reasons[-2:], lang)


def score_and_alert(
    store: Any,
    prefs: dict[str, Any],
    watch_id: str,
    watch_name: str | None,
    budget_myr: float | None,
    observations: list[dict[str, Any]],
    now: datetime,
    pusher: Any | None = None,
    airlines: tuple[Any, Any] = ((), ()),
    target_myr: float | None = None,
) -> dict[str, Any]:
    """Score this check's observations for one watch, and raise an alert for the best Buy.

    `airlines` is (only, blocked): fares on airlines you ruled out are left out
    of the price history too, so a cheap airline you avoid never makes your
    allowed fares look expensive.
    """
    if not observations:
        return {"scored": 0, "alert": None}
    since = now - timedelta(days=int(prefs["history_days"]))
    cache: dict[tuple, list[dict[str, Any]]] = {}
    scores: list[tuple[dict[str, Any], Score]] = []
    usual = usual_ranges(observations)
    for o in observations:
        key = comparable_key(o)
        if key not in cache:
            start, end = month_bounds(date.fromisoformat(str(o["depart_date"])[:10]))
            found = store.comparable_observations(o, start, end, since)
            only, blocked = airlines
            if only or blocked:
                found = [c for c in found if airlines_allowed(c.get("airlines"), only, blocked)]
            cache[key] = found
        scores.append((o, score_observation(o, cache[key], prefs, budget_myr, target_myr,
                                            usual.get(search_key(o)))))

    store.upsert_scores([s.row() for _, s in scores])

    buys = [(o, s) for o, s in scores if s.verdict == "buy" and s.adjusted_price_myr is not None]
    if not buys:
        return {"scored": len(scores), "alert": None}
    o, s = min(buys, key=lambda p: p[1].adjusted_price_myr)
    last = store.last_alert(watch_id)
    # The first time a fare crosses your target always alerts, quiet time or not.
    crossed = s.target_hit and target_myr is not None and (
        not last or last.get("price") is None or float(last["price"]) > target_myr
    )
    if not (crossed and prefs.get("alerts_enabled", True)) and not should_alert(float(o["price"]), last, prefs, now):
        return {"scored": len(scores), "alert": None}
    title, body = alert_text(o, s, watch_name, localize.language(prefs))
    score_id = store.score_id(o["id"], ENGINE_VERSION)
    alert = store.create_alert(
        {
            "watch_id": watch_id,
            "score_id": score_id,
            "observation_id": o["id"],
            "title": title,
            "body": body,
            "verify_url": o.get("verify_url"),
            "price": float(o["price"]),
            "currency": o.get("currency"),
            "verdict": s.verdict,
        }
    )
    if pusher is not None:
        sent = pusher.send({"title": title, "body": body, "url": o.get("verify_url"), "alert_id": alert["id"]})
        if sent:
            store.update_alert(alert["id"], {"push_sent": sent, "delivered_at": now.isoformat()})
    return {"scored": len(scores), "alert": alert}
