"""Cas d'usage : rattrapage des **mesures** depuis l'historique du fournisseur.

Pour chaque série de référence, on cherche dans la fenêtre ``[maintenant - max_days, maintenant]`` les intervalles sans
aucun point (au-delà de ``HOLE_SECONDS``) et on ne demande que ceux-là au fournisseur. Un équipement tout neuf (sonde
ajoutée plus tard) récupère ainsi ses ``max_days`` jours, un redémarrage après panne comble l'interruption, et une
relance quand tout est déjà là ne fait aucun appel. Seules de vraies valeurs du fournisseur sont écrites
(``origin = backfill``, jamais par-dessus un point ``live``) ; un trou que le fournisseur ne couvre pas reste un trou.
"""

from __future__ import annotations

import asyncio
import itertools
import logging
from dataclasses import dataclass

from app.application.ports import Clock, EquipmentRepository, MeasurementHistory, MeasurementRepository
from app.domain.values import Instant

log = logging.getLogger(__name__)

# Un point enregistré seulement quand la valeur change : un palier de quelques heures n'est pas un trou.
HOLE_SECONDS = 3 * 3600
DAY = 86400


@dataclass(frozen=True, slots=True)
class BackfillReport:
    series_checked: int = 0
    holes: int = 0
    points_written: int = 0

    def __str__(self) -> str:
        if self.series_checked == 0:
            return "Aucune série à rattraper."
        return (
            f"{self.series_checked} série(s) vérifiée(s), {self.holes} intervalle(s) manquant(s), "
            f"{self.points_written} mesure(s) ajoutée(s)."
        )


class BackfillMeasurements:
    def __init__(
        self,
        *,
        history: MeasurementHistory,
        equipment: EquipmentRepository,
        measurements: MeasurementRepository,
        clock: Clock,
        writer_lock: asyncio.Lock,
        retention_days: int = 0,
    ) -> None:
        self._history = history
        self._equipment = equipment
        self._measurements = measurements
        self._clock = clock
        self._lock = writer_lock
        self._retention_days = retention_days

    async def run(self) -> BackfillReport:
        now = self._clock.now()
        days = self._history.max_days
        if self._retention_days:
            days = min(days, self._retention_days)  # ne pas redemander ce que la purge supprime
        start = now + (-days * DAY)
        known = {e.id for e in await self._equipment.all()}
        checked = holes = written = 0
        for equipment_id, metric_key in await self._history.series():
            if equipment_id not in known:
                continue  # première lecture pas encore enregistrée : au prochain passage
            checked += 1
            points = await self._measurements.range(equipment_id, metric_key, start, now + 1)
            for lo, hi in missing_intervals([start, *(p.instant for p in points), now]):
                holes += 1
                fetched = await self._history.fetch_measurements(equipment_id, lo, hi)
                if fetched:
                    async with self._lock:
                        written += await self._measurements.append(fetched)
        return BackfillReport(checked, holes, written)


def missing_intervals(instants: list[Instant]) -> list[tuple[Instant, Instant]]:
    """Intervalles ``(a, b)`` entre deux instants consécutifs séparés de plus de ``HOLE_SECONDS``.

    ``instants`` est trié : début de fenêtre, points connus, fin de fenêtre.
    """
    return [(a, b) for a, b in itertools.pairwise(instants) if b - a > HOLE_SECONDS]
