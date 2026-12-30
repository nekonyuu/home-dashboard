"""Cas d'usage : lieu de la maison (réglage de l'utilisateur) et recherche de commune ou d'adresse.

Le lieu se choisit dans les Réglages (position du navigateur, adresse ou code postal) et vit en base.
Tant qu'il n'y en a pas,
les prévisions attendent qu'on en choisisse un (jamais de lieu deviné).
"""

from __future__ import annotations

import asyncio
import re

from app.application.ports import PlaceFinder, SettingsRepository
from app.domain.errors import InvalidSetting
from app.domain.forecast import FoundPlace, HomePlace, Place

LAT_KEY = "home_lat"
LON_KEY = "home_lon"
LABEL_KEY = "home_label"
LABEL_MAX = 80
DEFAULT_LABEL = "Lieu choisi"
ADDRESS_MIN, ADDRESS_MAX = 3, 200  # bornes de l'annuaire d'adresses


def _number(raw: str | None) -> float | None:
    try:
        return float(raw) if raw is not None else None
    except ValueError:
        return None


class GetHomePlace:
    def __init__(self, settings: SettingsRepository) -> None:
        self._settings = settings

    async def run(self) -> HomePlace | None:
        lat, lon = _number(await self._settings.get(LAT_KEY)), _number(await self._settings.get(LON_KEY))
        if lat is not None and lon is not None:
            try:
                label = (await self._settings.get(LABEL_KEY) or DEFAULT_LABEL).strip() or DEFAULT_LABEL
                return HomePlace(Place.of(lat, lon), label)
            except ValueError:
                pass  # valeur illisible : comme non renseigné, plutôt que d'empêcher la page de s'ouvrir
        return None

    async def place(self) -> Place | None:
        home = await self.run()
        return home.place if home else None


class SetHomePlace:
    def __init__(self, settings: SettingsRepository, writer_lock: asyncio.Lock) -> None:
        self._settings = settings
        self._lock = writer_lock

    async def run(self, latitude: float, longitude: float, label: str) -> HomePlace:
        label = " ".join(label.split())
        if not 1 <= len(label) <= LABEL_MAX:
            raise InvalidSetting(f"le nom du lieu doit faire de 1 à {LABEL_MAX} caractères")
        try:
            place = Place.of(latitude, longitude)
        except ValueError as exc:
            raise InvalidSetting(str(exc)) from None
        async with self._lock:
            await self._settings.put(LAT_KEY, repr(place.latitude))
            await self._settings.put(LON_KEY, repr(place.longitude))
            await self._settings.put(LABEL_KEY, label)
        return HomePlace(place, label)

    async def reset(self) -> None:
        """Oublie le lieu : les prévisions attendent qu'on en choisisse un autre."""
        async with self._lock:
            for key in (LAT_KEY, LON_KEY, LABEL_KEY):
                await self._settings.put(key, None)


class FindPlaces:
    def __init__(self, finder: PlaceFinder) -> None:
        self._finder = finder

    async def by_postal_code(self, postal_code: str) -> list[FoundPlace]:
        code = postal_code.strip()
        if not re.fullmatch(r"\d{5}", code):
            raise InvalidSetting("un code postal fait 5 chiffres")
        return await self._finder.by_postal_code(code)

    async def by_address(self, query: str) -> list[FoundPlace]:
        text = " ".join(query.split())
        if not (ADDRESS_MIN <= len(text) <= ADDRESS_MAX and text[0].isalnum()):
            raise InvalidSetting(
                f"une adresse fait de {ADDRESS_MIN} à {ADDRESS_MAX} caractères et commence par une lettre ou un chiffre"
            )
        return await self._finder.by_address(text)

    async def at(self, latitude: float, longitude: float) -> FoundPlace | None:
        try:
            place = Place.of(latitude, longitude)
        except ValueError as exc:
            raise InvalidSetting(str(exc)) from None
        return await self._finder.at(place)
