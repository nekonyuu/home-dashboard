"""Cas d'usage : prévisions météo de la maison, ou d'un autre lieu (pluie dans l'heure, jours à venir).

Rien n'est stocké : une copie en mémoire évite de rappeler le fournisseur à chaque ouverture de page (la pluie change
toutes les 5 minutes, les jours bien moins). Une panne n'efface rien de ce qui reste valable, mais une pluie dont toutes
les tranches sont passées n'est plus affichée, et des jours trop anciens non plus : jamais de valeur inventée.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime

from app.application.ports import Clock, ForecastSource
from app.domain.errors import CredentialsRejected, ProviderError, ProviderThrottled
from app.domain.forecast import (
    AT_HOME_KM,
    DayForecast,
    DaysOutlook,
    HourForecast,
    Place,
    RainOutlook,
    RainSummary,
    distance_km,
    hour_at,
    summarize_rain,
)
from app.domain.services import PARIS
from app.domain.values import Instant

log = logging.getLogger(__name__)

RAIN_TTL = 240  # s : la pluie est recalculée toutes les 5 minutes
DAYS_TTL = 1800  # s
FAILURE_PAUSE = 60  # s minimum entre deux essais après une erreur
DAYS_MAX_AGE = 12 * 3600  # s : au-delà, les jours ne sont plus présentés comme actuels
DAYS_COUNT = 8  # aujourd'hui et les 7 jours suivants
HomeProvider = Callable[[], Awaitable[Place | None]]  # lieu de la maison à l'instant de la demande (réglage modifiable)
MAX_PLACES = 8  # lieux gardés en mémoire (la maison + quelques positions de téléphone) ; le plus ancien est oublié


@dataclass(frozen=True, slots=True)
class ForecastView:
    rain: RainSummary | None
    rain_updated_at: Instant | None
    days: tuple[DayForecast, ...]
    days_updated_at: Instant | None
    outdoor: HourForecast | None = None  # ce qui est prévu pour l'heure en cours au lieu demandé
    hours: tuple[HourForecast, ...] = ()  # à partir de l'heure en cours
    at_home: bool = False  # le lieu demandé est la maison (à moins de ``AT_HOME_KM``) : la station y vaut mesure
    place_known: bool = True  # faux tant que ni la maison ni un lieu demandé n'est connu : rien à prévoir


class _Slot[T]:
    def __init__(self) -> None:
        self.value: T | None = None
        self.fetched_at: Instant | None = None
        self.retry_at = Instant(0)
        self.stopped = False  # identifiants refusés : on ne réessaie plus jusqu'au redémarrage


class _Place:
    def __init__(self) -> None:
        self.rain: _Slot[RainOutlook | None] = _Slot()
        self.days: _Slot[DaysOutlook] = _Slot()


class GetForecast:
    def __init__(self, source: ForecastSource, clock: Clock, home: HomeProvider, *, days: int = DAYS_COUNT) -> None:
        self._source = source
        self._home = home
        self._clock = clock
        self._count = days
        self._lock = asyncio.Lock()
        self._places: dict[
            Place, _Place
        ] = {}  # le lieu de la maison est un lieu comme un autre ; l'ordre sert à oublier

    async def run(self, place: Place | None = None) -> ForecastView:
        """Prévisions du lieu demandé, ou de la maison sans lieu."""
        home = await self._home()
        target = place or home
        if target is None:
            return ForecastView(None, None, (), None, place_known=False)
        async with self._lock:
            slots = self._places.pop(target, None) or _Place()
            self._places[target] = slots  # le dernier utilisé passe en fin de liste
            while len(self._places) > MAX_PLACES:
                del self._places[next(iter(self._places))]
            await asyncio.gather(
                self._refresh(slots.rain, lambda: self._source.rain(target), RAIN_TTL, "pluie dans l'heure"),
                self._refresh(slots.days, lambda: self._source.days(self._count, target), DAYS_TTL, "prévisions"),
            )
        now = self._clock.now()
        rain_outlook = slots.rain.value
        rain = summarize_rain(rain_outlook, now) if rain_outlook is not None else None
        days_outlook = slots.days.value
        days: tuple[DayForecast, ...] = ()
        outdoor: HourForecast | None = None
        hours: tuple[HourForecast, ...] = ()
        if days_outlook is not None and now - days_outlook.updated_at <= DAYS_MAX_AGE:
            today = datetime.fromtimestamp(now.epoch, PARIS).date()
            days = tuple(d for d in days_outlook.days if d.day >= today)[: self._count]
            outdoor = hour_at(days_outlook.hours, now)
            hours = tuple(h for h in days_outlook.hours if h.at + h.span_hours * 3600 > now)
        return ForecastView(
            rain=rain,
            rain_updated_at=rain_outlook.updated_at if rain is not None and rain_outlook else None,
            days=days,
            days_updated_at=days_outlook.updated_at if days and days_outlook else None,
            outdoor=outdoor,
            hours=hours,
            at_home=home is not None and distance_km(home, target) <= AT_HOME_KM,
        )

    async def _refresh[T](self, slot: _Slot[T], fetch: Callable[[], Awaitable[T]], ttl: int, label: str) -> None:
        now = self._clock.now()
        if slot.stopped or now < slot.retry_at:
            return
        if slot.fetched_at is not None and now - slot.fetched_at < ttl:
            return
        try:
            slot.value = await fetch()
            slot.fetched_at = now
        except CredentialsRejected as exc:
            slot.stopped = True
            log.error("Météo-France (%s) : accès refusé, plus d'essai : %s", label, exc)
        except ProviderThrottled as exc:
            slot.retry_at = now + max(exc.retry_after or 0, FAILURE_PAUSE)
            log.warning("Météo-France (%s) : limite d'appels : %s", label, exc)
        except ProviderError as exc:
            slot.retry_at = now + FAILURE_PAUSE
            log.warning("Météo-France (%s) : indisponible : %s", label, exc)
