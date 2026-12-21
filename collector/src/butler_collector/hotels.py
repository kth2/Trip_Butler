"""Hotel price watching, from Google Hotels' public search pages.

For each due hotel watch:
  1. Search Google Hotels for the city and exact dates and guests. Every hotel
     card shown (name, stars, rating, nightly and total price as quoted) is
     kept raw in hotel_observations, after your filters (stars, rating, one
     named hotel).
  2. For the cheapest one, open its Google page and read who sells it
     (the hotel itself, Agoda, Booking.com, ...) with prices and links.
  3. Score that best price with fixed rules: convert to MYR with the day's
     ECB rate, compare with this watch's earlier checks, Buy / Wait /
     Not enough data, and alert like flights do.

Google shows prices in the currency of the server's location (US dollars on
GitHub's runners), so prices are stored as quoted and converted only for the
verdict and the app.
"""

from __future__ import annotations

import logging
import random
import re
import time
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any, Callable
from urllib.parse import quote

from butler_collector import localize
from butler_collector.engine import fmt_myr, should_alert
from butler_collector.sources.base import SourceError
from butler_collector.stay import stay_from_flight

log = logging.getLogger(__name__)

HOTEL_ENGINE_VERSION = "h1"
GOOGLE = "https://www.google.com"

_SYMBOLS = [
    ("US$", "USD"), ("S$", "SGD"), ("A$", "AUD"), ("HK$", "HKD"), ("NT$", "TWD"), ("CA$", "CAD"),
    ("MYR", "MYR"), ("RM", "MYR"), ("USD", "USD"), ("€", "EUR"), ("£", "GBP"), ("¥", "JPY"),
    ("₩", "KRW"), ("฿", "THB"), ("₫", "VND"), ("₱", "PHP"), ("Rp", "IDR"), ("₹", "INR"), ("$", "USD"),
]
_MONEY = re.compile(r"(US\$|S\$|A\$|HK\$|NT\$|CA\$|MYR|RM|USD|€|£|¥|₩|฿|₫|₱|Rp|₹|\$)\s?([\d][\d,]*(?:\.\d+)?)")


def parse_money(text: str) -> tuple[float, str] | None:
    m = _MONEY.search(text or "")
    if not m:
        return None
    sym, num = m.group(1), m.group(2)
    cur = next(c for s, c in _SYMBOLS if s == sym)
    return float(num.replace(",", "")), cur


def _text(node: Any) -> str:
    return re.sub(r"\s+", " ", node.text(separator=" | ") if node is not None else "").strip()


def search_url(city: str, checkin: date, checkout: date, adults: int, attempt: int = 0) -> str:
    q = f"hotels in {city} from {checkin.isoformat()} to {checkout.isoformat()} for {adults} adults"
    # Retries vary the region hint: Google sometimes serves an empty shell page.
    gl = ["MY", "SG", "US", "GB", "MY"][attempt % 5]
    return f"{GOOGLE}/travel/search?q={quote(q)}&hl=en&gl={gl}&curr=MYR"


