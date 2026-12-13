"""Protocole Meross (non documenté) : signatures et paquets, fonctions pures.

Établi par la sonde ``scripts/discover_meross.py`` (``docs/meross-discovery.md``). Rien ici ne fait d'entrée/sortie.
"""

from __future__ import annotations

import base64
import hashlib
import json
import secrets
import time
from typing import Any

# Constante de signature de l'appli mobile, acceptée par le cloud lors de la découverte (13/12/2026).
APP_SECRET = "23x17ahWarFH6w29"

ELECTRICITY = "Appliance.Control.Electricity"
CONSUMPTION_X = "Appliance.Control.ConsumptionX"


class SessionRejected(Exception):
    """Le broker MQTT refuse le jeton ou la clé de la session : il faut se reconnecter au cloud."""


def md5(text: str) -> str:
    return hashlib.md5(text.encode()).hexdigest()  # signature imposée par le protocole


def cloud_body(
    params: dict[str, Any], *, secret: str = APP_SECRET, now_ms: int | None = None, nonce: str | None = None
) -> dict[str, Any]:
    """Corps d'une requête cloud : paramètres JSON en base64 + ``sign = md5(secret + timestamp + nonce + params)``."""
    encoded = base64.b64encode(json.dumps(params, separators=(",", ":")).encode()).decode()
    stamp = int(time.time() * 1000) if now_ms is None else now_ms
    nonce = nonce or secrets.token_hex(8)
    return {"params": encoded, "sign": md5(f"{secret}{stamp}{nonce}{encoded}"), "timestamp": stamp, "nonce": nonce}


def device_packet(key: str, namespace: str, reply_topic: str, *, now: float | None = None) -> dict[str, Any]:
    """Requête GET à une prise via MQTT : ``sign = md5(messageId + clé + timestamp)``."""
    moment = time.time() if now is None else now
    message_id = md5(secrets.token_hex(16))
    stamp = int(moment)
    return {
        "header": {
            "messageId": message_id,
            "namespace": namespace,
            "method": "GET",
            "payloadVersion": 1,
            "from": reply_topic,
            "timestamp": stamp,
            "timestampMs": int(moment * 1000) % 1000,
            "sign": md5(f"{message_id}{key}{stamp}"),
            "triggerSrc": "Android",
        },
        "payload": {},
    }
