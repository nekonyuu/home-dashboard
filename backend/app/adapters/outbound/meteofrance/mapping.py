"""Traduction des réponses Météo-France en valeurs du domaine (pur : aucune I/O).

Formats observés sur des réponses réelles (``docs/meteofrance-discovery.md``) :
- ``rain`` : ``{position: {rain_product_available}, updated_on, forecast: [{dt, rain: 1..4, desc}]}``.
  Observé : une entrée toutes les 5 min pendant ~30 min, puis toutes les 10 min jusqu'à l'heure. ``dt`` est pris
  comme le début de la tranche (comme le wrapper communautaire) : à confirmer sur une vraie pluie, la réponse
  observée n'avait que du temps sec.
- ``forecast`` : ``daily_forecast: [{dt, T: {min, max}, precipitation: {"24h"}, weather12H: {desc}}]``,
  ``dt`` = minuit UTC du jour, avec ``sun: {rise, set}`` et ``uv``.
- ``forecast`` (horaire) : ``[{dt, T: {value, windchill}, humidity, wind, rain, weather: {desc}}]``, ``dt`` = début du
  pas (1 h, puis 3 h et 6 h). ``wind`` = ``{speed, direction}`` : m/s, et -1 quand le vent est variable.
  ``rain`` = ``{"1h"}``, ``{"3h"}`` ou ``{"6h"}`` selon le pas.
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
    HourForecast,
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
        description = _text(weather.get("desc"))
        sun = item.get("sun") if isinstance(item.get("sun"), dict) else {}
        rise, sunset = _int(sun.get("rise")), _int(sun.get("set"))
        days.append(
            DayForecast(
                day=day,
                t_min=_number(temperature.get("min")),
                t_max=_number(temperature.get("max")),
                rain_mm=_number(precipitation.get("24h")),
                sky=classify_sky(description),
                description=description,
                sunrise=Instant(rise) if rise else None,
                sunset=Instant(sunset) if sunset else None,
                uv=_number(item.get("uv")),
            )
        )
    days.sort(key=lambda d: d.day)
    return DaysOutlook(Instant(updated), tuple(days[:count]), _hours(payload.get("forecast")))


HOURS_KEPT = 48


def _hours(raw: Any) -> tuple[HourForecast, ...]:
    """Pas horaires lisibles ; une entrée sans horaire ou sans température est ignorée (jamais de défaut)."""
    if not isinstance(raw, list):
        return ()
    hours: list[HourForecast] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        dt = _int(item.get("dt"))
        temperature = _dict(item.get("T"))
        value = _number(temperature.get("value"))
        if dt is None or value is None:
            continue
        wind, rain = _dict(item.get("wind")), _dict(item.get("rain"))
        speed, direction = _number(wind.get("speed")), _int(wind.get("direction"))
        span = next((n for n in (1, 3, 6) if f"{n}h" in rain), 1)
        description = _text(_dict(item.get("weather")).get("desc"))
        hours.append(
            HourForecast(
                at=Instant(dt),
                temperature=value,
                feels_like=_number(temperature.get("windchill")),
                humidity=_number(item.get("humidity")),
                wind_kmh=None if speed is None else round(speed * 3.6, 1),
                wind_direction=direction if direction is not None and 0 <= direction <= 360 else None,
                rain_mm=_number(rain.get(f"{span}h")),
                span_hours=span,
                sky=classify_sky(description),
                description=description,
            )
        )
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


def _dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _text(value: Any) -> str | None:
    return value if isinstance(value, str) and value else None


def _int(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _number(value: Any) -> float | None:
    return float(value) if isinstance(value, int | float) and not isinstance(value, bool) else None
