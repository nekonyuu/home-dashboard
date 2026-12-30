"""Prévisions météo : pluie dans l'heure et jours à venir. Valeurs et résumé purs, sans I/O ni horloge système."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from enum import IntEnum, StrEnum
from math import asin, cos, radians, sin, sqrt

from app.domain.values import Instant

PLACE_PRECISION = (
    2  # décimales conservées : 0,01° ≈ 1 km, assez pour la pluie et évite de multiplier les lieux en cache
)


@dataclass(frozen=True, slots=True)
class Place:
    """Un point du globe, arrondi à ~1 km (le téléphone n'a pas besoin d'être précis, ni le cache d'être gourmand)."""

    latitude: float
    longitude: float

    @classmethod
    def of(cls, latitude: float, longitude: float) -> Place:
        if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
            raise ValueError("coordonnées hors limites")
        return cls(round(latitude, PLACE_PRECISION), round(longitude, PLACE_PRECISION))


AT_HOME_KM = 2.0  # rayon dans lequel la mesure de la station vaut pour le lieu demandé


def distance_km(a: Place, b: Place) -> float:
    """Distance à vol d'oiseau (formule de haversine)."""
    lat_a, lat_b = radians(a.latitude), radians(b.latitude)
    h = sin((lat_b - lat_a) / 2) ** 2
    h += cos(lat_a) * cos(lat_b) * sin(radians(b.longitude - a.longitude) / 2) ** 2
    return 2 * 6371.0 * asin(sqrt(h))


# Durée par défaut d'une tranche ; le fournisseur passe à 10 minutes après la première demi-heure.
RAIN_STEP_SECONDS = 300


class RainLevel(IntEnum):
    """Intensité d'une tranche de 5 minutes (échelle du fournisseur : 1 = temps sec, 4 = forte)."""

    DRY = 1
    LIGHT = 2
    MODERATE = 3
    HEAVY = 4


class RainState(StrEnum):
    DRY = "dry"  # aucune pluie sur toute la fenêtre couverte
    RAINING = "raining"  # il pleut maintenant
    COMING = "coming"  # la pluie commence dans la fenêtre


class Sky(StrEnum):
    CLEAR = "clear"
    PARTLY = "partly"
    CLOUDY = "cloudy"
    RAIN = "rain"
    STORM = "storm"
    SNOW = "snow"
    FOG = "fog"
    UNKNOWN = "unknown"


@dataclass(frozen=True, slots=True)
class RainStep:
    """Tranche ``[start, start + duration)`` : 5 minutes au début de la fenêtre, 10 minutes ensuite."""

    start: Instant
    level: RainLevel
    duration: int = RAIN_STEP_SECONDS

    @property
    def end(self) -> Instant:
        return self.start + self.duration

    @property
    def rainy(self) -> bool:
        return self.level > RainLevel.DRY


@dataclass(frozen=True, slots=True)
class RainOutlook:
    """Pluie dans l'heure telle que publiée. Une tranche absente ou illisible reste un trou, jamais « sec »."""

    updated_at: Instant
    steps: tuple[RainStep, ...]


@dataclass(frozen=True, slots=True)
class RainSummary:
    state: RainState
    starts_at: Instant | None  # début de la pluie à venir (``COMING``)
    ends_at: (
        Instant | None
    )  # fin de la pluie en cours (``RAINING``), ``None`` si elle dépasse la fenêtre ou si un trou la coupe
    peak: RainLevel  # plus forte intensité sur la fenêtre restante
    covered_until: Instant
    steps: tuple[RainStep, ...]  # tranches pas encore terminées, dans l'ordre


def summarize_rain(outlook: RainOutlook, now: Instant) -> RainSummary | None:
    """Résumé à l'instant ``now`` ; ``None`` si plus aucune tranche n'est à venir (prévision périmée)."""
    upcoming = tuple(sorted((s for s in outlook.steps if s.end > now), key=lambda s: s.start))
    if not upcoming:
        return None
    peak = RainLevel(max(s.level for s in upcoming))
    covered_until = upcoming[-1].end
    for i, step in enumerate(upcoming):
        if not step.rainy:
            continue
        if step.start <= now:
            return RainSummary(RainState.RAINING, None, _rain_end(upcoming, i), peak, covered_until, upcoming)
        return RainSummary(RainState.COMING, step.start, None, peak, covered_until, upcoming)
    return RainSummary(RainState.DRY, None, None, peak, covered_until, upcoming)


def _rain_end(steps: tuple[RainStep, ...], index: int) -> Instant | None:
    """Fin de l'épisode qui contient ``steps[index]`` ; ``None`` s'il dépasse la fenêtre ou si un trou le coupe."""
    previous = steps[index]
    for step in steps[index + 1 :]:
        if step.start != previous.end:
            return None  # tranche manquante : on ne sait pas si la pluie s'arrête
        if not step.rainy:
            return step.start
        previous = step
    return None


@dataclass(frozen=True, slots=True)
class DayForecast:
    day: date  # jour calendaire (le fournisseur date chaque jour à minuit UTC)
    t_min: float | None
    t_max: float | None
    rain_mm: float | None  # cumul prévu sur 24 h
    sky: Sky
    description: str | None  # libellé du fournisseur, en français
    sunrise: Instant | None = None
    sunset: Instant | None = None
    uv: float | None = None


HOUR_SECONDS = 3600


@dataclass(frozen=True, slots=True)
class HourForecast:
    """Ce qui est **prévu** à partir de ``at`` : une prévision du modèle, pas une mesure.

    Le fournisseur donne une entrée par heure, puis toutes les 3 et 6 heures ; ``rain_mm`` couvre ``span_hours``.
    Un champ non publié reste ``None``.
    """

    at: Instant
    temperature: float
    feels_like: float | None = None
    humidity: float | None = None
    wind_kmh: float | None = None
    wind_direction: int | None = None  # degrés (0 = nord) ; ``None`` si variable
    rain_mm: float | None = None
    span_hours: int = 1
    sky: Sky = Sky.UNKNOWN
    description: str | None = None


@dataclass(frozen=True, slots=True)
class DaysOutlook:
    updated_at: Instant
    days: tuple[DayForecast, ...]
    hours: tuple[HourForecast, ...] = ()  # prochaines heures, triées


def hour_at(hours: tuple[HourForecast, ...], now: Instant) -> HourForecast | None:
    """L'heure prévue qui contient ``now``, sinon rien (jamais l'heure voisine : un trou reste un trou)."""
    for hour in hours:
        if hour.at <= now < hour.at + HOUR_SECONDS:
            return hour
    return None


@dataclass(frozen=True, slots=True)
class FoundPlace:
    """Un lieu trouvé par code postal, position ou adresse : sa commune, ses codes postaux et un point.

    ``place`` est le centre de la commune, ou le point de l'adresse quand ``address`` est renseignée.
    """

    name: str
    postal_codes: tuple[str, ...]
    place: Place
    address: str | None = None  # libellé de l'adresse trouvée, pour la reconnaître ; jamais enregistré


@dataclass(frozen=True, slots=True)
class HomePlace:
    """Le lieu de la maison choisi par l'utilisateur dans les Réglages, et son nom."""

    place: Place
    label: str
