"""Accès à la fixture anonymisée de la sonde Netatmo (``fixtures/netatmo_anonymized.json``)."""

from __future__ import annotations

import copy
import json
from functools import cache
from pathlib import Path
from typing import Any

FIXTURE = Path(__file__).with_name("fixtures") / "netatmo_anonymized.json"


@cache
def _load() -> dict[str, Any]:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def fixture() -> dict[str, Any]:
    return copy.deepcopy(_load())


def stations() -> list[dict[str, Any]]:
    return fixture()["stations"]


def module_of_type(netatmo_type: str, index: int = 0) -> dict[str, Any]:
    found = [m for s in stations() for m in [s, *s.get("modules", [])] if m["type"] == netatmo_type]
    return found[index]


class FixtureClient:
    """Remplace ``NetatmoClient`` : sert la fixture, tranche l'historique comme l'API, compte les appels."""

    def __init__(self) -> None:
        self.calls: list[str] = []
        self.fail_with: Exception | None = None
        self.station_list: list[dict[str, Any]] = stations()
        self.series: dict[str, list[tuple[int, list[float | None]]]] = {}
        self.measure_calls: list[tuple[str, int, int]] = []
        for key, result in fixture()["measures"].items():
            self.series[key] = [
                (b["beg_time"] + i * b["step_time"], row) for b in result["body"] for i, row in enumerate(b["value"])
            ]

    async def stations(self) -> list[dict[str, Any]]:
        self.calls.append("stations")
        if self.fail_with is not None:
            raise self.fail_with
        return copy.deepcopy(self.station_list)

    async def measure(
        self, device_id: str, module_id: str | None, types: list[str], begin: int, end: int, *, limit: int = 1024
    ) -> list[dict[str, Any]]:
        self.calls.append("measure")
        if self.fail_with is not None:
            raise self.fail_with
        self.measure_calls.append((module_id or device_id, begin, end))
        rows = [(t, r) for t, r in self.series.get(module_id or device_id, []) if begin <= t <= end][:limit]
        # comme l'API : un bloc par plage continue, `beg_time` repart après un trou
        blocks: list[dict[str, Any]] = []
        for t, row in rows:
            if blocks and t == blocks[-1]["beg_time"] + len(blocks[-1]["value"]) * 1800:
                blocks[-1]["value"].append(row)
            else:
                blocks.append({"beg_time": t, "step_time": 1800, "value": [row]})
        return blocks
