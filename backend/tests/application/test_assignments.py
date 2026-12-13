"""Association des prises connectées aux appareils : règles de validation et de remplacement."""

import asyncio

import pytest

from app.adapters.outbound.fake import InMemoryAssignmentRepository, InMemoryEquipmentRepository
from app.application.usecases.assignments import GetAssignments, SetAssignment
from app.domain.errors import InvalidAssignment
from app.domain.model import Equipment
from app.domain.values import EquipmentId

PLUG, OTHER_PLUG = EquipmentId("plug_a"), EquipmentId("plug_b")
WASHER, DISH, FRIDGE = EquipmentId("washer"), EquipmentId("dishwasher"), EquipmentId("fridge")


@pytest.fixture
async def usecases():
    equipment, repo = InMemoryEquipmentRepository(), InMemoryAssignmentRepository()
    await equipment.upsert(
        [
            Equipment(PLUG, "Prise A", "smart_plug"),
            Equipment(OTHER_PLUG, "Prise B", "smart_plug"),
            Equipment(WASHER, "Lave-linge", "washer"),
            Equipment(DISH, "Lave-vaisselle", "dishwasher"),
            Equipment(FRIDGE, "Frigo", "fridge"),
        ]
    )
    return SetAssignment(equipment, repo, asyncio.Lock()), GetAssignments(repo)


async def test_assign_and_replace(usecases):
    setter, getter = usecases
    await setter.run(PLUG, WASHER)
    await setter.run(OTHER_PLUG, DISH)
    assert [(a.plug_id, a.appliance_id) for a in await getter.run()] == [(PLUG, WASHER), (OTHER_PLUG, DISH)]
    result = await setter.run(OTHER_PLUG, WASHER)
    assert [(a.plug_id, a.appliance_id) for a in result] == [(OTHER_PLUG, WASHER)]


@pytest.mark.parametrize(
    ("plug", "appliance"),
    [(EquipmentId("x"), WASHER), (WASHER, DISH), (PLUG, EquipmentId("x")), (PLUG, FRIDGE), (PLUG, OTHER_PLUG)],
)
async def test_refused_without_side_effect(usecases, plug, appliance):
    setter, getter = usecases
    await setter.run(PLUG, WASHER)
    with pytest.raises(InvalidAssignment):
        await setter.run(plug, appliance)
    assert [(a.plug_id, a.appliance_id) for a in await getter.run()] == [(PLUG, WASHER)]


async def test_unassigning_needs_a_known_plug(usecases):
    setter, _ = usecases
    with pytest.raises(InvalidAssignment):
        await setter.run(EquipmentId("x"), None)
    assert await setter.run(PLUG, None) == []
