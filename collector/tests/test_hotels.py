from datetime import date, datetime, timezone

import pytest

from butler_collector.hotels import (
    matches,
    parse_money,
    parse_search,
    parse_sellers,
    run_hotels,
    score_hotel,
    search_url,
)
from butler_collector.sources.base import SourceError

CI, CO = date(2027, 1, 12), date(2027, 1, 16)


def card(name, nightly, total, *, stars=4, rating="4.5", reviews="727", dates="Jan 12 – 16, 2027", nights=4, deal=None, rental=False):
    extra = f'<span>{deal}</span>' if deal else f'<div class="DPNIGe">{dates}</div>'
    return f"""
<div class="uaTTDe BcKagd">
  <a class="PVOOXe" aria-label="{name}" href="/travel/hotels/entity/ENT{name[:3]}?q=x&amp;hl=en"></a>
  <h2 class="BgYkof">{name}</h2>
  <a aria-label="Prices starting from {nightly}, {name}" href="/travel/hotels/entity/ENT{name[:3]}?q=x">
    <span>{nightly}</span>
    <div>{nightly} nightly</div><div>{total} total</div><div>{nights} nights with taxes + fees</div>
    {extra}
  </a>
  <span class="ta47le" aria-label="{rating} out of 5 stars from {reviews} reviews" role="img"><span>{rating}</span></span>
  <div>Amenities for {name}, a {stars}-star hotel.: Free Wi-Fi, Outdoor pool, </div>
  <span>{stars}-star hotel</span>
  {'<span>VACATION RENTAL</span>' if rental else ''}
</div>"""


PAGE = "<html><body>" + "".join([
    card("Villa Bangkok Hotel", "$66", "$292"),
    card("Centara Life", "$56", "$239", stars=5, rating="4.6", reviews="1,700", deal="17% less than usual"),
    card("Old Dates Inn", "$20", "$20", dates="Dec 17 – 18", nights=1),
    card("Siam Suite", "$42", "$180", stars=3, rental=True),
    card("Shanti Lodge", "$0.02", "$0.12", stars=2),
]) + "</body></html>"


def test_parse_money():
    assert parse_money("US$1,336") == (1336.0, "USD")
    assert parse_money("$66") == (66.0, "USD")
    assert parse_money("RM 450") == (450.0, "MYR")
    assert parse_money("no price") is None


def test_parse_search_reads_cards_and_skips_other_dates():
    got = parse_search(PAGE, CI, CO)
    names = [h["hotel_name"] for h in got]
    assert names == ["Villa Bangkok Hotel", "Centara Life", "Siam Suite"]
    v = got[0]
    assert v["price_total"] == 292 and v["price_nightly"] == 66 and v["currency"] == "USD"
    assert v["stars"] == 4 and v["rating"] == 4.5 and v["reviews"] == 727
    assert v["page_url"].startswith("https://www.google.com/travel/hotels/entity/")
    assert got[1]["deal"] == "17% less than usual" and got[1]["reviews"] == 1700
    assert got[2]["is_rental"]


def test_parse_search_without_cards_is_an_error():
    with pytest.raises(SourceError):
        parse_search("<html><body>Before you continue</body></html>", CI, CO)


def test_parse_sellers():
    html = """<div>
    <div data-partner-id="1"><a href="/travel/lodging/clk?pc=a"><span data-click-type="268">Super.com</span>
      <span>US$73 with taxes + fees</span><span>US$66</span><span>US$73</span><span>US$292</span></a></div>
    <div data-partner-id="2"><a href="/travel/lodging/clk?pc=b"><span data-click-type="268">Villa Bangkok</span>
      <span>Official Site</span><span>US$70</span><span>US$292</span></a></div>
    <div data-partner-id="3"><a href="/travel/lodging/clk?pc=c"><span data-click-type="268">Expedia.com</span>
      <span>US$79</span><span>US$317</span></a></div></div>"""
    got = parse_sellers(html)
    assert [s["name"] for s in got] == ["Villa Bangkok", "Super.com", "Expedia.com"]  # hotel wins the tie
    assert got[0]["is_hotel"] and got[0]["price"] == 292 and got[0]["url"].startswith("https://www.google.com/travel/lodging/clk")


