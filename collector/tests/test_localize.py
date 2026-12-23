from butler_collector import localize
from butler_collector.engine import Score, alert_text, score_observation


def test_reasons_in_chinese_and_english_untouched():
    r = "RM1,234 is cheaper than 80% of 12 fares seen for KUL→TPE in March 2027 (range RM900 to RM2,000)."
    assert localize.reason(r, "en") == r
    assert localize.reason(r, "zh-Hans") == "RM1,234 比 KUL→TPE（2027年3月）已见 12 个票价中的 80% 便宜（范围 RM900 至 RM2,000）。"
    assert "範圍" in localize.reason(r, "zh-Hant")
    assert localize.reason("Something new.", "zh-Hans") == "Something new."


def test_every_engine_reason_has_a_translation():
    prefs = {"checked_bag_fee_myr": 50, "stop_penalty_myr": 40, "min_comparable_medium": 3, "min_comparable_high": 6,
             "buy_percentile": 25}
    o = {"id": 1, "price": 500, "currency": "MYR", "depart_date": "2027-03-10", "origin": "KUL", "destination": "TPE",
         "stops": 1, "bags_wanted": "checked", "checked_bags_wanted": 1, "adults": 2, "trip_type": "round_trip"}
    hist = [{"price": p, "currency": "MYR", "stops": 0} for p in (900, 1000, 1100, 1200)]
    for comps, budget, target in [([], None, None), (hist[:2], None, None), (hist, 400, None), (hist, 2000, 2000),
                                  (hist * 2, None, None)]:
        s = score_observation(o, comps, prefs, budget, target)
        for r in s.reasons:
            assert localize.reason(r, "zh-Hans") != r, r


def test_usual_price_reason_has_a_translation():
    r = "Below Google's usual RM1,300 to RM1,800 for these dates, so: Buy."
    assert localize.reason(r, "zh-Hans") == "低于 Google 上这些日期平常的 RM1,300 至 RM1,800，所以：买。"


def test_alert_text_in_chinese():
    o = {"depart_date": "2027-03-10", "return_date": "2027-03-15", "origin": "KUL", "destination": "TPE", "price": 900,
         "airlines": ["AirAsia X"]}
    s = Score(1, 900, 10, 12, "buy", "high", ["In the cheapest 25% seen, so: Buy."], target_hit=False)
    title, body = alert_text(o, s, "Taiwan", "zh-Hans")
    assert title == "可以买：KUL→TPE RM900 (Taiwan)"
    assert body == "2027-03-10 至 2027-03-15。AirAsia X。属于已见最便宜的 25%，所以：买。"
    title, body = alert_text(o, s, None)
    assert title == "Buy: KUL→TPE RM900"
    assert body == "2027-03-10 to 2027-03-15. AirAsia X. In the cheapest 25% seen, so: Buy."


def test_every_hotel_reason_has_a_translation():
    from butler_collector.hotels import score_hotel

    o = {"id": 1, "nights": 3, "price_total": 3000, "currency": "TWD", "hotel_name": "Hotel One, Taipei", "deal": "20% less than usual"}
    prefs = {"hotel_min_checks": 2, "buy_percentile": 25}
    for rate, hist, budget in [(None, [], None), (0.14, [], 200), (0.14, [500], None), (0.14, [500, 600, 700], 100),
                               (0.14, [100, 200, 300], None), (0.14, [500, 600, 700], None)]:
        s = score_hotel(o, rate, hist, prefs, budget)
        for r in s.reasons:
            assert localize.reason(r, "zh-Hant") != r, r