def parse_search(html: str, checkin: date, checkout: date) -> list[dict[str, Any]]:
    """Hotel cards from a Google Hotels results page. Raises SourceError if the
    page has no cards at all (blocked, or Google changed the page)."""
    from selectolax.lexbor import LexborHTMLParser

    p = LexborHTMLParser(html)
    cards = p.css("div.uaTTDe")
    if not cards:
        raise SourceError("Google Hotels returned no hotel cards (page changed or blocked).")
    want = f"{checkin.strftime('%b')} {checkin.day}"
    out: list[dict[str, Any]] = []
    for card in cards:
        h2 = card.css_first("h2")
        name = _text(h2) if h2 else None
        price_link = next(
            (a for a in card.css("a[aria-label]") if (a.attributes.get("aria-label") or "").startswith("Prices starting from")),
            None,
        )
        if not name and price_link is not None:
            name = (price_link.attributes.get("aria-label") or "").split(", ", 1)[-1]
        txt = _text(card)
        nightly = re.search(r"([^\s|]+)\s+nightly", txt)
        total = re.search(r"([^\s|]+)\s+total", txt)
        if not name or not total:
            continue  # sold out or no price for these dates
        t = parse_money(total.group(1))
        n = parse_money(nightly.group(1)) if nightly else None
        if t is None:
            continue
        # Google occasionally shows placeholder prices (a few cents); skip anything
        # under the equivalent of about RM10 a night in the common currencies.
        floor = {"USD": 2, "SGD": 3, "EUR": 2, "GBP": 2, "AUD": 3, "MYR": 10}.get(t[1], 0)
        if t[0] < floor * max(1, (checkout - checkin).days):
            continue
        nights_m = re.search(r"(\d+) nights? with taxes", txt)
        rating_m = None
        for el in card.css("[aria-label]"):
            rating_m = re.match(r"([\d.]+) out of 5 stars from ([\d,]+) reviews", el.attributes.get("aria-label") or "")
            if rating_m:
                break
        stars_m = re.search(r"(\d)-star hotel", txt)
        deal_m = re.search(r"(\d+% less than usual)", txt)
        amen = re.search(r"Amenities for [^:]+:\s*([^|]+)", txt)
        link = card.css_first("a[href]")
        href = (link.attributes.get("href") or "") if link else ""
        entity = re.search(r"/travel/hotels/entity/([^?/]+)", href)
        # Google may fall back to other dates if ours are unavailable; skip those.
        if nights_m and int(nights_m.group(1)) != (checkout - checkin).days:
            continue
        if want not in txt and re.search(r"[A-Z][a-z]{2} \d{1,2} – ", txt):
            continue
        out.append({
            "hotel_name": name[:200],
            "entity_id": entity.group(1) if entity else None,
            "stars": int(stars_m.group(1)) if stars_m else None,
            "rating": float(rating_m.group(1)) if rating_m else None,
            "reviews": int(rating_m.group(2).replace(",", "")) if rating_m else None,
            "is_rental": "VACATION RENTAL" in txt.upper(),
            "price_nightly": round(n[0], 2) if n else None,
            "price_total": round(t[0], 2),
            "currency": t[1],
            "nights_quoted": int(nights_m.group(1)) if nights_m else None,
            "deal": deal_m.group(1) if deal_m else ("Deal" if "| DEAL |" in f"| {txt} |" else None),
            "amenities": [a.strip() for a in amen.group(1).split(",") if a.strip()][:12] if amen else [],
            "page_url": (GOOGLE + href) if href.startswith("/travel/") else None,
        })
    return out


def parse_sellers(html: str) -> list[dict[str, Any]]:
    """Seller rows ("All options") from a hotel's Google page, cheapest first."""
    from selectolax.lexbor import LexborHTMLParser

    p = LexborHTMLParser(html)
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for row in p.css("[data-partner-id]"):
        a = row.css_first('a[href*="/travel/lodging/clk"]')
        name_el = row.css_first('[data-click-type="268"]')
        if a is None or name_el is None:
            continue
        name = _text(name_el)
        if not name or name in seen:
            continue
        amounts = [parse_money(m.group(0)) for m in _MONEY.finditer(_text(row))]
        amounts = [x for x in amounts if x]
        if len(amounts) < 2:
            continue  # a lone price can't be told apart from a nightly one
        seen.add(name)
        total, cur = max(amounts)  # nightly and total are listed; the stay total is the largest
        txt = _text(row)
        out.append({
            "name": name,
            "price": round(total, 2),
            "currency": cur,
            "is_hotel": "Official Site" in txt or "official site" in txt.lower(),
            "url": GOOGLE + a.attributes["href"] if a.attributes.get("href", "").startswith("/") else a.attributes.get("href"),
        })
    out.sort(key=lambda s: (s["price"], not s["is_hotel"]))
    return out


class GoogleHotelsSource:
    name = "google_hotels"

    def __init__(self, fetch: Callable[[str], str] | None = None):
        self._fetch = fetch

    def _get(self, url: str) -> str:
        if self._fetch is not None:
            return self._fetch(url)
        try:
            from curl_cffi import requests

            r = requests.get(url, impersonate="chrome", timeout=30)
        except Exception as e:
            raise SourceError(f"Google Hotels: {type(e).__name__}: {e}") from e
        if r.status_code != 200:
            raise SourceError(f"Google Hotels answered {r.status_code}")
        return r.text

    def search(self, city: str, checkin: date, checkout: date, adults: int, tries: int = 5) -> list[dict[str, Any]]:
        """Google sometimes answers with a page without results (an empty shell);
        asking again a few seconds later usually works."""
        for attempt in range(tries):
            html = self._get(search_url(city, checkin, checkout, adults, attempt))
            try:
                return parse_search(html, checkin, checkout)
            except SourceError:
                title = re.search(r"<title>(.*?)</title>", html, re.S)
                log.info("Hotel page without results (attempt %d, %d bytes, title %r)", attempt + 1, len(html),
                         title.group(1)[:80] if title else None)
                if attempt + 1 == tries:
                    raise
                time.sleep(2 + 2 * attempt)
        raise SourceError("unreachable")

    def sellers(self, page_url: str) -> list[dict[str, Any]]:
        return parse_sellers(self._get(page_url))


