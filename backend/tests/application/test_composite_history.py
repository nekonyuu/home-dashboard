"""Plusieurs sources d'historique de mesures derrière un seul port : routage par série, pannes isolées."""

from app.adapters.outbound.fake import FakeMeasurementHistory
from app.application.composite import CompositeHistory
from app.domain.errors import ProviderUnavailable
from app.domain.values import EquipmentId, Instant, MetricKey
from tests.builders import m

A, B = EquipmentId("weather_out"), EquipmentId("plug_1")
TEMP, ENERGY = MetricKey("temperature"), MetricKey("energy_day")


def sources():
    a = FakeMeasurementHistory([m(100, 5.0, eq=A, key=TEMP)], TEMP, max_days=30)
    b = FakeMeasurementHistory([m(200, 7.0, eq=B, key=ENERGY)], ENERGY, max_days=31)
    return a, b, CompositeHistory([a, b])


async def test_series_are_merged_and_depth_is_the_largest():
    _, _, history = sources()
    assert await history.series() == [(A, TEMP), (B, ENERGY)]
    assert history.max_days == 31


async def test_fetch_is_routed_to_the_source_that_owns_the_equipment():
    a, b, history = sources()
    await history.series()
    got = await history.fetch_measurements(B, Instant(0), Instant(1000))
    assert [x.value.number for x in got] == [7.0]
    assert a.requests == [] and len(b.requests) == 1


async def test_unknown_equipment_gives_nothing():
    _, _, history = sources()
    await history.series()
    assert await history.fetch_measurements(EquipmentId("x"), Instant(0), Instant(1000)) == []


async def test_a_failing_source_is_skipped_not_fatal():
    _, b, history = sources()
    b.series = _raise
    assert await history.series() == [(A, TEMP)]
    assert [x.equipment_id for x in await history.fetch_measurements(A, Instant(0), Instant(1000))] == [A]


async def _raise():
    raise ProviderUnavailable("panne")
