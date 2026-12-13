"""Accès à la fixture anonymisée de la sonde Meross (``fixtures/meross_anonymized.json``) et faux transports."""

from __future__ import annotations

import copy
import json
from collections.abc import Sequence
from functools import cache
from pathlib import Path
from typing import Any

FIXTURE = Path(__file__).with_name("fixtures") / "meross_anonymized.json"
NOW_EPOCH = 1797193700  # juste après les dernières réponses de la sonde


@cache
def _load() -> dict[str, Any]:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def fixture() -> dict[str, Any]:
    return copy.deepcopy(_load())


def devices() -> list[dict[str, Any]]:
    """Les 7 appareils du compte : 4 mss315 en ligne, 3 mss425f dont un hors ligne ; noms renseignés pour les tests."""
    out = fixture()["devices"]
    for i, device in enumerate(out, start=1):
        device["devName"] = f"Appareil {i}"
    return out


def replies(uuid: str) -> dict[str, dict[str, Any]]:
    """Réponses MQTT d'une prise : ``{espace de noms: {header, payload}}`` (sans le préfixe ``mqtt:``)."""
    raw = fixture()["responses"].get(uuid, {})
    return {k.removeprefix("mqtt:"): v for k, v in raw.items() if k.startswith("mqtt:")}


class FixtureClient:
    """Remplace ``MerossClient`` : sert la fixture, compte les appels, peut tomber en panne."""

    def __init__(self) -> None:
        self.calls: list[str] = []
        self.device_list = devices()
        self.silent: set[str] = set()  # prises qui ne répondent pas en MQTT
        self.fail_with: Exception | None = None

    async def devices(self) -> list[dict[str, Any]]:
        self.calls.append("devices")
        if self.fail_with is not None:
            raise self.fail_with
        return copy.deepcopy(self.device_list)

    async def read(self, uuids: Sequence[str], namespaces: Sequence[str]) -> dict[str, dict[str, dict[str, Any]]]:
        self.calls.append("read")
        if self.fail_with is not None:
            raise self.fail_with
        out: dict[str, dict[str, dict[str, Any]]] = {}
        for uuid in uuids:
            if uuid in self.silent:
                continue
            found = {ns: r for ns, r in replies(uuid).items() if ns in namespaces}
            if found:
                out[uuid] = found
        return out