# -- exchange rates --------------------------------------------------------
def myr_rate(store: Any, currency: str, today: date, fetch: Callable[[str], Any] | None = None) -> float | None:
    """MYR per 1 unit of currency: stored rate from the last 7 days, else the
    ECB reference rate from frankfurter.app (free, no key), saved to fx_rates."""
    currency = currency.upper()
    if currency == "MYR":
        return 1.0
    got = store.fx_rate(currency, "MYR", today - timedelta(days=7))
    if got:
        return float(got)
    try:
        if fetch is None:
            import httpx

            resp = httpx.get("https://api.frankfurter.dev/v1/latest", params={"base": currency, "symbols": "MYR"},
                             timeout=20, follow_redirects=True)
            resp.raise_for_status()
            data = resp.json()
        else:
            data = fetch(currency)
        rate = float(data["rates"]["MYR"])
    except Exception as e:
        log.warning("No exchange rate for %s: %s", currency, e)
        return None
    store.save_fx_rate({"rate_date": str(data.get("date") or today.isoformat()), "base": currency,
                        "quote": "MYR", "rate": rate, "source": "ecb_frankfurter"})
    return rate


# -- scoring ---------------------------------------------------------------
@dataclass
class HotelScore:
    observation_id: int
    total_myr: float | None
    nightly_myr: float | None
    fx_rate: float | None
    percentile: float | None
    comparable_count: int
    verdict: str
    confidence: str
    reasons: list[str] = field(default_factory=list)

    def row(self) -> dict[str, Any]:
        return {
            "observation_id": self.observation_id, "engine_version": HOTEL_ENGINE_VERSION,
            "total_myr": self.total_myr, "nightly_myr": self.nightly_myr, "fx_rate": self.fx_rate,
            "price_percentile": self.percentile, "comparable_count": self.comparable_count,
            "verdict": self.verdict, "confidence": self.confidence, "reasons": self.reasons,
        }


def score_hotel(o: dict[str, Any], rate: float | None, history_myr: list[float], prefs: dict[str, Any],
                budget_night_myr: float | None) -> HotelScore:
    nights = int(o["nights"])
    if rate is None:
        return HotelScore(o["id"], None, None, None, None, 0, "not_enough_data", "low",
                          [f"No exchange rate for {o['currency']} today, so it can't be compared yet."])
    total = round(float(o["price_total"]) * rate, 2)
    nightly = round(total / nights, 2)
    reasons = []
    if o["currency"] != "MYR":
        reasons.append(f"{o['currency']} {float(o['price_total']):,.0f} total = {fmt_myr(total)} at {rate:.4f}.")
    reasons.append(f"Cheapest match: {o['hotel_name']}, {fmt_myr(nightly)} a night, {fmt_myr(total)} for {nights} nights.")
    if o.get("deal"):
        reasons.append(f"Google says: {o['deal']}.")
    within = budget_night_myr is None or nightly <= float(budget_night_myr)
    if budget_night_myr is not None:
        reasons.append(f"{'Within' if within else 'Over'} your limit of {fmt_myr(float(budget_night_myr))} a night.")
    n = len(history_myr)
    need = int(prefs.get("hotel_min_checks") or 6)
    if n == 0:
        return HotelScore(o["id"], total, nightly, rate, None, 0, "not_enough_data", "low",
                          reasons + ["First check for this stay. History builds up with each check."])
    cheaper = sum(1 for h in history_myr if h < total)
    pct = round(100.0 * cheaper / n, 2)
    reasons.insert(len(reasons) - (1 if budget_night_myr is not None else 0),
                   f"Cheaper than {100 - pct:.0f}% of {n} earlier checks (range {fmt_myr(min(history_myr))} to {fmt_myr(max(history_myr))}).")
    if n < need:
        reasons.append(f"Only {n} earlier checks; {need} needed before a verdict.")
        return HotelScore(o["id"], total, nightly, rate, pct, n, "not_enough_data", "low", reasons)
    confidence = "high" if n >= 2 * need else "medium"
    buy_pct = int(prefs["buy_percentile"])
    if pct <= buy_pct and within:
        reasons.append(f"In the cheapest {buy_pct}% seen for this stay, so: Buy.")
        verdict = "buy"
    else:
        if pct > buy_pct:
            reasons.append(f"Not in the cheapest {buy_pct}% yet, so: Wait.")
        verdict = "wait"
    return HotelScore(o["id"], total, nightly, rate, pct, n, verdict, confidence, reasons)


