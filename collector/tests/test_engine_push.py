from datetime import datetime, timedelta, timezone

import pytest

from butler_collector.engine import adjusted_price, score_and_alert, score_observation, should_alert
from butler_collector.push import WebPusher, ensure_keys
from conftest import DB_DEFAULT_PREFERENCES as PREFS

NOW = datetime(2026, 12, 2, 4, 0, tzinfo=timezone.utc)


def obs(price, **kw):
    base = {
        "id": 1, "origin": "KUL", "destination": "BKK", "trip_type": "round_trip", "cabin": "economy",
        "adults": 1, "children": 0, "infants_in_seat": 0, "infants_on_lap": 0, "depart_date": "2027-03-10",
        "return_date": "2027-03-15", "price": price, "currency": "MYR", "stops": 0, "bags_wanted": "carry_on",
        "checked_bags_wanted": 0, "price_includes_bags": False, "rank_in_search": 1, "airlines": ["AK"],
        "verify_url": "https://verify",
    }
    base.update(kw)
    return base


def history(prices):
    return [obs(p) for p in prices]


def test_adjusted_price_adds_bags_and_stops_by_fixed_rules():
    o = obs(500, bags_wanted="checked", checked_bags_wanted=1, adults=2, stops=1)
    adj, notes = adjusted_price(o, PREFS)
    assert adj == 500 + 80 * 1 * 2 * 2 + 40
    assert len(notes) == 2
    assert adjusted_price(obs(500, price_includes_bags=True, bags_wanted="checked", checked_bags_wanted=1), PREFS)[0] == 500


def test_not_enough_data_until_minimum_history():
    s = score_observation(obs(300), history([400] * 9), PREFS, None)
    assert (s.verdict, s.confidence, s.comparable_count) == ("not_enough_data", "low", 9)
    assert score_observation(obs(300), [], PREFS, None).verdict == "not_enough_data"


def test_buy_when_in_cheapest_fifth_with_confidence_levels():
    hist = history(range(300, 600, 10))  # 30 fares
    s = score_observation(obs(320), hist, PREFS, None)
    assert s.price_percentile == pytest.approx(100 * 2 / 30, abs=0.01)
    assert (s.verdict, s.confidence) == ("buy", "high")
    assert any("cheaper than" in r for r in s.reasons)
    s = score_observation(obs(320), hist[:15], PREFS, None)
    assert s.confidence == "medium"


def test_wait_when_not_cheap_or_over_budget():
    hist = history(range(300, 600, 10))
    assert score_observation(obs(500), hist, PREFS, None).verdict == "wait"
    s = score_observation(obs(305), hist, PREFS, 250.0)
    assert s.verdict == "wait" and any("Over your budget" in r for r in s.reasons)


def test_rules_come_from_preferences():
    hist = history(range(300, 600, 10))
    loose = {**PREFS, "buy_percentile": 50}
    assert score_observation(obs(420), hist, loose, None).verdict == "buy"
    assert score_observation(obs(420), hist, PREFS, None).verdict == "wait"


def test_non_myr_is_never_guessed():
    s = score_observation(obs(100, currency="USD"), history([400] * 40), PREFS, None)
    assert s.verdict == "not_enough_data" and s.adjusted_price_myr is None


def test_should_alert_cooldown_and_price_drop():
    recent = {"created_at": (NOW - timedelta(hours=2)).isoformat(), "price": 400}
    assert should_alert(300, None, PREFS, NOW)
    assert not should_alert(390, recent, PREFS, NOW)        # within cooldown, only 2.5% lower
    assert should_alert(370, recent, PREFS, NOW)            # 7.5% lower
    old = {"created_at": (NOW - timedelta(hours=30)).isoformat(), "price": 300}
    assert should_alert(390, old, PREFS, NOW)
    assert not should_alert(100, None, {**PREFS, "alerts_enabled": False}, NOW)


def test_score_and_alert_writes_scores_and_one_alert_with_push(store):
    w = store.add_watch(destination="BKK", name="Bangkok")
    store.insert_observations([obs(p) for p in range(400, 700, 10)])  # 30 past fares
    new = store.insert_observations([obs(330), obs(390, rank_in_search=2)])
    sent = []
    store.subs = [{"id": "s1", "endpoint": "e", "p256dh": "k", "auth": "a"}]
    pusher = WebPusher(store, sender=lambda sub, payload: sent.append(payload))
    result = score_and_alert(store, store.get_preferences(), w["id"], "Bangkok", None, new, NOW, pusher)
    assert result["scored"] == 2
    alert = result["alert"]
    assert alert["price"] == 330 and alert["observation_id"] == new[0]["id"]
    assert "Buy: KUL→BKK RM330 (Bangkok)" == alert["title"]
    assert alert["score_id"] == store.score_id(new[0]["id"], "v1")
    assert len(sent) == 1 and store.alerts[0]["push_sent"] == 1
    # Same fare again right away: no second alert.
    again = store.insert_observations([obs(330)])
    assert score_and_alert(store, store.get_preferences(), w["id"], None, None, again, NOW, pusher)["alert"] is None


def test_expired_push_subscription_is_removed(store):
    class Gone(Exception):
        response = type("R", (), {"status_code": 410})()

    def boom(sub, payload):
        raise Gone()

    store.subs = [{"id": "s1", "endpoint": "e", "p256dh": "k", "auth": "a"}]
    assert WebPusher(store, sender=boom).send({"title": "x"}) == 0
    assert store.subs == []


def test_push_keys_created_once_and_private_key_marked_secret(store):
    pub, priv = ensure_keys(store)
    assert len(pub) > 80 and priv.startswith("-----BEGIN PRIVATE KEY-----")
    assert store.config["vapid_private_key"][1] is True and store.config["vapid_public_key"][1] is False
    assert ensure_keys(store) == (pub, priv)
