"""Modèles de réponse JSON (instants en secondes epoch UTC, jours « YYYY-MM-DD »)."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class GapOut(BaseModel):
    start: int
    end: int
    duration_seconds: int
    cause: str
    recovered: bool
    ongoing: bool


class PollerOut(BaseModel):
    running: bool
    stale: bool
    stopped_reason: str | None
    last_success: int | None
    consecutive_failures: int
    next_poll_in_seconds: float | None


class RefreshOut(BaseModel):
    status: str


class LastErrorOut(BaseModel):
    at: int
    message: str | None


class ErrorsOut(BaseModel):
    counts: dict[str, int]
    last: dict[str, LastErrorOut]


class EquipmentAvailabilityOut(BaseModel):
    id: str
    available: bool | None


class HealthOut(BaseModel):
    status: Literal["ok"]
    poller: PollerOut
    errors: ErrorsOut
    equipment: list[EquipmentAvailabilityOut]
    db_size_bytes: int
    recent_gaps: list[GapOut]


class MetricMetaOut(BaseModel):
    key: str
    label: str
    unit: str | None
    cumulative: bool
    enum: dict[str, str]


class EquipmentOut(BaseModel):
    id: str
    label: str
    kind: str
    available: bool | None
    first_seen: int | None
    last_seen: int | None
    metrics: list[MetricMetaOut]


class LatestOut(BaseModel):
    equipment: str
    metric: str
    label: str
    unit: str | None
    value: Any
    value_type: str
    display: str | None
    at: int
    age_seconds: int
    polled_at: int


class PointOut(BaseModel):
    start: int
    end: int
    avg: float | None
    min: float | None
    max: float | None
    last: float | None
    samples: int
    covered_seconds: int
    delta: float | None
    delta_spans_gap: bool


class SeriesOut(BaseModel):
    equipment: str
    metric: str
    label: str
    unit: str | None
    cumulative: bool
    bucket: str
    from_: int = Field(alias="from")
    to: int
    points: list[PointOut]
    gaps: list[GapOut]

    model_config = ConfigDict(populate_by_name=True)


class EnergyOut(BaseModel):
    day: str
    category: int
    tariff: str
    kwh: float
    cost: float | None


class TariffDayOut(BaseModel):
    day: str
    off_peak_kwh: float
    peak_kwh: float
    unassigned_kwh: float
    covered_seconds: int


class TariffHourOut(BaseModel):
    hour: int
    off_peak_kwh: float
    peak_kwh: float


class TariffSplitOut(BaseModel):
    off_peak_hours: list[str]
    days: list[TariffDayOut]
    hourly: list[TariffHourOut]


class PowerIntervalOut(BaseModel):
    start: int
    end: int
    watts: float | None


class PowerSeriesOut(BaseModel):
    key: str
    label: str
    intervals: list[PowerIntervalOut]


class PowerOut(BaseModel):
    day: str
    from_: int = Field(alias="from")
    to: int
    series: list[PowerSeriesOut]

    model_config = ConfigDict(populate_by_name=True)


class CycleOut(BaseModel):
    start: int
    end: int | None
    duration_seconds: int | None
    ongoing: bool
    start_temperature: float | None
    end_temperature: float | None
    energy_wh: float | None


class TransitionOut(BaseModel):
    minute: int
    setpoint: float


class ScheduleDayOut(BaseModel):
    weekday: int  # 0 = lundi
    transitions: list[TransitionOut]


class NextTransitionOut(BaseModel):
    at: int
    setpoint: float


class OverrideOut(BaseModel):
    active: bool
    remaining_minutes: int | None


class ScheduleOut(BaseModel):
    equipment: str
    mode: int | None
    mode_display: str | None
    days: list[ScheduleDayOut]
    current_setpoint: float | None
    applied_setpoint: float | None
    next: NextTransitionOut | None
    override: OverrideOut | None
    updated_at: int


class PricesOut(BaseModel):
    """Prix du kWh (€) en heures creuses et pleines ; ``null`` = non renseigné."""

    off_peak: float | None
    peak: float | None


class PricesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    off_peak: float | None = None
    peak: float | None = None


class PlugEnergyDayOut(BaseModel):
    plug_id: str
    day: str
    kwh: float
    # nuls sans plages d'heures creuses (OFF_PEAK_HOURS=off)
    off_peak_kwh: float | None
    peak_kwh: float | None
    unassigned_kwh: float


class PlugEnergyHoursOut(BaseModel):
    plug_id: str
    # 24 heures locales (Paris)
    hours_kwh: list[float]
    unassigned_kwh: float


class AssignmentOut(BaseModel):
    plug_id: str
    appliance_id: str


class AssignmentIn(BaseModel):
    """Corps de ``PUT /api/assignments/{plug_id}`` : l'appareil visé, ``null`` pour dissocier la prise."""

    model_config = ConfigDict(extra="forbid")

    appliance_id: str | None = None


class RainStepOut(BaseModel):
    start: int
    duration: int  # secondes : 300 au début de la fenêtre, 600 ensuite
    level: int  # 1 = temps sec, 2 = faible, 3 = modérée, 4 = forte


class RainOut(BaseModel):
    state: Literal["dry", "raining", "coming"]
    starts_at: int | None
    ends_at: int | None
    peak: int
    covered_until: int
    updated_at: int
    steps: list[RainStepOut]


class DayForecastOut(BaseModel):
    day: str  # AAAA-MM-JJ
    t_min: float | None
    t_max: float | None
    rain_mm: float | None
    sky: str
    description: str | None
    sunrise: int | None
    sunset: int | None
    uv: float | None


class HourForecastOut(BaseModel):
    """Prévision à partir de ``at`` (pas d'1 h, puis 3 h et 6 h : ``rain_mm`` couvre ``span_hours``)."""

    at: int
    temperature: float
    feels_like: float | None
    humidity: float | None
    wind_kmh: float | None
    wind_direction: int | None
    rain_mm: float | None
    span_hours: int
    sky: str
    description: str | None


class OutdoorOut(BaseModel):
    """Température **prévue** (Météo-France) pour l'heure en cours au lieu demandé : une prévision, pas une mesure."""

    temperature: float
    at: int  # début de l'heure prévue, secondes epoch UTC


class ForecastOut(BaseModel):
    place_known: bool  # faux : aucun lieu de maison choisi (Réglages) ; rien à prévoir
    rain: RainOut | None
    outdoor: OutdoorOut | None = None
    days: list[DayForecastOut]
    days_updated_at: int | None
    hours: list[HourForecastOut] = []
    at_home: bool = False  # la station de la maison vaut mesure pour le lieu demandé


class HomePlaceOut(BaseModel):
    label: str | None  # nom du lieu choisi, nul tant qu'il n'y en a pas ; jamais les coordonnées


class HomePlaceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    latitude: float
    longitude: float
    label: str


class AddressSearchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query: str


class FoundPlaceOut(BaseModel):
    name: str
    postal_codes: list[str]
    latitude: float
    longitude: float
    address: str | None = None  # libellé trouvé (recherche par adresse)
