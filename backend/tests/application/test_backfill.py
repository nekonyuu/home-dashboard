"""Rattrapage des mesures depuis l'historique fournisseur : seulement les trous, jamais d'invention."""

import asyncio

import pytest

from app.adapters.outbound.fake import (
    FakeMeasurementHistory,
    InMemoryEquipmentRepository,
    InMemoryMeasurementRepository,
)
from app.adapters.outbound.system import FixedClock
from app.application.usecases.backfill import DAY, HOLE_SECONDS, BackfillMeasurements, missing_intervals
from app.domain.model import Equipment
from app.domain.values import EquipmentId, Instant, MetricKey, Origin
from tests.builders import m, paris

NOW = paris(2026, 12, 1, 12)
OUT = EquipmentId("weather_out")
TEMP = MetricKey("temperature")
STEP = 1800


def points(start: int, end: int, eq=OUT, origin=Origin.BACKFILL):
    return [m(t, 5.0, eq=eq, key=TEMP, origin=origin, polled=NOW) for t in range(start, end, STEP)]


class Env:
    def __init__(self, provider, *, known=(OUT,), retention_days=0):
        self.equipment = InMemoryEquipmentRepository()
        self.measurements = InMemoryMeasurementRepository()
        self.history = FakeMeasurementHistory(provider)
        self.known = known
        self.uc = BackfillMeasurements(
            history=self.history,
            equipment=self.equipment,
            measurements=self.measurements,
            clock=FixedClock(NOW),
            writer_lock=asyncio.Lock(),
            retention_days=retention_days,
        )

    async def run(self):
        await self.equipment.upsert(
            [Equipment(e, str(e), "weather_outdoor", first_seen=NOW, last_seen=NOW) for e in self.known]
        )
        return await self.uc.run()

    async def stored(self, eq=OUT):
        return await self.measurements.range(eq, TEMP, Instant(0), NOW + 1)


def full_history(days=40):
    return points(NOW.epoch - days * DAY, NOW.epoch)


async def test_new_equipment_gets_its_full_window_and_nothing_older():
    env = Env(full_history())
    report = await env.run()
    stored = await env.stored()
    assert report.series_checked == 1 and report.holes == 1 and report.points_written == len(stored)
    assert min(p.instant.epoch for p in stored) > NOW.epoch - 30 * DAY and all(
        p.origin is Origin.BACKFILL for p in stored
    )
    assert env.history.requests == [(OUT, Instant(NOW.epoch - 30 * DAY), NOW)]


async def test_second_run_makes_no_call_when_nothing_is_missing():
    env = Env(full_history())
    await env.run()
    env.history.requests.clear()
    report = await env.run()
    assert report.holes == 0 and report.points_written == 0 and env.history.requests == []


async def test_only_the_missing_interval_is_requested():
    env = Env(full_history())
    start = NOW.epoch - 30 * DAY
    await env.measurements.append(points(start, NOW.epoch - 5 * DAY) + points(NOW.epoch - 2 * DAY, NOW.epoch))
    report = await env.run()
    assert env.history.requests == [(OUT, Instant(NOW.epoch - 5 * DAY - STEP), Instant(NOW.epoch - 2 * DAY))]
    assert report.holes == 1 and report.points_written > 0


async def test_live_points_are_never_overwritten_and_short_pauses_are_not_holes():
    live = [m(NOW.epoch - 3600 * h, 7.0, eq=OUT, key=TEMP, origin=Origin.LIVE) for h in range(0, 24 * 30, 2)]
    env = Env(full_history())
    await env.measurements.append(live)
    report = await env.run()
    assert report.holes <= 1  # seul le début de fenêtre peut manquer
    assert all(p.value.number == 7.0 for p in await env.stored() if p.origin is Origin.LIVE)


async def test_a_gap_the_provider_does_not_cover_stays_a_gap():
    present = points(NOW.epoch - 30 * DAY, NOW.epoch - 10 * DAY) + points(NOW.epoch - 5 * DAY, NOW.epoch)
    env = Env(present)  # le fournisseur n'a rien entre J-10 et J-5
    report = await env.run()
    stored = await env.stored()
    assert not any(NOW.epoch - 10 * DAY < p.instant.epoch < NOW.epoch - 5 * DAY for p in stored)
    assert report.points_written == len(stored)


async def test_unknown_equipment_is_skipped_until_its_first_collection():
    env = Env(full_history(), known=())
    report = await env.run()
    assert report.series_checked == 0 and env.history.requests == [] and await env.stored() == []


async def test_retention_shortens_the_window():
    env = Env(full_history(), retention_days=7)
    await env.run()
    assert env.history.requests == [(OUT, Instant(NOW.epoch - 7 * DAY), NOW)]


async def test_provider_error_propagates_and_writes_nothing():
    env = Env(full_history())
    env.history.fail_with = RuntimeError("boom")
    with pytest.raises(RuntimeError):
        await env.run()
    assert await env.stored() == []


async def test_each_equipment_is_handled_independently():
    other = EquipmentId("weather_in")
    env = Env(full_history() + points(NOW.epoch - 2 * DAY, NOW.epoch, eq=other), known=(OUT, other))
    report = await env.run()
    assert report.series_checked == 2
    assert len(await env.stored(other)) == len(points(NOW.epoch - 2 * DAY, NOW.epoch))


def test_missing_intervals_uses_the_hole_threshold():
    a = Instant(0)
    assert missing_intervals([a, a + HOLE_SECONDS, a + 2 * HOLE_SECONDS]) == []
    assert missing_intervals([a, a + HOLE_SECONDS + 1, a + HOLE_SECONDS + 2]) == [(a, a + HOLE_SECONDS + 1)]


def test_report_is_readable():
    from app.application.usecases.backfill import BackfillReport

    assert "Aucune série" in str(BackfillReport())
    assert "2 série(s)" in str(BackfillReport(2, 3, 40))
