"""Port sortant optionnel : historique fourni par le fournisseur (catch-up niveau C)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Protocol

from app.domain.values import EnergyDay, EquipmentId, Instant, Measurement, MetricKey


@dataclass(frozen=True, slots=True)
class HistoryCapabilities:
    energy_daily: bool = False
    max_days: int = 0


class HistorySource(Protocol):
    def capabilities(self) -> HistoryCapabilities: ...

    async def fetch_energy_days(self, since: date, until: date) -> list[EnergyDay]:
        """Jours ``[since, until]`` disponibles (le fournisseur peut en renvoyer moins)."""
        ...


class MeasurementHistory(Protocol):
    """Historique de **mesures** fourni par le fournisseur (distinct de l'énergie journalière).

    Les points renvoyés sont de vraies valeurs datées par le fournisseur : rien n'est interpolé ni inventé.
    """

    @property
    def max_days(self) -> int:
        """Profondeur à rattraper (jours)."""
        ...

    async def series(self) -> list[tuple[EquipmentId, MetricKey]]:
        """Une série de référence par équipement dont l'historique est disponible (sert à repérer les trous)."""
        ...

    async def fetch_measurements(self, equipment_id: EquipmentId, since: Instant, until: Instant) -> list[Measurement]:
        """Mesures de l'équipement dans ``(since, until)``, toutes métriques, ``origin = backfill``."""
        ...
