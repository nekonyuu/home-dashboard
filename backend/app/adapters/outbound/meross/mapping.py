"""Traduction de l'API Meross vers le domaine (couche anti-corruption)."""

from __future__ import annotations

import hashlib
import logging
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

from app.adapters.outbound.meross.protocol import CONSUMPTION_X, ELECTRICITY
from app.domain.model import Equipment
from app.domain.values import EquipmentId, Instant, Measurement, MeasurementValue, MetricKey, Origin

log = logging.getLogger(__name__)

SEMANTICS_PATH = Path(__file__).with_name("semantics.yaml")
ID_PREFIX = "plug_"
ONLINE = 1  # onlineStatus : 1 = en ligne, 2 = hors ligne


@dataclass(frozen=True, slots=True)
class MetricSpec:
    key: MetricKey
    label: str
    unit: str | None = None
    divisor: int = 1


@dataclass(frozen=True, slots=True)
class DeviceSpec:
    type: str
    kind: str
    label: str


@dataclass(frozen=True, slots=True)
class Semantics:
    devices: Mapping[str, DeviceSpec]
    electricity: Mapping[str, MetricSpec]  # champ de la réponse Electricity -> métrique
    daily_energy: MetricSpec

    @classmethod
    def load(cls, path: Path = SEMANTICS_PATH) -> Semantics:
        raw = yaml.safe_load(path.read_text(encoding="utf-8"))

        def spec(v: Mapping[str, Any]) -> MetricSpec:
            return MetricSpec(MetricKey(v["key"]), str(v["label"]), v.get("unit"), int(v.get("divisor", 1)))

        electricity = {name: spec(v) for name, v in raw["electricity"].items()}
        daily = spec(raw["daily_energy"])
        keys = [m.key for m in electricity.values()] + [daily.key]
        if len(set(keys)) != len(keys):
            raise ValueError("clés de métriques Meross en double")
        devices = {d["type"]: DeviceSpec(d["type"], d["kind"], str(d["label"])) for d in raw["devices"]}
        return cls(devices, electricity, daily)

    def metrics(self) -> list[MetricSpec]:
        return [*self.electricity.values(), self.daily_energy]


@dataclass(frozen=True, slots=True)
class ResolvedPlug:
    equipment: Equipment
    uuid: str
    online: bool


def equipment_id_of(uuid: str) -> EquipmentId:
    """Identifiant stable et opaque : dérivé de l'uuid du fournisseur, qui n'apparaît jamais en clair."""
    return EquipmentId(ID_PREFIX + hashlib.sha1(uuid.encode()).hexdigest()[:8])


def resolve_plugs(devices: Iterable[Mapping[str, Any]], semantics: Semantics) -> list[ResolvedPlug]:
    """Appareils du compte dont le type est décrit ; les autres sont ignorés, les noms vides remplacés."""
    out: list[ResolvedPlug] = []
    fallbacks: dict[str, int] = {}
    for device in devices:
        uuid = device.get("uuid")
        spec = semantics.devices.get(str(device.get("deviceType")))
        if not isinstance(uuid, str) or not uuid:
            continue
        if spec is None:
            log.info("Appareil Meross non décrit dans semantics.yaml ignoré (%s)", device.get("deviceType"))
            continue
        name = device.get("devName")
        if isinstance(name, str) and name.strip():
            label = name.strip()
        else:
            fallbacks[spec.label] = fallbacks.get(spec.label, 0) + 1
            label = spec.label if fallbacks[spec.label] == 1 else f"{spec.label} {fallbacks[spec.label]}"
        online = device.get("onlineStatus") == ONLINE
        equipment = Equipment(id=equipment_id_of(uuid), label=label, kind=spec.kind, available=online)
        out.append(ResolvedPlug(equipment, uuid, online))
    return out


def _is_number(v: Any) -> bool:
    return isinstance(v, int | float) and not isinstance(v, bool)


def _instant(reply: Mapping[str, Any] | None, polled_at: Instant) -> tuple[Instant, bool]:
    """Instant de la réponse (horodatage de la prise, jamais postérieur à la lecture)."""
    stamp = ((reply or {}).get("header") or {}).get("timestamp")
    if _is_number(stamp):
        return Instant(min(int(stamp), polled_at.epoch)), True
    return polled_at, False


def electricity_measurements(
    plug: ResolvedPlug, reply: Mapping[str, Any] | None, semantics: Semantics, polled_at: Instant
) -> list[Measurement]:
    """Puissance, tension, courant : mesure instantanée de la prise au moment de la réponse."""
    data = (((reply or {}).get("payload") or {}).get("electricity")) or {}
    instant, timestamped = _instant(reply, polled_at)
    out = []
    for field, spec in semantics.electricity.items():
        raw = data.get(field)
        if not _is_number(raw):
            continue
        out.append(
            Measurement(
                equipment_id=plug.equipment.id,
                metric_key=spec.key,
                instant=instant,
                value=MeasurementValue.of_number(raw / spec.divisor, spec.unit),
                source=f"{ELECTRICITY}.{field}",
                polled_at=polled_at,
                provider_timestamped=timestamped,
            )
        )
    return out


@dataclass(frozen=True, slots=True)
class DayEnergy:
    instant: Instant
    wh: int | float


def day_entries(reply: Mapping[str, Any] | None, polled_at: Instant) -> list[DayEnergy]:
    """Entrées ``consumptionx`` valides, de la plus ancienne à la plus récente ; futur et valeurs absurdes écartés."""
    raw = (((reply or {}).get("payload") or {}).get("consumptionx")) or []
    found = [
        DayEnergy(Instant(int(e["time"])), e["value"])
        for e in raw
        if isinstance(e, dict) and _is_number(e.get("time")) and _is_number(e.get("value")) and e["value"] >= 0
    ]
    return sorted((d for d in found if d.instant <= polled_at), key=lambda d: d.instant.epoch)


def energy_measurement(
    plug: ResolvedPlug, entry: DayEnergy, semantics: Semantics, polled_at: Instant, *, origin: Origin = Origin.LIVE
) -> Measurement:
    spec = semantics.daily_energy
    return Measurement(
        equipment_id=plug.equipment.id,
        metric_key=spec.key,
        instant=entry.instant,
        value=MeasurementValue.of_number(entry.wh, spec.unit),
        source=CONSUMPTION_X,
        polled_at=polled_at,
        provider_timestamped=True,
        origin=origin,
    )