def test_search_url_and_retries():
    from butler_collector.hotels import GoogleHotelsSource

    pages = ["<html><title>x</title></html>", PAGE]
    src = GoogleHotelsSource(fetch=lambda url: pages.pop(0))
    import butler_collector.hotels as h
    h.time.sleep, real = (lambda s: None), h.time.sleep
    try:
        assert len(src.search("Bangkok", CI, CO, 2)) == 3
    finally:
        h.time.sleep = real
    assert "gl=SG" in search_url("X", CI, CO, 1, attempt=1) and "for%201%20adults" in search_url("X", CI, CO, 1)
    assert "hotels%20in%20Kuala%20Lumpur%20from%202027-01-12%20to%202027-01-16%20for%202%20adults" in search_url("Kuala Lumpur", CI, CO, 2)


def test_matches_filters():
    h = {"hotel_name": "Centara Life", "stars": 5, "rating": 4.6}
    assert matches(h, {"min_stars": 4, "min_rating": 4.5})
    assert not matches(h, {"min_stars": 5, "min_rating": 4.7})
    assert matches(h, {"hotel_query": "centara"}) and not matches(h, {"hotel_query": "hilton"})


def test_score_hotel_rules(store):
    prefs = store.get_preferences()
    o = {"id": 1, "nights": 4, "price_total": 100, "currency": "USD", "hotel_name": "A", "deal": None}
    first = score_hotel(o, 4.5, [], prefs, None)
    assert first.verdict == "not_enough_data" and first.total_myr == 450 and first.nightly_myr == 112.5
    few = score_hotel(o, 4.5, [500, 520], prefs, None)
    assert few.verdict == "not_enough_data" and few.percentile == 0
    buy = score_hotel(o, 4.5, [500, 520, 480, 470, 510, 530], prefs, 150)
    assert buy.verdict == "buy" and buy.confidence == "medium"
    over = score_hotel(o, 4.5, [500, 520, 480, 470, 510, 530], prefs, 100)
    assert over.verdict == "wait"
    assert score_hotel(o, None, [], prefs, None).total_myr is None


class FakeHotels:
    name = "google_hotels"

    def __init__(self, html=PAGE, fail=False):
        self.html, self.fail, self.calls = html, fail, []

    def search(self, city, checkin, checkout, adults):
        self.calls.append((city, checkin, checkout, adults))
        if self.fail:
            raise SourceError("blocked")
        return parse_search(self.html, checkin, checkout)

    def sellers(self, url):
        return [{"name": "Agoda", "price": 230, "currency": "USD", "is_hotel": False, "url": "https://g/clk"}]


NOW = datetime(2026, 12, 2, 4, tzinfo=timezone.utc)


def test_run_hotels_stores_raw_prices_and_scores_the_best(store):
    store.prefs.update(adults=2, children=1)
    wid = store.add_hotel_watch(min_stars=4)
    src = FakeHotels()
    stats = run_hotels(store, src, now=NOW, sleep=lambda s: None, fx_fetch=lambda c: {"rates": {"MYR": 4.5}, "date": "2026-12-01"})
    assert stats["stored"] == 2 and src.calls[0][3] == 3  # adults + children from settings
    best = store.hotel_observations[0]
    assert best["hotel_name"] == "Centara Life" and best["seller_name"] == "Agoda" and best["currency"] == "USD"
    assert store.hotel_scores[0]["total_myr"] == round(239 * 4.5, 2) and store.hotel_scores[0]["verdict"] == "not_enough_data"
    assert store.hotel_watches[wid]["last_status"] == "ok"
    assert store.fx[("USD", "MYR")] == 4.5


def test_run_hotels_alerts_on_buy(store):
    wid = store.add_hotel_watch()
    store.fx[("USD", "MYR")] = 4.5
    store.hotel_observations.append({"id": 999, "hotel_watch_id": wid})
    store.hotel_scores.extend({"observation_id": 999, "total_myr": p} for p in [1200, 1300, 1250, 1400, 1350, 1280])
    run_hotels(store, FakeHotels(), now=NOW, sleep=lambda s: None)
    assert store.alerts and store.alerts[0]["hotel_watch_id"] == wid and store.alerts[0]["title"].startswith("Buy: Centara Life")


def test_run_hotels_failures_and_past_dates(store):
    failed = store.add_hotel_watch()
    run_hotels(store, FakeHotels(fail=True), now=NOW, sleep=lambda s: None)
    assert store.hotel_watches[failed]["last_status"] == "failed"
    past = store.add_hotel_watch(checkin="2026-12-01", checkout="2026-12-03")
    run_hotels(store, FakeHotels(), now=NOW, sleep=lambda s: None)
    assert store.hotel_watches[past]["active"] is False
    nomatch = store.add_hotel_watch(hotel_query="Hilton")
    run_hotels(store, FakeHotels(), now=NOW, sleep=lambda s: None)
    assert store.hotel_watches[nomatch]["last_status"] == "no_match"
