"""Implémentation Netatmo des ports ``EquipmentGateway``, ``MetricCatalog`` et ``MeasurementHistory``."""

from __future__ import annotations

import logging
import time
from typing import Any, Protocol

from app.adapters.outbound.netatmo.mapping import (
    ResolvedModule,
    Semantics,
    history_points,
    measurements_of,
    resolve_modules,
)
from app.application.ports import Clock, MetricInfo
from app.domain.errors import CredentialsRejected, ProviderThrottled
from app.domain.model import Equipment
from app.domain.values import EquipmentId, Instant, Measurement, MetricKey

log = logging.getLogger(__name__)

SNAPSHOT_REUSE_SECONDS = 30
HISTORY_PAGE = 1024
HISTORY_MAX_PAGES = 12


class NetatmoApi(Protocol):
    async def stations(self) -> list[dict[str, Any]]: ...

    async def measure(
        self, device_id: str, module_id: str | None, types: list[str], begin: int, end: int, *, limit: int = ...
    ) -> list[dict[str, Any]]: ...


class NetatmoGateway:
    """Une lecture ``getstationsdata`` par cycle (base et tous les modules, détectés à chaque lecture).

    ``list_equipment``, ``read_measurements`` et ``availability`` réutilisent la même lecture tant qu'elle a moins de
    ``SNAPSHOT_REUSE_SECONDS``. Un jeton refusé arrête définitivement les appels ; une limite d'appels les suspend.
    """

    def __init__(self, client: NetatmoApi, semantics: Semantics, clock: Clock, *, monotonic=time.monotonic) -> None:
        self._client = client
        self._semantics = semantics
        self._clock = clock
        self._monotonic = monotonic
        self._snapshot: tuple[float, Instant, list[ResolvedModule]] | None = None
        self._rejected = False
        self._blocked_until = 0.0

    async def list_equipment(self) -> list[Equipment]:
        _, _, modules = await self._read()
        return [m.equipment for m in modules]

    async def read_measurements(self, equipment_ids: list[EquipmentId] | None = None) -> list[Measurement]:
        _, polled_at, modules = await self._read()
        wanted = set(equipment_ids) if equipment_ids is not None else None
        return [x for m in modules if wanted is None or m.equipment.id in wanted for x in measurements_of(m, polled_at)]

    async def availability(self) -> dict[EquipmentId, bool]:
        _, _, modules = await self._read()
        return {m.equipment.id: m.reachable for m in modules}

    async def describe(self) -> list[MetricInfo]:
        """Port ``MetricCatalog`` : depuis la dernière lecture, sans appel réseau."""
        if self._snapshot is None:
            return []
        out = []
        for m in self._snapshot[2]:
            specs = [spec for _, spec in m.metrics] + ([m.battery] if m.battery_percent is not None else [])
            out += [MetricInfo(m.equipment.id, spec.key, spec.label, spec.unit) for spec in specs]
        return out

    async def modules(self) -> list[ResolvedModule]:
        """Modules de la dernière lecture (rafraîchie si elle date)."""
        return (await self._read())[2]

    async def _read(self) -> tuple[float, Instant, list[ResolvedModule]]:
        now = self._monotonic()
        if self._snapshot is not None and now - self._snapshot[0] < SNAPSHOT_REUSE_SECONDS:
            return self._snapshot
        if self._rejected:
            raise CredentialsRejected("jeton Netatmo refusé : appels arrêtés jusqu'au redémarrage")
        if now < self._blocked_until:
            raise ProviderThrottled("Netatmo : limite d'appels", retry_after=int(self._blocked_until - now) + 1)
        try:
            modules = resolve_modules(await self._client.stations(), self._semantics)
        except CredentialsRejected:
            self._rejected = True
            raise
        except ProviderThrottled as exc:
            self._blocked_until = now + (exc.retry_after or 0)
            raise
        self._snapshot = (now, self._clock.now(), modules)
        return self._snapshot


class NetatmoHistorySource:
    """``getmeasure`` : de vrais points à 30 min, pages de 1024 valeurs au plus (30 jours = 2 pages par module)."""

    def __init__(self, client: NetatmoApi, gateway: NetatmoGateway, clock: Clock, *, max_days: int = 30) -> None:
        self._client = client
        self._gateway = gateway
        self._clock = clock
        self._max_days = max_days

    @property
    def max_days(self) -> int:
        return self._max_days

    async def series(self) -> list[tuple[EquipmentId, MetricKey]]:
        # La température est la mesure commune à tous les modules ; sinon la première disponible.
        out = []
        for m in await self._gateway.modules():
            keys = [spec.key for _, spec in m.metrics]
            if keys:
                out.append((m.equipment.id, MetricKey("temperature") if MetricKey("temperature") in keys else keys[0]))
        return out

    async def fetch_measurements(self, equipment_id: EquipmentId, since: Instant, until: Instant) -> list[Measurement]:
        module = next((m for m in await self._gateway.modules() if m.equipment.id == equipment_id), None)
        if module is None or not module.data_types:
            return []
        polled_at = self._clock.now()
        points: dict[tuple[MetricKey, int], Measurement] = {}
        begin = since.epoch + 1
        for _ in range(HISTORY_MAX_PAGES):
            blocks = await self._client.measure(
                module.device_id, module.module_id, list(module.data_types), begin, until.epoch, limit=HISTORY_PAGE
            )
            page = history_points(module, blocks, polled_at)
            fresh = {(p.metric_key, p.instant.epoch): p for p in page if since < p.instant < until}
            if not fresh:
                break
            points |= fresh
            last = max(p.instant.epoch for p in page)
            if sum(len(b.get("value") or []) for b in blocks) < HISTORY_PAGE or last + 1 <= begin:
                break
            begin = last + 1
        return sorted(points.values(), key=lambda p: (p.instant.epoch, str(p.metric_key)))
