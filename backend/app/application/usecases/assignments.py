"""Cas d'usage : association des prises connectées aux appareils de la maison (réglage de l'utilisateur)."""

from __future__ import annotations

import asyncio

from app.application.ports import AssignmentRepository, EquipmentRepository
from app.domain.errors import InvalidAssignment
from app.domain.model import PLUG_APPLIANCE_KINDS, PLUG_KIND, PlugAssignment
from app.domain.values import EquipmentId


class GetAssignments:
    def __init__(self, assignments: AssignmentRepository) -> None:
        self._assignments = assignments

    async def run(self) -> list[PlugAssignment]:
        return sorted(await self._assignments.all(), key=lambda a: a.plug_id)


class SetAssignment:
    """Associe une prise à un lave-linge ou un lave-vaisselle, ou la dissocie (``appliance_id=None``).

    Associer à un appareil déjà équipé d'une autre prise remplace celle-ci ; dissocier une prise sans association est
    sans effet. Seuls les équipements connus et du bon type sont acceptés.
    """

    def __init__(
        self, equipment: EquipmentRepository, assignments: AssignmentRepository, writer_lock: asyncio.Lock
    ) -> None:
        self._equipment = equipment
        self._assignments = assignments
        self._lock = writer_lock

    async def run(self, plug_id: EquipmentId, appliance_id: EquipmentId | None) -> list[PlugAssignment]:
        known = {e.id: e for e in await self._equipment.all()}
        plug = known.get(plug_id)
        if plug is None or plug.kind != PLUG_KIND:
            raise InvalidAssignment("prise inconnue")
        if appliance_id is not None:
            appliance = known.get(appliance_id)
            if appliance is None or appliance.kind not in PLUG_APPLIANCE_KINDS:
                raise InvalidAssignment("appareil inconnu : seuls les lave-linge et lave-vaisselle reçoivent une prise")
        async with self._lock:
            await self._assignments.assign(plug_id, appliance_id)
        return await GetAssignments(self._assignments).run()