# -- the run ---------------------------------------------------------------
def follow_flight(store: Any, w: dict[str, Any], prefs: dict[str, Any], today: date) -> dict[str, Any]:
    """New check-in, check-out and note for a watch that follows its trip's flight
    (only the fields that change). Empty when it doesn't follow one or nothing changes."""
    if not w.get("follow_flight") or not w.get("trip_watch_id"):
        return {}
    flight = store.trip_flight(str(w["trip_watch_id"]))
    if not flight:
        note = "Dates follow your flight once the route has a price."
        return {"dates_note": note} if w.get("dates_note") != note else {}
    stay = stay_from_flight(flight, prefs)
    if stay is None:
        return {}
    old_in, old_out = date.fromisoformat(str(w["checkin"])[:10]), date.fromisoformat(str(w["checkout"])[:10])
    checkin = stay.checkin
    checkout = stay.checkout or (old_out if old_out > checkin else checkin + timedelta(days=1))
    note = stay.note + ("" if stay.checkout else " One-way flight, so check-out stays as you set it.")
    if (checkout - checkin).days > 30:
        note = "The flight dates are more than 30 nights apart, so the hotel keeps its own dates."
        checkin, checkout = old_in, old_out
    if checkin <= today:
        checkin, checkout = old_in, old_out
    out: dict[str, Any] = {}
    if checkin != old_in or checkout != old_out:
        out.update({"checkin": checkin.isoformat(), "checkout": checkout.isoformat()})
    if note.strip() != (w.get("dates_note") or ""):
        out["dates_note"] = note.strip()
    return out



def matches(h: dict[str, Any], w: dict[str, Any]) -> bool:
    q = (w.get("hotel_query") or "").strip().lower()
    if q:
        return q in h["hotel_name"].lower()
    if h.get("is_rental"):  # holiday rentals are priced and sold differently; hotels only
        return False
    if w.get("min_stars") and (h.get("stars") or 0) < int(w["min_stars"]):
        return False
    if w.get("min_rating") and (h.get("rating") or 0) < float(w["min_rating"]):
        return False
    return True


