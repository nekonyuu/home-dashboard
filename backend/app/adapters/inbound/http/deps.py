"""Dépendances des routes : tout est injecté via ``app.state.api`` (pas d'import du composition root)."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from fastapi import Request

from app.application.ports import Clock
from app.application.usecases.assignments import GetAssignments, SetAssignment
from app.application.usecases.forecast import GetForecast
from app.application.usecases.home_place import FindPlaces, GetHomePlace, SetHomePlace
from app.application.usecases.plug_energy import GetPlugEnergy
from app.application.usecases.prices import GetTariffPrices, SetTariffPrices
from app.application.usecases.queries import (
    GetCycles,
    GetEnergy,
    GetEquipment,
    GetGaps,
    GetHealth,
    GetLatest,
    GetMetrics,
    GetPower,
    GetSchedule,
    GetSeries,
    GetTariffSplit,
)


@dataclass
class HttpApi:
    get_health: GetHealth
    get_equipment: GetEquipment
    get_latest: GetLatest
    get_series: GetSeries
    get_gaps: GetGaps
    get_energy: GetEnergy
    get_cycles: GetCycles
    get_tariff_split: GetTariffSplit
    get_power: GetPower
    get_metrics: GetMetrics
    get_schedule: GetSchedule
    get_assignments: GetAssignments
    set_assignment: SetAssignment
    get_prices: GetTariffPrices
    set_prices: SetTariffPrices
    get_plug_energy: GetPlugEnergy
    # renvoie un objet avec running, stopped_reason, consecutive_failures, next_delay_seconds
    scheduler_state: Callable[[], Any]
    clock: Clock
    # relève à la demande (min_age en secondes) -> refreshed | recent | unavailable | failed
    refresh: Callable[[float], Awaitable[str]] | None = None
    # prévisions Météo-France et lieu de la maison (``None`` seulement dans des assemblages de test partiels)
    get_forecast: GetForecast | None = None
    get_home_place: GetHomePlace | None = None
    set_home_place: SetHomePlace | None = None
    find_places: FindPlaces | None = None


def api(request: Request) -> HttpApi:
    return request.app.state.api
