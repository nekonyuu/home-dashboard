"""Traduction des réponses Météo-France en valeurs du domaine (pur : aucune I/O).

Formats observés sur des réponses réelles (``docs/meteofrance-discovery.md``) :
- ``rain`` : ``{position: {rain_product_available}, updated_on, forecast: [{dt, rain: 1..4, desc}]}``.
  Observé : une entrée toutes les 5 min pendant ~30 min, puis toutes les 10 min jusqu'à l'heure. ``dt`` est pris
  comme le début de la tranche (comme le wrapper communautaire) : à confirmer sur une vraie pluie, la réponse
  observée n'avait que du temps sec.
- ``forecast`` : ``daily_forecast: [{dt, T: {min, max}, precipitation: {"24h"}, weather12H: {desc}}]``,
  ``dt`` = minuit UTC du jour. ``forecast`` (horaire) : ``[{dt, T: {value}}]``, une entrée par heure (``dt`` = début de
  l'heure), seule la température prévue est lue.
Une valeur absente ou hors échelle reste un trou (``None`` ou tranche ignorée), jamais une valeur par défaut.
"""

from __future__ import annotations

import unicodedata
from datetime import UTC, date, datetime
from typing import Any

from app.domain.errors import ProviderUnavailable
from app.domain.forecast import (
    RAIN_STEP_SECONDS,
    DayForecast,
    DaysOutlook,
    HourTemperature,
    RainLevel,
    RainOutlook,
    RainStep,
    Sky,
)
from app.domain.values import Instant


def parse_rain(payload: dict[str, Any]) -> RainOutlook | None:
    """``None`` si le fournisseur ne calcule pas la pluie dans l'heure pour ce lieu."""
    position = payload.get("position")
    if isinstance(position, dict) and position.get("rain_product_available") == 0:
        return None
    updated = _int(payload.get("updated_on"))
    raw = payload.get("forecast")
    if updated is None or not isinstance(raw, list):
        raise ProviderUnavailable("rain : réponse inattendue")
    raw_steps: list[tuple[int, int | None]] = []
    for item in raw:
        dt = _int(item.get("dt")) if isinstance(item, dict) else None
        if dt is None:
            continue  # sans horaire, la tranche ne peut même pas être placée : un trou
        level = _int(item.get("rain"))
        raw_steps.append((dt, level if level is not None and RainLevel.DRY <= level <= RainLevel.HEAVY else None))
    raw_steps.sort()
    steps: list[RainStep] = []
    duration = RAIN_STEP_SECONDS
    for i, (dt, level) in enumerate(raw_steps):
        # Une tranche dure jusqu'à la suivante (5 min puis 10 min) ; la dernière garde la durée de la précédente.
        if i + 1 < len(raw_steps):
            duration = raw_steps[i + 1][0] - dt
        if level is None or duration <= 0:
            continue  # intensité illisible ou hors échelle : un trou, pas « temps sec »
        steps.append(RainStep(Instant(dt), RainLevel(level), duration))
    return RainOutlook(Instant(updated), tuple(steps))


def parse_days(payload: dict[str, Any], count: int, today: date) -> DaysOutlook:
    updated = _int(payload.get("updated_on"))
    raw = payload.get("daily_forecast")
    if updated is None or not isinstance(raw, list):
        raise ProviderUnavailable("forecast : réponse inattendue")
    days: list[DayForecast] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        dt = _int(item.get("dt"))
        if dt is None:
            continue
        day = datetime.fromtimestamp(dt, UTC).date()
        if day < today:
            continue
        temperature = item.get("T") if isinstance(item.get("T"), dict) else {}
        precipitation = item.get("precipitation") if isinstance(item.get("precipitation"), dict) else {}
        weather = item.get("weather12H") if isinstance(item.get("weather12H"), dict) else {}
        description = weather.get("desc") if isinstance(weather.get("desc"), str) and weather.get("desc") else None
        days.append(
            DayForecast(
                day=day,
                t_min=_number(temperature.get("min")),
                t_max=_number(temperature.get("max")),
                rain_mm=_number(precipitation.get("24h")),
                sky=classify_sky(description),
                description=description,
            )
        )
    days.sort(key=lambda d: d.day)
    return DaysOutlook(Instant(updated), tuple(days[:count]), _hours(payload.get("forecast")))


HOURS_KEPT = 48


def _hours(raw: Any) -> tuple[HourTemperature, ...]:
    """Températures horaires lisibles ; une entrée sans horaire ou sans valeur est ignorée (jamais de défaut)."""
    if not isinstance(raw, list):
        return ()
    hours: list[HourTemperature] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        dt = _int(item.get("dt"))
        temperature = item.get("T")
        value = _number(temperature.get("value")) if isinstance(temperature, dict) else None
        if dt is not None and value is not None:
            hours.append(HourTemperature(Instant(dt), value))
    hours.sort(key=lambda h: h.at.epoch)
    return tuple(hours[:HOURS_KEPT])


# Libellés français du fournisseur observés : Ciel clair, Ensoleillé, Ciel voilé, Eclaircies, Très nuageux, Couvert,
# Averses faibles, Averses, Pluie faible, Pluie. Les autres (orages, neige, brouillard) sont reconnus par mot-clé.
_SKY_KEYWORDS: tuple[tuple[Sky, tuple[str, ...]], ...] = (
    (Sky.STORM, ("orage",)),
    (Sky.SNOW, ("neige", "grele", "verglas", "flocon")),
    (Sky.RAIN, ("pluie", "averse", "bruine", "giboulee")),
    (Sky.FOG, ("brouillard", "brume")),
    (Sky.PARTLY, ("eclaircie", "voile", "peu nuageux", "variable")),
    (Sky.CLOUDY, ("couvert", "nuageux")),
    (Sky.CLEAR, ("ciel clair", "ensoleille", "soleil", "degage")),
)


def classify_sky(description: str | None) -> Sky:
    if not description:
        return Sky.UNKNOWN
    text = unicodedata.normalize("NFKD", description).encode("ascii", "ignore").decode().lower()
    for sky, words in _SKY_KEYWORDS:
        if any(w in text for w in words):
            return sky
    return Sky.UNKNOWN


def _int(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _number(value: Any) -> float | None:
    return float(value) if isinstance(value, int | float) and not isinstance(value, bool) else None
