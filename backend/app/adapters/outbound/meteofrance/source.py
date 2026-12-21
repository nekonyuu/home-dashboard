"""``ForecastSource`` sur Météo-France d'un lieu donné (celui de la maison vient d'un réglage)."""

from __future__ import annotations

from datetime import datetime

from app.adapters.outbound.meteofrance.client import MeteoFranceClient
from app.adapters.outbound.meteofrance.mapping import parse_days, parse_rain
from app.application.ports import Clock
from app.domain.forecast import DaysOutlook, Place, RainOutlook
from app.domain.services import PARIS


class MeteoFranceSource:
    def __init__(self, client: MeteoFranceClient, clock: Clock) -> None:
        self._client = client
        self._clock = clock

    async def rain(self, place: Place) -> RainOutlook | None:
        return parse_rain(await self._client.rain(place.latitude, place.longitude))

    async def days(self, count: int, place: Place) -> DaysOutlook:
        today = datetime.fromtimestamp(self._clock.now().epoch, PARIS).date()
        return parse_days(await self._client.forecast(place.latitude, place.longitude), count, today)
