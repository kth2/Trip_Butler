"""Web Push to the phone.

The push key pair is made on first use and kept in app_config: the public
half is readable by the app (to subscribe), the private half only with the
service role key. Nothing to set up by hand.
"""

from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlsplit

log = logging.getLogger(__name__)

PUBLIC_KEY = "vapid_public_key"
PRIVATE_KEY = "vapid_private_key"


def generate_keys() -> tuple[str, str]:
    """Return (public key for the browser, private key PEM)."""
    from cryptography.hazmat.primitives import serialization
    from py_vapid import Vapid02, b64urlencode

    v = Vapid02()
    v.generate_keys()
    public = b64urlencode(
        v.public_key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    )
    return public, v.private_pem().decode()


def ensure_keys(store: Any) -> tuple[str, str]:
    cfg = store.get_config([PUBLIC_KEY, PRIVATE_KEY])
    if cfg.get(PUBLIC_KEY) and cfg.get(PRIVATE_KEY):
        return cfg[PUBLIC_KEY], cfg[PRIVATE_KEY]
    public, private = generate_keys()
    store.set_config(PUBLIC_KEY, public, secret=False)
    store.set_config(PRIVATE_KEY, private, secret=True)
    log.info("Created Web Push keys.")
    return public, private


def vapid_subject(url: str | None) -> str:
    """The contact the push services see. It must be a mailto: address or a
    bare https://host: a link with a path (like the app's own address) is
    refused, and then no notification goes out at all."""
    if url and url.startswith("mailto:"):
        return url
    parts = urlsplit(url or "")
    if parts.scheme == "https" and parts.hostname:
        return f"https://{parts.hostname}"
    return "https://github.com"


class WebPusher:
    def __init__(self, store: Any, subject: str | None = None, sender: Any | None = None):
        self.store = store
        self.subject = vapid_subject(subject or os.environ.get("APP_URL"))
        self._sender = sender
        self._private: str | None = None

    def _send(self, sub: dict[str, Any], payload: str) -> None:
        if self._sender is not None:
            self._sender(sub, payload)
            return
        from py_vapid import Vapid02
        from pywebpush import webpush

        if self._private is None:
            self._private = ensure_keys(self.store)[1]
        webpush(
            subscription_info={"endpoint": sub["endpoint"], "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]}},
            data=payload,
            vapid_private_key=Vapid02.from_pem(self._private.encode()),
            vapid_claims={"sub": self.subject},
            ttl=12 * 3600,
            timeout=20,
        )

    def send(self, message: dict[str, Any]) -> int:
        payload = json.dumps(message)
        sent = 0
        for sub in self.store.push_subscriptions():
            try:
                self._send(sub, payload)
                sent += 1
                self.store.update_push_subscription(sub["id"], {"failures": 0, "last_success_at": datetime.now(timezone.utc).isoformat()})
            except Exception as e:  # pywebpush.WebPushException and network errors
                status = getattr(getattr(e, "response", None), "status_code", None)
                if status in (404, 410):
                    log.info("Push subscription expired; removing it.")
                    self.store.delete_push_subscription(sub["id"])
                else:
                    log.warning("Push failed: %s", e)
                    self.store.update_push_subscription(sub["id"], {"failures": int(sub.get("failures") or 0) + 1})
        return sent
