"""Évaluation des alertes sur des doublures en mémoire : annonce unique, rétablissement, reprise après échec d'envoi."""

from __future__ import annotations

import asyncio

import pytest

from app.adapters.outbound.fake import (
    FakeNotifier,
    InMemoryAlertStateRepository,
    InMemoryEquipmentRepository,
    InMemoryGapRepository,
    InMemoryMeasurementRepository,
    InMemoryPollLogRepository,
    InMemorySettingsRepository,
)
from app.adapters.outbound.system import FixedClock
from app.application.usecases.alerts import AlertSources, EvaluateAlerts
from app.application.usecases.notifications import GetNotificationSettings, SetNotificationSettings
from app.domain.alerts import Rule
from app.domain.model import Equipment, Gap, GapCause
from app.domain.values import EquipmentId, ErrorKind, Instant, MetricKey, PollOutcome
from tests.builders import m

NOW = Instant(10_000_000)
HOUR = 3600
DHW, GEN, WASHER, DISH = (EquipmentId(x) for x in ("dhw", "generator", "washer", "dishwasher"))
WEATHER, BEDROOM = EquipmentId("weather_a"), EquipmentId("weather_b")
TEMP, STATUS, ON = (MetricKey(x) for x in ("dhw_temperature", "dhw_status", "dhw_on"))
PRESSURE, CO2, RUN = MetricKey("water_pressure"), MetricKey("co2"), MetricKey("run_state")
SOURCES = AlertSources(
    dhw=DHW,
    dhw_temperature=TEMP,
    dhw_status=STATUS,
    dhw_enabled=ON,
    generator=GEN,
    pressure=PRESSURE,
    co2_kind="weather_indoor",
    co2=CO2,
    appliance_kinds=("washer", "dishwasher"),
    run_state=RUN,
    run_done_code=4,
)


def ago(seconds: int) -> Instant:
    return Instant(NOW.epoch - seconds)


class World:
    def __init__(self) -> None:
        self.clock = FixedClock(NOW)
        self.measurements = InMemoryMeasurementRepository()
        self.equipment = InMemoryEquipmentRepository()
        self.gaps = InMemoryGapRepository()
        self.poll_log = InMemoryPollLogRepository()
        self.state = InMemoryAlertStateRepository()
        self.user_settings = InMemorySettingsRepository()
        self.notifier = FakeNotifier()
        self.settings = GetNotificationSettings(self.user_settings)
        self.evaluate = EvaluateAlerts(
            sources=SOURCES,
            settings=self.settings,
            state=self.state,
            notifier=self.notifier,
            measurements=self.measurements,
            equipment=self.equipment,
            gaps=self.gaps,
            poll_log=self.poll_log,
            clock=self.clock,
            writer_lock=asyncio.Lock(),
        )

    async def configure(self, *, enabled=True, rules=tuple(Rule), topic="maison-1") -> None:
        await SetNotificationSettings(self.user_settings, asyncio.Lock()).run(
            enabled=enabled, url="http://ntfy:80", topic=topic, rules=rules
        )

    async def add_equipment(self, *items: tuple[EquipmentId, str, str]) -> None:
        old = ago(30 * 24 * HOUR)
        await self.equipment.upsert(
            [Equipment(i, label, kind, available=True, first_seen=old, last_seen=NOW) for i, label, kind in items]
        )

    async def put(self, eq: EquipmentId, key: MetricKey, *points: tuple[int, float]) -> None:
        await self.measurements.append([m(ago(s), v, eq=eq, key=key) for s, v in points])

    async def healthy_collection(self) -> None:
        await self.poll_log.add(PollOutcome.success(ago(60), 10, 1))

    @property
    def titles(self) -> list[str]:
        return self.notifier.titles


@pytest.fixture
async def world() -> World:
    w = World()
    await w.configure()
    return w


# -- activation -----------------------------------------------------------------------------------------------------


async def test_nothing_is_sent_while_notifications_are_off():
    w = World()  # jamais réglé : désactivé
    await w.poll_log.add(PollOutcome.success(ago(3 * HOUR), 10, 1))
    assert await w.evaluate.run() is not None
    assert w.titles == []


async def test_turning_notifications_off_forgets_what_was_announced(world):
    await world.poll_log.add(PollOutcome.success(ago(HOUR), 10, 1))
    await world.evaluate.run()
    assert [s.key for s in await world.state.all()] == ["collection_down"]
    await world.configure(enabled=False)
    await world.evaluate.run()
    assert await world.state.all() == []
    await world.configure()  # réactivé : ce qui est encore vrai est ré-annoncé
    await world.evaluate.run()
    assert world.titles == ["Collecte en panne", "Collecte en panne"]


async def test_disabling_one_rule_drops_its_state_and_stops_evaluating_it(world):
    await world.add_equipment((GEN, "Générateur", "generator"))
    await world.healthy_collection()
    await world.put(GEN, PRESSURE, (60, 0.5))
    await world.evaluate.run()
    assert world.titles == ["Pression du circuit basse"]
    await world.configure(rules=[Rule.COLLECTION])
    await world.evaluate.run()
    assert await world.state.all() == []
    assert world.titles == ["Pression du circuit basse"]


