"""Traduction de l'API Netatmo vers le domaine (couche anti-corruption)."""

from __future__ import annotations

import hashlib
import logging
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

from app.domain.model import Equipment
from app.domain.values import EquipmentId, Instant, Measurement, MeasurementValue, MetricKey, Origin

log = logging.getLogger(__name__)

SEMANTICS_PATH = Path(__file__).with_name("semantics.yaml")
ID_PREFIX = "weather_"


@dataclass(frozen=True, slots=True)
class MetricSpec:
    key: MetricKey
    label: str
    unit: str | None = None


@dataclass(frozen=True, slots=True)
class ModuleSpec:
    type: str
    kind: str
    label: str


@dataclass(frozen=True, slots=True)
class Semantics:
    metrics: Mapping[str, MetricSpec]
    battery: MetricSpec
    modules: Mapping[str, ModuleSpec]

    @classmethod
    def load(cls, path: Path = SEMANTICS_PATH) -> Semantics:
        raw = yaml.safe_load(path.read_text(encoding="utf-8"))
        metrics = {
            name: MetricSpec(MetricKey(v["key"]), str(v["label"]), v.get("unit")) for name, v in raw["metrics"].items()
        }
        keys = [m.key for m in metrics.values()] + [MetricKey(raw["battery"]["key"])]
        if len(set(keys)) != len(keys):
            raise ValueError("clés de métriques Netatmo en double")
        b = raw["battery"]
        modules = {m["type"]: ModuleSpec(m["type"], m["kind"], str(m["label"])) for m in raw["modules"]}
        return cls(metrics, MetricSpec(MetricKey(b["key"]), str(b["label"]), b.get("unit")), modules)


@dataclass(frozen=True, slots=True)
class ResolvedModule:
    """Un module (ou la base) reconnu dans ``getstationsdata``.

    ``data_types`` : ses mesures, dans l'ordre où ``getmeasure`` les renvoie ; ``state`` : dernière lecture.
    """

    equipment: Equipment
    spec: ModuleSpec
    device_id: str
    module_id: str | None
    data_types: tuple[str, ...]
    metrics: tuple[tuple[str, MetricSpec], ...]
    state: Mapping[str, Any]
    reachable: bool
    battery_percent: int | float | None
    battery: MetricSpec


def equipment_id_of(module_id: str) -> EquipmentId:
    """Identifiant stable et opaque : dérivé de l'adresse du module, qui n'apparaît jamais en clair."""
    return EquipmentId(ID_PREFIX + hashlib.sha1(module_id.encode()).hexdigest()[:8])


def resolve_modules(stations: Iterable[Mapping[str, Any]], semantics: Semantics) -> list[ResolvedModule]:
    """Base et modules de chaque station, dans l'ordre de l'API ; types inconnus ignorés, noms vides remplacés."""
    found: list[tuple[Mapping[str, Any], str, str | None]] = []
    for station in stations:
        device_id = station.get("_id")
        if not isinstance(device_id, str):
            continue
        found.append((station, device_id, None))
        for module in station.get("modules") or []:
            if isinstance(module, dict) and isinstance(module.get("_id"), str):
                found.append((module, device_id, module["_id"]))

    out: list[ResolvedModule] = []
    fallbacks: dict[str, int] = {}
    for node, device_id, module_id in found:
        spec = semantics.modules.get(str(node.get("type")))
        if spec is None:
            log.info("Module Netatmo non décrit dans semantics.yaml ignoré (%s)", node.get("type"))
            continue
        own_id = module_id or device_id
        data_types = tuple(t for t in node.get("data_type") or [] if t in semantics.metrics)
        name = node.get("module_name")
        if isinstance(name, str) and name.strip():
            label = name.strip()
        else:
            fallbacks[spec.label] = fallbacks.get(spec.label, 0) + 1
            label = spec.label if fallbacks[spec.label] == 1 else f"{spec.label} {fallbacks[spec.label]}"
        dashboard = node.get("dashboard_data")
        equipment = Equipment(
            id=equipment_id_of(own_id),
            label=label,
            kind=spec.kind,
            available=bool(node.get("reachable")),
        )
        out.append(
            ResolvedModule(
                equipment=equipment,
                spec=spec,
                device_id=device_id,
                module_id=module_id,
                data_types=data_types,
                metrics=tuple((t, semantics.metrics[t]) for t in data_types),
                state=dashboard if isinstance(dashboard, dict) else {},
                reachable=bool(node.get("reachable")),
                battery_percent=node.get("battery_percent"),
                battery=semantics.battery,
            )
        )
    return out


def _is_number(v: Any) -> bool:
    return isinstance(v, int | float) and not isinstance(v, bool)


def measurements_of(module: ResolvedModule, polled_at: Instant) -> list[Measurement]:
    """Dernières valeurs d'un module joignable. L'instant est ``time_utc`` (jamais postérieur à la lecture)."""
    if not module.reachable:
        return []
    stamp = module.state.get("time_utc")
    timestamped = _is_number(stamp)
    instant = Instant(min(int(stamp), polled_at.epoch)) if timestamped else polled_at
    out = []
    readings = [
        (spec, module.state.get(data_type), f"dashboard_data.{data_type}") for data_type, spec in module.metrics
    ]
    readings.append((module.battery, module.battery_percent, "battery_percent"))
    for spec, raw, source in readings:
        if not _is_number(raw):
            continue
        out.append(
            Measurement(
                equipment_id=module.equipment.id,
                metric_key=spec.key,
                instant=instant,
                value=MeasurementValue.of_number(raw, spec.unit),
                source=source,
                polled_at=polled_at,
                provider_timestamped=timestamped,
            )
        )
    return out


def history_points(
    module: ResolvedModule, blocks: Iterable[Mapping[str, Any]], polled_at: Instant
) -> list[Measurement]:
    """Blocs ``getmeasure`` -> mesures : valeur ``i`` de ``value`` à ``beg_time + i * step_time``.

    Les valeurs suivent l'ordre des types demandés (``module.data_types``) ; ``null`` = pas de mesure (jamais inventée).
    """
    out = []
    for block in blocks:
        begin, step = block.get("beg_time"), block.get("step_time") or 0
        values = block.get("value")
        if not _is_number(begin) or not isinstance(values, list):
            continue
        for index, row in enumerate(values):
            instant = Instant(int(begin) + index * int(step))
            if instant > polled_at or not isinstance(row, list):
                continue
            for (data_type, spec), raw in zip(module.metrics, row, strict=False):
                if _is_number(raw):
                    out.append(
                        Measurement(
                            equipment_id=module.equipment.id,
                            metric_key=spec.key,
                            instant=instant,
                            value=MeasurementValue.of_number(raw, spec.unit),
                            source=f"getmeasure.{data_type}",
                            polled_at=polled_at,
                            origin=Origin.BACKFILL,
                        )
                    )
    return out
