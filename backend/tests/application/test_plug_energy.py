"""Énergie des prises par jour : compteur du jour remis à zéro à minuit, réparti entre heures creuses et pleines."""

import asyncio
from datetime import date

import pytest

from app.adapters.outbound.fake import (
    InMemoryEquipmentRepository,
    InMemoryMeasurementRepository,
    InMemorySettingsRepository,
)
from app.adapters.outbound.system import FixedClock
from app.application.usecases.plug_energy import ENERGY_DAY, POWER, GetPlugEnergy
from app.application.usecases.prices import GetTariffPrices, SetTariffPrices
from app.domain.errors import InvalidSetting
from app.domain.model import Equipment, TariffPrices
from app.domain.services import TimeWindow
from app.domain.values import EquipmentId
from tests.builders import m, paris

PLUG = EquipmentId("plug_a")
DAY = date(2026, 10, 17)


OFF_PEAK = (TimeWindow(60, 360),)


async def build(*points, windows=OFF_PEAK, polls=()):
    equipment, measurements = InMemoryEquipmentRepository(), InMemoryMeasurementRepository()
    await equipment.upsert(
        [Equipment(PLUG, "Prise", "smart_plug"), Equipment(EquipmentId("fridge"), "Frigo", "fridge")]
    )
    await measurements.append([m(t, v, eq=PLUG, key=ENERGY_DAY) for t, v in points])
    await measurements.append([m(t, 0, eq=PLUG, key=POWER) for t in polls])
    return GetPlugEnergy(
        equipment=equipment, measurements=measurements, off_peak=windows, clock=FixedClock(paris(2026, 10, 18, 12))
    )


async def test_energy_is_split_by_time_spent_in_each_range():
    # 02:00-03:00 en heures creuses (+100 Wh), 10:00-11:00 en heures pleines (+50 Wh)
    usecase = await build(
        (paris(2026, 10, 17, 2).epoch, 0),
        (paris(2026, 10, 17, 3).epoch, 100),
        (paris(2026, 10, 17, 10).epoch, 100),
        (paris(2026, 10, 17, 11).epoch, 150),
    )
    [day] = await usecase.run(DAY, DAY)
    assert (day.wh, day.off_peak_wh, day.peak_wh) == (150, 100, 50)
    assert day.unassigned_wh == 0


async def test_a_day_with_a_single_late_reading_is_not_split():
    usecase = await build((paris(2026, 10, 17, 23, 59).epoch, 300))
    [day] = await usecase.run(DAY, DAY)
    assert day.wh == 300 and day.off_peak_wh == 0 and day.peak_wh == 0 and day.unassigned_wh == 300


async def test_without_off_peak_ranges_nothing_is_split():
    usecase = await build((paris(2026, 10, 17, 10).epoch, 40), windows=())
    [day] = await usecase.run(DAY, DAY)
    assert (day.wh, day.off_peak_wh, day.peak_wh) == (40, None, None)


async def test_only_plugs_are_reported_and_days_are_independent():
    usecase = await build(
        (paris(2026, 10, 16, 23, 59).epoch, 500), (paris(2026, 10, 17, 2).epoch, 10), (paris(2026, 10, 17, 3).epoch, 30)
    )
    days = await usecase.run(date(2026, 10, 16), DAY)
    assert [(d.day.day, d.wh) for d in days] == [(16, 500), (17, 30)]  # la remise à zéro de minuit n'est pas un delta


async def test_hourly_energy_follows_the_counter():
    usecase = await build(
        (paris(2026, 10, 17, 10).epoch, 0),
        (paris(2026, 10, 17, 10, 30).epoch, 40),
        (paris(2026, 10, 17, 11, 30).epoch, 100),
    )
    [plug] = await usecase.hourly(DAY)
    assert (plug.wh[10], plug.wh[11], sum(plug.wh), plug.unassigned_wh) == (70, 30, 100, 0)


async def test_after_idle_hours_the_last_poll_dates_the_first_increase():
    # veille depuis minuit, prise interrogée à 13:55 sans changement : les 80 Wh datent d'après
    usecase = await build((paris(2026, 10, 17, 14, 5).epoch, 80), polls=(paris(2026, 10, 17, 13, 55).epoch,))
    [plug] = await usecase.hourly(DAY)
    assert (plug.wh[13], plug.wh[14], plug.unassigned_wh) == (40, 40, 0)


async def test_without_a_poll_the_increase_is_left_out_of_the_hours():
    # la seule interrogation est celle qui a rapporté le changement
    usecase = await build((paris(2026, 10, 17, 14, 5).epoch, 80), polls=(paris(2026, 10, 17, 14, 5).epoch,))
    [plug] = await usecase.hourly(DAY)
    assert sum(plug.wh) == 0 and plug.unassigned_wh == 80


async def test_prices_are_validated_and_clearable():
    settings = InMemorySettingsRepository()
    setter, getter = SetTariffPrices(settings, asyncio.Lock()), GetTariffPrices(settings)
    assert await getter.run() == TariffPrices()
    assert await setter.run(0.1952, 0.2516) == TariffPrices(0.1952, 0.2516)
    assert await getter.run() == TariffPrices(0.1952, 0.2516)
    for bad in (0.0, -1.0, 10.0):
        with pytest.raises(InvalidSetting):
            await setter.run(bad, 0.2)
    assert await getter.run() == TariffPrices(0.1952, 0.2516)  # refus sans effet
    assert await setter.run(None, 0.2) == TariffPrices(None, 0.2)
