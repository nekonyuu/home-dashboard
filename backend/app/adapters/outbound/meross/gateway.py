"""Implémentation Meross des ports ``EquipmentGateway``, ``MetricCatalog`` et ``MeasurementHistory``."""

from __future__ import annotations

import logging
import time
from collections.abc import Sequence
from typing import Any, Protocol

from app.adapters.outbound.meross.mapping import (
    DayEnergy,
    ResolvedPlug,
    Semantics,
    day_entries,
    electricity_measurements,
    energy_measurement,
    resolve_plugs,
)
from app.adapters.outbound.meross.protocol import CONSUMPTION_X, ELECTRICITY
from app.application.ports import Clock, MetricInfo
from app.domain.errors import CredentialsRejected, ProviderThrottled
from app.domain.values import EquipmentId, Instant, Measurement, MetricKey, Origin

log = logging.getLogger(__name__)

SNAPSHOT_REUSE_SECONDS = 30
NAMESPACES = (ELECTRICITY, CONSUMPTION_X)


class MerossApi(Protocol):
    async def devices(self) -> list[dict[str, Any]]: ...

    async def read(self, uuids: Sequence[str], namespaces: Sequence[str]) -> dict[str, dict[str, dict[str, Any]]]: ...


class _Snapshot:
    __slots__ = ("at", "plugs", "polled_at", "replies")

    def __init__(
        self,
        at: float,
        polled_at: Instant,
        plugs: list[ResolvedPlug],
        replies: dict[str, dict[str, dict[str, Any]]],
    ) -> None:
        self.at, self.polled_at, self.plugs, self.replies = at, polled_at, plugs, replies


class MerossGateway:
    """Une lecture par cycle : ``devList`` (HTTP) puis, pour les prises en ligne, Electricity et ConsumptionX (MQTT).

    Les lectures sont réutilisées pendant ``SNAPSHOT_REUSE_SECONDS`` (``list_equipment``, ``read_measurements`` et
    ``availability`` se suivent dans un cycle). Des identifiants refusés arrêtent définitivement les appels ; une limite
    d'appels les suspend. Une prise muette est simplement absente du cycle : jamais de valeur inventée.
    """

    def __init__(self, client: MerossApi, semantics: Semantics, clock: Clock, *, monotonic=time.monotonic) -> None:
        self._client = client
        self._semantics = semantics
        self._clock = clock
        self._monotonic = monotonic
        self._snapshot: _Snapshot | None = None
        self._rejected = False
        self._blocked_until = 0.0

    async def list_equipment(self):
        return [p.equipment for p in (await self._read()).plugs]

    async def read_measurements(self, equipment_ids: list[EquipmentId] | None = None) -> list[Measurement]:
        snap = await self._read()
        wanted = set(equipment_ids) if equipment_ids is not None else None
        out: list[Measurement] = []
        for plug in snap.plugs:
            if wanted is not None and plug.equipment.id not in wanted:
                continue
            replies = snap.replies.get(plug.uuid, {})
            out += electricity_measurements(plug, replies.get(ELECTRICITY), self._semantics, snap.polled_at)
            entries = day_entries(replies.get(CONSUMPTION_X), snap.polled_at)
            if entries:  # le dernier jour mis à jour ; les jours précédents relèvent du rattrapage
                out.append(energy_measurement(plug, entries[-1], self._semantics, snap.polled_at))
        return out

    async def availability(self) -> dict[EquipmentId, bool]:
        return {p.equipment.id: p.online for p in (await self._read()).plugs}

    async def describe(self) -> list[MetricInfo]:
        """Port ``MetricCatalog`` : depuis la dernière lecture, sans appel réseau."""
        if self._snapshot is None:
            return []
        return [
            MetricInfo(p.equipment.id, spec.key, spec.label, spec.unit)
            for p in self._snapshot.plugs
            for spec in self._semantics.metrics()
        ]

    async def plugs(self) -> list[ResolvedPlug]:
        return (await self._read()).plugs

    def day_entries(self, plug: ResolvedPlug) -> list[DayEnergy]:
        """Entrées journalières de la dernière lecture (sans appel réseau) ; vide si la prise n'a pas répondu."""
        if self._snapshot is None:
            return []
        return day_entries(self._snapshot.replies.get(plug.uuid, {}).get(CONSUMPTION_X), self._snapshot.polled_at)

    async def _read(self) -> _Snapshot:
        now = self._monotonic()
        if self._snapshot is not None and now - self._snapshot.at < SNAPSHOT_REUSE_SECONDS:
            return self._snapshot
        if self._rejected:
            raise CredentialsRejected("identifiants Meross refusés : appels arrêtés jusqu'au redémarrage")
        if now < self._blocked_until:
            raise ProviderThrottled("Meross : limite d'appels", retry_after=int(self._blocked_until - now) + 1)
        try:
            plugs = resolve_plugs(await self._client.devices(), self._semantics)
            online = [p.uuid for p in plugs if p.online]
            replies = await self._client.read(online, NAMESPACES) if online else {}
        except CredentialsRejected:
            self._rejected = True
            raise
        except ProviderThrottled as exc:
            self._blocked_until = now + (exc.retry_after or 0)
            raise
        self._snapshot = _Snapshot(now, self._clock.now(), plugs, replies)
        return self._snapshot


class MerossHistorySource:
    """Rattrapage des jours passés : ``ConsumptionX`` donne déjà ~31 jours à chaque lecture, **aucun appel de plus**.

    Les points sont datés par le fournisseur (``time`` de chaque jour) ; un jour absent du cloud reste un trou.
    """

    def __init__(self, gateway: MerossGateway, semantics: Semantics, clock: Clock, *, max_days: int = 31) -> None:
        self._gateway = gateway
        self._semantics = semantics
        self._clock = clock
        self._max_days = max_days

    @property
    def max_days(self) -> int:
        return self._max_days

    async def series(self) -> list[tuple[EquipmentId, MetricKey]]:
        key = self._semantics.daily_energy.key
        return [(p.equipment.id, key) for p in await self._gateway.plugs()]

    async def fetch_measurements(self, equipment_id: EquipmentId, since: Instant, until: Instant) -> list[Measurement]:
        plug = next((p for p in await self._gateway.plugs() if p.equipment.id == equipment_id), None)
        if plug is None:
            return []
        polled_at = self._clock.now()
        return [
            energy_measurement(plug, e, self._semantics, polled_at, origin=Origin.BACKFILL)
            for e in self._gateway.day_entries(plug)
            if since < e.instant < until
        ]
