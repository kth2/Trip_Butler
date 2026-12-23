from datetime import datetime, timedelta, timezone

import pytest

from butler_collector.engine import adjusted_price, score_and_alert, score_observation, should_alert, usual_ranges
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
    assert len(notes) == 3 and notes[-1] == "So this fare is compared as RM860; you pay RM500"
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
    assert alert["score_id"] == store.score_id(new[0]["id"], "v2")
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


def test_target_price_is_buy_even_on_the_first_search():
    s = score_observation(obs(480), [], PREFS, None, target_myr=500)
    assert s.verdict == "buy" and s.target_hit
    assert any("target of RM500" in r for r in s.reasons)
    assert score_observation(obs(520), [], PREFS, None, target_myr=500).verdict == "not_enough_data"
    # Above the target the usual history rule still decides.
    hist = history(range(300, 600, 10))
    assert score_observation(obs(320), hist, PREFS, None, target_myr=200).verdict == "buy"
    assert not score_observation(obs(320), hist, PREFS, None, target_myr=200).target_hit


def test_target_compares_the_adjusted_price():
    # RM480 fare + RM40 for one stop = RM520, over a RM500 target.
    assert score_observation(obs(480, stops=1), [], PREFS, None, target_myr=500).verdict != "buy"


def test_crossing_the_target_alerts_even_in_quiet_time(store):
    w = store.add_watch(destination="BKK")
    store.subs = [{"id": "s1", "endpoint": "e", "p256dh": "k", "auth": "a"}]
    sent = []
    pusher = WebPusher(store, sender=lambda sub, payload: sent.append(payload))
    prefs = store.get_preferences()
    first = store.insert_observations([obs(700)])
    # A history-based Buy alert an hour ago at RM600 (above the target).
    store.create_alert({"watch_id": w["id"], "price": 600, "created_at": (NOW - timedelta(hours=1)).isoformat()})
    new = store.insert_observations([obs(590)])
    result = score_and_alert(store, prefs, w["id"], None, None, new, NOW, pusher, target_myr=595)
    assert result["alert"]["title"].startswith("Target price: KUL→BKK RM590")
    assert len(sent) == 1
    # Under the target again within quiet time: no repeat.
    again = store.insert_observations([obs(585)])
    assert score_and_alert(store, prefs, w["id"], None, None, again, NOW, pusher, target_myr=595)["alert"] is None
    assert first  # history row kept
    # Alerts switched off: nothing, target or not.
    off = {**prefs, "alerts_enabled": False}
    w2 = store.add_watch(destination="BKK")
    assert score_and_alert(store, off, w2["id"], None, None, store.insert_observations([obs(500)]), NOW, pusher, target_myr=595)["alert"] is None


def test_push_subject_is_a_bare_origin():
    from butler_collector.push import vapid_subject

    # Push services refuse a subject with a path: this stopped every notification.
    assert vapid_subject("https://kth2.github.io/Trip_Butler/") == "https://kth2.github.io"
    assert vapid_subject("mailto:me@example.com") == "mailto:me@example.com"
    assert vapid_subject(None) == "https://github.com"


def test_real_push_signing_accepts_the_app_address(store, monkeypatch):
    """Runs pywebpush's own signing with the app's address, sending nothing."""
    import pywebpush

    calls = []

    class Resp:
        status_code = 201
        text = ""
        headers: dict = {}

    def fake_post(url, data=None, headers=None, timeout=None, **kw):
        calls.append(headers)
        return Resp()

    monkeypatch.setattr(pywebpush.requests, "post", fake_post)
    monkeypatch.setenv("APP_URL", "https://kth2.github.io/Trip_Butler/")
    from cryptography.hazmat.primitives.asymmetric import ec
    import base64

    key = ec.generate_private_key(ec.SECP256R1())
    from cryptography.hazmat.primitives import serialization

    p256dh = base64.urlsafe_b64encode(
        key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    ).decode().rstrip("=")
    auth = base64.urlsafe_b64encode(b"0123456789abcdef").decode().rstrip("=")
    store.subs = [{"id": "s1", "endpoint": "https://fcm.googleapis.com/fcm/send/abc", "p256dh": p256dh, "auth": auth}]
    assert WebPusher(store).send({"title": "x"}) == 1
    assert "vapid" in calls[0]["Authorization"].lower()


def with_insights(price, low=600, high=900, lowest=None, **kw):
    return obs(price, raw={"price_insights": {"lowest_price": lowest or price, "typical_price_range": [low, high]}}, **kw)


def test_below_googles_usual_price_is_a_buy_on_a_new_route(store):
    w = store.add_watch(destination="BKK", name="Bangkok")
    new = store.insert_observations([with_insights(550), with_insights(620, lowest=550, rank_in_search=2)])
    result = score_and_alert(store, store.get_preferences(), w["id"], "Bangkok", None, new, NOW)
    assert result["alert"]["price"] == 550
    assert "Below Google's usual RM600 to RM900 for these dates, so: Buy." in result["alert"]["body"]
    # The dearer fare of the same search is inside the usual range.
    assert store.scores[(new[1]["id"], "v2")]["verdict"] == "not_enough_data"


def test_usual_price_respects_budget_and_replaces_wait():
    hist = history(range(300, 600, 10))
    s = score_observation(obs(500), hist, PREFS, None, usual=(520, 700))
    assert s.verdict == "buy" and not any("Wait" in r for r in s.reasons)
    assert score_observation(obs(500), hist, PREFS, 450, usual=(520, 700)).verdict == "wait"
    assert score_observation(obs(520), hist, PREFS, None, usual=(520, 700)).verdict == "wait"


def test_usual_range_is_read_in_group_terms():
    total = with_insights(1200, low=1300, high=1800, lowest=1200, adults=2)
    each = with_insights(1200, low=650, high=900, lowest=600, adults=2)
    assert list(usual_ranges([total]).values()) == [(1300, 1800)]
    assert list(usual_ranges([each]).values()) == [(1300, 1800)]
    # A dearer fare first in the list doesn't confuse the group check.
    assert list(usual_ranges([with_insights(2400, low=1300, high=1800, lowest=1200, adults=2), total]).values()) == [(1300, 1800)]
    assert usual_ranges([obs(500), obs(500, raw={"price_insights": {}})]) == {}