# -- collecte -------------------------------------------------------------------------------------------------------


async def test_collection_down_is_announced_once_then_cleared_once(world):
    await world.poll_log.add(PollOutcome.success(ago(45 * 60), 10, 1))
    await world.evaluate.run()
    await world.evaluate.run()
    assert world.titles == ["Collecte en panne"]
    assert world.notifier.sent[0][1].message.startswith("Aucun relevé depuis 45 min")
    await world.poll_log.add(PollOutcome.success(ago(60), 10, 1))
    await world.evaluate.run()
    await world.evaluate.run()
    assert world.titles == ["Collecte en panne", "Collecte rétablie"]
    assert await world.state.all() == []


async def test_a_short_pause_in_collection_says_nothing(world):
    await world.poll_log.add(PollOutcome.success(ago(20 * 60), 10, 1))
    await world.evaluate.run()
    assert world.titles == []


async def test_credentials_rejected_is_announced_even_though_the_scheduler_stopped(world):
    await world.poll_log.add(PollOutcome.success(ago(2 * HOUR), 10, 1))
    await world.poll_log.add(PollOutcome.failure(ago(60), 10, ErrorKind.CREDENTIALS, "refusés"))
    await world.evaluate.run()
    assert world.titles == ["Identifiants Atlantic refusés"]  # pas de seconde alerte « en panne »
    assert world.notifier.sent[0][1].priority == 5


async def test_send_failure_is_retried_and_nothing_is_remembered(world):
    await world.poll_log.add(PollOutcome.success(ago(HOUR), 10, 1))
    world.notifier.fail = True
    result = await world.evaluate.run()
    assert (result.sent, result.failed) == (0, 1) and await world.state.all() == []
    world.notifier.fail = False
    await world.evaluate.run()
    assert world.titles == ["Collecte en panne"]
    assert [s.key for s in await world.state.all()] == ["collection_down"]


async def test_a_collection_that_never_ran_is_not_an_alert(world):
    await world.evaluate.run()
    assert world.titles == []


async def test_recovery_message_is_kept_pending_while_the_server_is_down(world):
    await world.poll_log.add(PollOutcome.success(ago(HOUR), 10, 1))
    await world.evaluate.run()
    await world.poll_log.add(PollOutcome.success(ago(60), 10, 1))
    world.notifier.fail = True
    await world.evaluate.run()
    assert [s.key for s in await world.state.all()] == ["collection_down"]
    world.notifier.fail = False
    await world.evaluate.run()
    assert world.titles == ["Collecte en panne", "Collecte rétablie"]


# -- eau chaude et pression -----------------------------------------------------------------------------------------


async def test_cold_dhw_is_announced_after_an_hour_and_cleared_when_hot(world):
    await world.add_equipment((DHW, "Ballon", "dhw"))
    await world.healthy_collection()
    await world.put(DHW, TEMP, (3 * HOUR, 52.0), (2 * HOUR, 39.0), (600, 38.0))
    await world.evaluate.run()
    assert world.titles == ["Eau chaude trop froide"]
    await world.put(DHW, TEMP, (30, 55.0))
    await world.evaluate.run()
    assert world.titles == ["Eau chaude trop froide", "Eau chaude remontée"]


async def test_dhw_and_pressure_are_not_judged_while_collection_is_down(world):
    await world.add_equipment((DHW, "Ballon", "dhw"), (GEN, "Générateur", "generator"))
    await world.poll_log.add(PollOutcome.success(ago(2 * HOUR), 10, 1))
    await world.put(DHW, TEMP, (3 * HOUR, 30.0))
    await world.put(GEN, PRESSURE, (3 * HOUR, 0.4))
    await world.evaluate.run()
    assert world.titles == ["Collecte en panne"]  # des valeurs d'avant la panne ne prouvent rien


async def test_dhw_turned_off_by_the_user_is_not_an_alert(world):
    await world.add_equipment((DHW, "Ballon", "dhw"))
    await world.healthy_collection()
    await world.put(DHW, TEMP, (3 * HOUR, 30.0))
    await world.put(DHW, ON, (3 * HOUR, 0.0))
    await world.evaluate.run()
    assert world.titles == []


async def test_cold_dhw_after_a_collection_gap_waits_for_a_full_hour_after_it(world):
    await world.add_equipment((DHW, "Ballon", "dhw"))
    await world.healthy_collection()
    await world.put(DHW, TEMP, (3 * HOUR, 39.0), (600, 38.0))
    await world.gaps.add(Gap(ago(2 * HOUR), ago(30 * 60), GapCause.PROVIDER_ERROR))
    await world.evaluate.run()
    assert world.titles == []


