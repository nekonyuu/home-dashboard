"""Cas d'usage : évaluer les règles de notification et envoyer ce qui est nouveau.

Appelé régulièrement, indépendamment de la collecte (il doit aussi voir qu'elle est en panne). Il ne lit que la base.
Une alerte d'état est annoncée à son apparition puis à son rétablissement (son état est mémorisé en base : un
redémarrage n'annonce rien de nouveau). Si l'envoi échoue, rien n'est mémorisé : il est retenté à l'évaluation suivante.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass

from app.application.ports import (
    AlertStateRepository,
    Clock,
    EquipmentRepository,
    GapRepository,
    MeasurementRepository,
    Notifier,
    PollLogRepository,
)
from app.application.usecases.notifications import GetNotificationSettings
from app.domain import alerts as rules
from app.domain.alerts import Alert, AlertState, Notification, NotifyTarget, Rule
from app.domain.errors import NotificationFailed
from app.domain.model import Equipment
from app.domain.values import EquipmentId, ErrorKind, Instant, MetricKey

log = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class AlertSources:
    """Où lire chaque grandeur surveillée (nommé par la racine de composition, comme ``CycleSources``)."""

    dhw: EquipmentId
    dhw_temperature: MetricKey
    dhw_status: MetricKey  # 1 = chauffe de l'eau chaude en cours
    dhw_enabled: MetricKey
    generator: EquipmentId
    pressure: MetricKey
    co2_kind: str
    co2: MetricKey
    appliance_kinds: tuple[str, ...]
    run_state: MetricKey
    run_done_code: int


@dataclass(frozen=True, slots=True)
class EvaluationResult:
    sent: int = 0
    failed: int = 0


class EvaluateAlerts:
    def __init__(
        self,
        *,
        sources: AlertSources,
        settings: GetNotificationSettings,
        state: AlertStateRepository,
        notifier: Notifier,
        measurements: MeasurementRepository,
        equipment: EquipmentRepository,
        gaps: GapRepository,
        poll_log: PollLogRepository,
        clock: Clock,
        writer_lock: asyncio.Lock,
    ) -> None:
        self._src = sources
        self._settings = settings
        self._state = state
        self._notifier = notifier
        self._measurements = measurements
        self._equipment = equipment
        self._gaps = gaps
        self._poll_log = poll_log
        self._clock = clock
        self._lock = writer_lock
        self._sent = self._failed = 0

    async def run(self) -> EvaluationResult:
        settings = await self._settings.run()
        states = {s.key: s for s in await self._state.all()}
        if not (settings.enabled and settings.topic):
            if states:  # désactivé : on oublie tout, une réactivation ré-annoncera ce qui est encore vrai
                async with self._lock:
                    await self._state.clear()
            return EvaluationResult()
        dropped = [k for k, s in states.items() if s.rule not in settings.rules]
        if dropped:
            async with self._lock:
                await self._state.delete(dropped)
            states = {k: s for k, s in states.items() if k not in dropped}

        now = self._clock.now()
        self._sent = self._failed = 0
        equipment = {e.id: e for e in await self._equipment.all()}
        collecting, alerts = await self._collection(now)
        enabled = settings.rules
        if Rule.COLLECTION not in enabled:
            alerts = []
        if collecting:  # les données d'Atlantic ne valent rien si la collecte est arrêtée
            if Rule.DHW in enabled:
                alerts += await self._dhw(now, states, equipment)
            if Rule.PRESSURE in enabled:
                alerts += await self._pressure(states)
        if Rule.CO2 in enabled:
            alerts += await self._co2(now, states, equipment)

        target = settings.target
        for alert in alerts:
            await self._transition(target, alert, states, now)
        if Rule.APPLIANCE in enabled:
            await self._appliances(target, now, states, equipment)
        return EvaluationResult(self._sent, self._failed)

    # --- envoi et mémoire ---------------------------------------------------------------------------------------

    async def _send(self, target: NotifyTarget, notification: Notification) -> bool:
        try:
            await self._notifier.send(target, notification)
        except NotificationFailed as exc:
            self._failed += 1
            log.warning("Notification non envoyée : %s", exc)
            return False
        self._sent += 1
        return True

    async def _remember(self, state: AlertState) -> None:
        async with self._lock:
            await self._state.put(state)

    async def _forget(self, key: str) -> None:
        async with self._lock:
            await self._state.delete([key])

    async def _transition(
        self, target: NotifyTarget, alert: Alert, states: dict[str, AlertState], now: Instant
    ) -> None:
        announced = alert.key in states
        if alert.active and not announced:
            if await self._send(target, alert.raised):
                await self._remember(AlertState(alert.key, alert.rule, now))
        elif alert.active is False and announced and await self._send(target, alert.cleared):
            await self._forget(alert.key)

    # --- lecture ------------------------------------------------------------------------------------------------

    async def _series(
        self, equipment_id: EquipmentId, metric: MetricKey, start: Instant, now: Instant
    ) -> list[tuple[Instant, float]]:
        """Valeurs de ``[start, now]``, précédées de celle en vigueur à ``start`` (elle vaut jusqu'à la suivante)."""
        out = []
        carried = await self._measurements.last_recorded(equipment_id, metric, start)
        points = [carried] if carried else []
        points += await self._measurements.range(equipment_id, metric, start, now + 1)
        for m in points:
            if m.value.is_numeric and m.value.number is not None:
                out.append((m.instant, m.value.number))
        return out

    async def _gap_floor(self, start: Instant, now: Instant) -> Instant | None:
        """Fin du dernier trou de collecte de la fenêtre : avant elle, on ne sait pas ce qui s'est passé."""
        gaps = await self._gaps.list(start, now)
        return max((g.end for g in gaps), default=None)

    async def _latest_number(self, equipment_id: EquipmentId, metric: MetricKey) -> float | None:
        for m in await self._measurements.latest(equipment_id):
            if m.metric_key == metric and m.value.is_numeric:
                return m.value.number
        return None

    # --- règles -------------------------------------------------------------------------------------------------

    async def _collection(self, now: Instant) -> tuple[bool, list[Alert]]:
        last = await self._poll_log.last_success()
        recent = await self._poll_log.recent(1)
        refused = bool(recent) and recent[0].error_kind is ErrorKind.CREDENTIALS
        alerts = rules.collection_alerts(now, last.at if last else None, refused)
        down = next(a for a in alerts if a.key == "collection_down")
        collecting = last is not None and not refused and down.active is not True
        return collecting, alerts

    async def _dhw(
        self, now: Instant, states: dict[str, AlertState], equipment: dict[EquipmentId, Equipment]
    ) -> list[Alert]:
        src = self._src
        enabled = await self._latest_number(src.dhw, src.dhw_enabled) != 0  # absent : on suppose l'ECS activée
        temperatures = await self._series(src.dhw, src.dhw_temperature, Instant(now.epoch - 4 * 3600), now)
        cold = rules.dhw_cold_alert(
            now,
            temperatures,
            was_active="dhw_cold" in states,
            floor=await self._gap_floor(Instant(now.epoch - 4 * 3600), now),
            enabled=enabled,
        )
        window = Instant(now.epoch - rules.DHW_IDLE_AFTER)
        status = await self._series(src.dhw, src.dhw_status, window, now)
        dhw = equipment.get(src.dhw)
        covered = (
            dhw is not None
            and dhw.first_seen is not None
            and dhw.first_seen <= window
            and await self._gap_floor(window, now) is None
        )
        idle = rules.dhw_idle_alert(
            status, heating_now=status[-1][1] == 1 if status else None, window_covered=covered, enabled=enabled
        )
        return [cold, idle]

    async def _pressure(self, states: dict[str, AlertState]) -> list[Alert]:
        value = await self._latest_number(self._src.generator, self._src.pressure)
        return [rules.pressure_alert(value, was_active="pressure_low" in states)]

    async def _co2(
        self, now: Instant, states: dict[str, AlertState], equipment: dict[EquipmentId, Equipment]
    ) -> list[Alert]:
        out = []
        start = Instant(now.epoch - 2 * 3600)
        floor = await self._gap_floor(start, now)
        for e in sorted(equipment.values(), key=lambda e: e.id):
            if e.kind != self._src.co2_kind or e.available is False:
                continue
            values = await self._series(e.id, self._src.co2, start, now)
            out.append(
                rules.co2_alert(str(e.id), e.label, now, values, was_active=f"co2:{e.id}" in states, floor=floor)
            )
        return out

    async def _appliances(
        self, target: NotifyTarget, now: Instant, states: dict[str, AlertState], equipment: dict[EquipmentId, Equipment]
    ) -> None:
        """Fin de cycle : une notification par appareil, le curseur (dernière mesure traitée) évite les doublons.

        Au premier passage le curseur se place sur la dernière mesure connue : ce qui s'est terminé avant l'activation
        n'est pas annoncé. Sans aucune mesure, il part de zéro : tout ce qui arrivera est nouveau, même daté (par le
        cloud, qui publie parfois avec retard) d'avant ce passage.
        """
        src = self._src
        for e in sorted(equipment.values(), key=lambda e: e.id):
            if e.kind not in src.appliance_kinds or e.available is False:
                continue
            key = f"appliance:{e.id}"
            cursor = states.get(key)
            if cursor is None:
                last = await self._measurements.last_recorded(e.id, src.run_state, now + 1)
                await self._remember(AlertState(key, Rule.APPLIANCE, last.instant if last else Instant(0)))
                continue
            points = await self._measurements.range(e.id, src.run_state, cursor.since + 1, now + 1)
            if not points:
                continue
            done = [p for p in points if p.value.number == src.run_done_code]
            fresh = bool(done) and now - done[-1].instant <= rules.APPLIANCE_DONE_MAX_AGE
            if fresh and not await self._send(target, rules.appliance_done(e.label, e.kind)):
                continue  # le curseur n'avance pas : nouvel essai à la prochaine évaluation
            await self._remember(AlertState(key, Rule.APPLIANCE, points[-1].instant))