def run_hotels(
    store: Any,
    source: Any,
    *,
    now: datetime | None = None,
    trigger: str = "manual",
    pusher: Any | None = None,
    sleep: Callable[[float], None] = time.sleep,
    dry_run: bool = False,
    max_watches: int = 20,
    fx_fetch: Callable[[str], Any] | None = None,
) -> dict[str, Any] | None:
    """Check due hotel watches. Returns None when nothing was due."""
    now = now or datetime.now(timezone.utc)
    watches = store.due_hotel_watches(now, max_watches)
    if not watches:
        return None
    prefs = store.get_preferences()
    delay = float(prefs.get("request_delay_seconds") or 0)
    today = (now + timedelta(hours=8)).date()
    stats = {"checked": 0, "failed": 0, "stored": 0, "alerts": 0, "errors": []}
    run_id = None if dry_run else store.start_run(source.name, trigger)
    first = True

    def pause() -> None:
        nonlocal first
        if not first and delay > 0:
            sleep(delay + random.uniform(0, delay / 2))
        first = False

    for w in watches:
        wid = str(w["id"])
        stats["checked"] += 1
        # Hotel prices move slowly: at least 6 hours apart, even when flights are checked more often.
        interval = max(6, int(w.get("check_interval_hours") or prefs["check_interval_hours"]))
        moved = follow_flight(store, w, prefs, today)
        if moved:
            w.update(moved)
            if not dry_run:
                store.update_hotel_watch(wid, moved)
        checkin, checkout = date.fromisoformat(str(w["checkin"])[:10]), date.fromisoformat(str(w["checkout"])[:10])
        nxt = {"last_checked_at": now.isoformat(), "next_check_at": (now + timedelta(hours=interval)).isoformat()}
        if checkin <= today:
            store.update_hotel_watch(wid, {**nxt, "active": False, "last_status": "past",
                                           "last_error": "Check-in date has passed, so checks stopped."})
            continue
        adults = int(w.get("adults") or (int(prefs.get("adults") or 1) + int(prefs.get("children") or 0)) or 1)
        pause()
        try:
            found = source.search(w["city"], checkin, checkout, adults)
        except SourceError as e:
            stats["failed"] += 1
            stats["errors"].append({"hotel_watch_id": wid, "error": str(e)[:300]})
            if not dry_run:
                store.update_hotel_watch(wid, {**nxt, "last_status": "failed", "last_error": str(e)[:500],
                                               "consecutive_failures": int(w.get("consecutive_failures") or 0) + 1})
            continue
        nights = (checkout - checkin).days
        keep = sorted((h for h in found if matches(h, w)), key=lambda h: h["price_total"])
        keep = keep[: int(prefs.get("hotel_results_per_check") or 15)]
        if not keep:
            msg = (f"No hotel named like \"{w['hotel_query']}\" in the results." if w.get("hotel_query")
                   else "No hotel matched your stars and rating limits.")
            if not dry_run:
                store.update_hotel_watch(wid, {**nxt, "last_status": "no_match", "last_error": msg, "consecutive_failures": 0})
            continue
        best = keep[0]
        if best.get("page_url"):
            pause()
            try:
                sold = source.sellers(best["page_url"])
            except SourceError as e:
                sold = []
                log.info("Hotel sellers lookup failed: %s", e)
            # Google's headline is the cheapest full price; a seller far below it is a
            # partial (no taxes, or nightly) figure, so it is not offered as "cheapest".
            sold = [x for x in sold if x["price"] >= 0.8 * best["price_total"]]
            if sold:
                best.update({"seller_name": sold[0]["name"], "seller_price": sold[0]["price"],
                             "seller_url": sold[0]["url"], "sellers": sold[:6]})
        observed = datetime.now(timezone.utc).isoformat()
        rows = []
        for rank, h in enumerate(keep, start=1):
            raw = {k: h.get(k) for k in ("nights_quoted", "amenities")}
            rows.append({
                "hotel_watch_id": wid, "run_id": run_id, "observed_at": observed, "source": source.name,
                "city": w["city"], "checkin": checkin.isoformat(), "checkout": checkout.isoformat(),
                "nights": nights, "adults": adults, "rooms": int(w.get("rooms") or 1), "rank_in_search": rank,
                **{k: h.get(k) for k in ("hotel_name", "entity_id", "stars", "rating", "reviews", "is_rental",
                                         "price_nightly", "price_total", "currency", "deal", "amenities", "page_url",
                                         "seller_name", "seller_price", "seller_url", "sellers")},
                "raw": raw,
            })
        if dry_run:
            for r in rows[:5]:
                log.info("  %s %s %s", r["hotel_name"], r["price_total"], r["currency"])
            continue
        try:
            inserted = store.insert_hotel_observations(rows)
        except Exception as e:
            if "23503" in str(e):
                log.info("Hotel watch %s was deleted during this run.", wid)
                continue
            raise
        stats["stored"] += len(inserted)
        top = inserted[0]
        rate = myr_rate(store, top["currency"], today, fx_fetch)
        # Only prices for these same dates are comparable (dates can move with the flight).
        history = store.hotel_history(wid, now - timedelta(days=int(prefs["history_days"])), checkin, checkout)
        score = score_hotel(top, rate, history, prefs, w.get("budget_night_myr"))
        store.insert_hotel_scores([score.row()])
        if score.verdict == "buy" and score.total_myr is not None and should_alert(
            score.total_myr, store.last_hotel_alert(wid), prefs, now
        ):
            label = w.get("name") or w["city"]
            lang = localize.language(prefs)
            title = localize.hotel_title(top["hotel_name"], fmt_myr(score.total_myr), label, lang)
            body = localize.body([localize.dates(checkin.isoformat(), checkout.isoformat(), lang)], score.reasons[-2:], lang)
            url = top.get("seller_url") or top.get("page_url")
            alert = store.create_alert({"hotel_watch_id": wid, "hotel_observation_id": top["id"], "title": title,
                                        "body": body, "verify_url": url, "price": score.total_myr,
                                        "currency": "MYR", "verdict": "buy"})
            stats["alerts"] += 1
            if pusher is not None:
                sent = pusher.send({"title": title, "body": body, "url": url, "alert_id": alert["id"]})
                if sent:
                    store.update_alert(alert["id"], {"push_sent": sent, "delivered_at": now.isoformat()})
        store.update_hotel_watch(wid, {**nxt, "last_status": "ok", "last_error": None, "consecutive_failures": 0})
        log.info("Hotel watch %s: %d hotels kept, best %s %s %s", wid, len(inserted), top["hotel_name"],
                 top["price_total"], top["currency"])

    if run_id:
        status = "ok" if not stats["failed"] else ("failed" if stats["failed"] == stats["checked"] else "partial")
        store.finish_run(run_id, {
            "finished_at": datetime.now(timezone.utc).isoformat(), "status": status,
            "watches_checked": stats["checked"], "searches_attempted": stats["checked"],
            "searches_failed": stats["failed"], "observations_written": stats["stored"],
            "alerts_created": stats["alerts"], "errors": stats["errors"][:50],
        })
    return stats
