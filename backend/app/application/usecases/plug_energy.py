"""Cas d'usage : consommation des prises connectées par jour, répartie entre heures creuses et pleines."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Collection
from dataclasses import dataclass
from datetime import date, datetime, timedelta

from app.application.ports import Clock, EquipmentRepository, MeasurementRepository
from app.domain.model import PLUG_KIND
from app.domain.services import PARIS, TariffSplitter, TimeWindow
from app.domain.values import EquipmentId, Instant, Measurement, MeasurementValue, MetricKey

ENERGY_DAY = MetricKey("energy_day")


@dataclass(frozen=True, slots=True)
class PlugDay:
    """Énergie d'une prise sur une journée (heure de Paris), en Wh.

    ``wh`` est le dernier relevé du compteur du jour ; la répartition ne couvre que les intervalles assez courts entre
    relevés (``unassigned_wh`` = le reste, jamais attribué à une plage). ``off_peak_wh`` et ``peak_wh`` valent ``None``
    sans plages d'heures creuses configurées.
    """

    plug_id: EquipmentId
    day: date
    wh: float
    off_peak_wh: float | None
    peak_wh: float | None
    unassigned_wh: float


def _midnight(day: date) -> Instant:
    return Instant(int(datetime(day.year, day.month, day.day, tzinfo=PARIS).timestamp()))


class GetPlugEnergy:
    """Le compteur ``energy_day`` d'une prise repart de zéro à minuit : chaque jour est réparti séparément, à partir
    d'un zéro à minuit (la remise à zéro est un fait du matériel, pas une donnée devinée). Rien n'est stocké."""

    def __init__(
        self,
        *,
        equipment: EquipmentRepository,
        measurements: MeasurementRepository,
        off_peak: Collection[TimeWindow],
        clock: Clock,
    ) -> None:
        self._equipment = equipment
        self._measurements = measurements
        self._off_peak = tuple(off_peak)
        self._clock = clock

    async def run(self, since: date, until: date) -> list[PlugDay]:
        start = _midnight(since)
        end = Instant(min(_midnight(until + timedelta(days=1)).epoch, self._clock.now().epoch))
        splitter = TariffSplitter(self._off_peak) if self._off_peak else None
        out: list[PlugDay] = []
        for plug in sorted((e for e in await self._equipment.all() if e.kind == PLUG_KIND), key=lambda e: e.id):
            by_day: dict[date, list[Measurement]] = defaultdict(list)
            for m in await self._measurements.range(plug.id, ENERGY_DAY, start, end):
                if m.value.number is not None:
                    by_day[datetime.fromtimestamp(m.instant.epoch, PARIS).date()].append(m)
            for day, rows in sorted(by_day.items()):
                wh = rows[-1].value.number or 0.0
                if splitter is None:
                    out.append(PlugDay(plug.id, day, wh, None, None, 0.0))
                    continue
                zero = Measurement(
                    plug.id, ENERGY_DAY, _midnight(day), MeasurementValue.of_number(0.0), "derived", _midnight(day)
                )
                day_end = Instant(min(_midnight(day + timedelta(days=1)).epoch, end.epoch))
                split = splitter.split(rows, prior=zero, start=_midnight(day), end=day_end)
                part = next((d for d in split.days if d.day == day), None)
                if part is None:
                    out.append(PlugDay(plug.id, day, wh, 0.0, 0.0, wh))
                else:
                    out.append(PlugDay(plug.id, day, wh, part.off_peak_wh, part.peak_wh, part.unassigned_wh))
        return out
