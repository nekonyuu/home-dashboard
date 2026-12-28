"""Cas d'usage : consommation des prises connectées par jour, répartie entre heures creuses et pleines."""

from __future__ import annotations

from bisect import bisect_right
from collections import defaultdict
from collections.abc import Collection
from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta

from app.application.ports import Clock, EquipmentRepository, MeasurementRepository
from app.domain.model import PLUG_KIND
from app.domain.services import PARIS, TariffSplit, TariffSplitter, TimeWindow
from app.domain.values import EquipmentId, Instant, Measurement, MeasurementValue, MetricKey

ENERGY_DAY = MetricKey("energy_day")
# relevé à chaque interrogation d'une prise qui répond : la trace que la prise a été lue
POWER = MetricKey("power")
# écart minimal entre une interrogation et un changement du compteur pour qu'ils ne soient pas la même lecture
SAME_POLL_SECONDS = 60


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


@dataclass(frozen=True, slots=True)
class PlugHours:
    """Énergie d'une prise heure par heure (heure de Paris) sur une journée, en Wh ; ``unassigned_wh`` n'est placée
    dans aucune heure."""

    plug_id: EquipmentId
    wh: tuple[float, ...]
    unassigned_wh: float


def _confirm_unchanged(rows: list[Measurement], polls: list[int], zero: Measurement) -> list[Measurement]:
    """Le compteur n'est enregistré qu'à ses changements : après une longue veille, on ne saurait pas quand placer le
    premier delta. Une interrogation réussie de la prise sans changement prouve que le compteur valait encore sa
    valeur précédente : ce relevé est rétabli, juste avant le changement."""
    out: list[Measurement] = []
    previous = zero
    for row in rows:
        i = bisect_right(polls, row.instant.epoch - SAME_POLL_SECONDS)
        if i and polls[i - 1] > previous.instant.epoch:
            out.append(replace(previous, instant=Instant(polls[i - 1]), source="derived"))
        out.append(row)
        previous = row
    return out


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
        splitter = TariffSplitter(self._off_peak)
        out: list[PlugDay] = []
        for plug_id, day, wh, split in await self._split(splitter, since, until):
            if not self._off_peak:
                out.append(PlugDay(plug_id, day, wh, None, None, 0.0))
                continue
            part = next((d for d in split.days if d.day == day), None)
            if part is None:
                out.append(PlugDay(plug_id, day, wh, 0.0, 0.0, wh))
            else:
                out.append(PlugDay(plug_id, day, wh, part.off_peak_wh, part.peak_wh, part.unassigned_wh))
        return out

    async def hourly(self, day: date) -> list[PlugHours]:
        out: list[PlugHours] = []
        for plug_id, _, wh, split in await self._split(TariffSplitter(self._off_peak), day, day):
            hours = tuple(round(a + b, 3) for a, b in zip(split.hourly_off_peak_wh, split.hourly_peak_wh, strict=True))
            out.append(PlugHours(plug_id, hours, round(max(wh - sum(hours), 0.0), 3)))
        return out

    async def _split(
        self, splitter: TariffSplitter, since: date, until: date
    ) -> list[tuple[EquipmentId, date, float, TariffSplit]]:
        """Par prise et par jour relevé : dernier compteur du jour et sa répartition dans le temps."""
        start = _midnight(since)
        end = Instant(min(_midnight(until + timedelta(days=1)).epoch, self._clock.now().epoch))
        out: list[tuple[EquipmentId, date, float, TariffSplit]] = []
        for plug in sorted((e for e in await self._equipment.all() if e.kind == PLUG_KIND), key=lambda e: e.id):
            by_day: dict[date, list[Measurement]] = defaultdict(list)
            for m in await self._measurements.range(plug.id, ENERGY_DAY, start, end):
                if m.value.number is not None:
                    by_day[datetime.fromtimestamp(m.instant.epoch, PARIS).date()].append(m)
            if not by_day:
                continue
            polls = sorted(m.instant.epoch for m in await self._measurements.range(plug.id, POWER, start, end))
            for day, rows in sorted(by_day.items()):
                zero = Measurement(
                    plug.id, ENERGY_DAY, _midnight(day), MeasurementValue.of_number(0.0), "derived", _midnight(day)
                )
                day_end = Instant(min(_midnight(day + timedelta(days=1)).epoch, end.epoch))
                split = splitter.split(
                    _confirm_unchanged(rows, polls, zero), prior=zero, start=_midnight(day), end=day_end
                )
                out.append((plug.id, day, rows[-1].value.number or 0.0, split))
        return out