async def test_no_dhw_heating_for_two_days_is_announced(world):
    await world.add_equipment((DHW, "Ballon", "dhw"))
    await world.healthy_collection()
    await world.put(DHW, STATUS, (60 * HOUR, 0.0))
    await world.evaluate.run()
    assert world.titles == ["Pas de chauffe de l'eau chaude"]
    await world.put(DHW, STATUS, (120, 1.0), (60, 0.0))
    await world.evaluate.run()
    assert world.titles[-1] == "Chauffe de l'eau chaude"


async def test_dhw_idle_is_silent_on_a_young_installation_or_after_a_gap(world):
    fresh = Equipment(DHW, "Ballon", "dhw", available=True, first_seen=ago(10 * HOUR), last_seen=NOW)
    await world.equipment.upsert([fresh])
    await world.healthy_collection()
    await world.put(DHW, STATUS, (9 * HOUR, 0.0))
    await world.evaluate.run()
    assert world.titles == []
    await world.add_equipment((DHW, "Ballon", "dhw"))
    await world.gaps.add(Gap(ago(20 * HOUR), ago(19 * HOUR), GapCause.PROVIDER_ERROR))
    await world.evaluate.run()
    assert world.titles == []


async def test_low_pressure_cycle(world):
    await world.add_equipment((GEN, "Générateur", "generator"))
    await world.healthy_collection()
    await world.put(GEN, PRESSURE, (HOUR, 0.6))
    await world.evaluate.run()
    await world.put(GEN, PRESSURE, (120, 0.9))  # entre 0,8 et 1 bar : toujours basse, rien de neuf
    await world.evaluate.run()
    assert world.titles == ["Pression du circuit basse"]
    await world.put(GEN, PRESSURE, (60, 1.2))
    await world.evaluate.run()
    assert world.titles == ["Pression du circuit basse", "Pression du circuit rétablie"]


# -- CO2 ------------------------------------------------------------------------------------------------------------


async def test_co2_is_tracked_per_room(world):
    await world.add_equipment((WEATHER, "Séjour", "weather_indoor"), (BEDROOM, "Chambre", "weather_indoor"))
    await world.put(WEATHER, CO2, (HOUR, 1700.0))
    await world.put(BEDROOM, CO2, (HOUR, 700.0))
    await world.evaluate.run()
    await world.evaluate.run()
    assert world.titles == ["Air confiné : Séjour"]
    await world.put(WEATHER, CO2, (60, 650.0))
    await world.evaluate.run()
    assert world.titles == ["Air confiné : Séjour", "Air renouvelé : Séjour"]


async def test_co2_of_an_offline_sensor_is_ignored(world):
    await world.equipment.upsert([Equipment(WEATHER, "Séjour", "weather_indoor", available=False, last_seen=NOW)])
    await world.put(WEATHER, CO2, (HOUR, 1900.0))
    await world.evaluate.run()
    assert world.titles == []


# -- appareils ------------------------------------------------------------------------------------------------------


async def test_appliance_done_is_announced_once_and_not_for_what_ended_before_activation(world):
    await world.add_equipment((WASHER, "Lave-linge", "washer"))
    await world.put(WASHER, RUN, (5 * HOUR, 2.0), (4 * HOUR, 4.0))  # fini avant l'activation
    await world.evaluate.run()
    assert world.titles == []
    await world.put(WASHER, RUN, (1800, 2.0), (600, 4.0))
    await world.evaluate.run()
    await world.evaluate.run()
    assert world.titles == ["Lave-linge : cycle terminé"]
    assert world.notifier.sent[0][1].message == "Le linge peut être sorti."
    await world.put(WASHER, RUN, (60, 1.0))  # vidé : rien à annoncer
    await world.evaluate.run()
    assert len(world.titles) == 1


async def test_appliance_send_failure_keeps_the_cursor_for_a_retry(world):
    await world.add_equipment((DISH, "Lave-vaisselle", "dishwasher"))
    await world.evaluate.run()  # le curseur se pose
    await world.put(DISH, RUN, (300, 4.0))
    world.notifier.fail = True
    await world.evaluate.run()
    world.notifier.fail = False
    await world.evaluate.run()
    assert world.titles == ["Lave-vaisselle : cycle terminé"]
    await world.evaluate.run()
    assert len(world.titles) == 1


async def test_a_cycle_end_older_than_three_hours_is_not_announced(world):
    await world.add_equipment((WASHER, "Lave-linge", "washer"))
    await world.evaluate.run()
    await world.put(WASHER, RUN, (4 * HOUR, 4.0))
    await world.evaluate.run()
    assert world.titles == []
    await world.put(WASHER, RUN, (60, 2.0), (30, 4.0))
    await world.evaluate.run()
    assert world.titles == ["Lave-linge : cycle terminé"]


async def test_other_equipment_never_triggers_appliance_notifications(world):
    await world.add_equipment((EquipmentId("fridge"), "Réfrigérateur", "fridge"))
    await world.evaluate.run()
    await world.put(EquipmentId("fridge"), RUN, (60, 4.0))
    await world.evaluate.run()
    assert world.titles == []
