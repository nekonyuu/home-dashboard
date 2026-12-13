"""Cas d'usage : prix du kWh en heures creuses et pleines (réglage de l'utilisateur, les mêmes que chez Atlantic)."""

from __future__ import annotations

import asyncio

from app.application.ports import SettingsRepository
from app.domain.errors import InvalidSetting
from app.domain.model import TariffPrices

OFF_PEAK_KEY = "price_off_peak"
PEAK_KEY = "price_peak"


def _parse(raw: str | None) -> float | None:
    try:
        return float(raw) if raw is not None else None
    except ValueError:
        return None  # valeur illisible : traitée comme non renseignée plutôt que d'empêcher la page de s'ouvrir


class GetTariffPrices:
    def __init__(self, settings: SettingsRepository) -> None:
        self._settings = settings

    async def run(self) -> TariffPrices:
        off_peak, peak = _parse(await self._settings.get(OFF_PEAK_KEY)), _parse(await self._settings.get(PEAK_KEY))
        try:
            return TariffPrices(off_peak, peak)
        except ValueError:
            return TariffPrices()


class SetTariffPrices:
    """Enregistre les deux prix ; ``None`` efface un prix. Hors limites : refusé sans rien modifier."""

    def __init__(self, settings: SettingsRepository, writer_lock: asyncio.Lock) -> None:
        self._settings = settings
        self._lock = writer_lock

    async def run(self, off_peak: float | None, peak: float | None) -> TariffPrices:
        try:
            prices = TariffPrices(off_peak, peak)
        except ValueError as exc:
            raise InvalidSetting(str(exc)) from None
        async with self._lock:
            await self._settings.put(OFF_PEAK_KEY, None if prices.off_peak is None else repr(prices.off_peak))
            await self._settings.put(PEAK_KEY, None if prices.peak is None else repr(prices.peak))
        return prices
