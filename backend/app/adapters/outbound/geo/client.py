"""``PlaceFinder`` sur l'API publique ``geo.api.gouv.fr`` (communes), lecture seule, sans identifiant.

Seuls le code postal saisi, ou la position que l'utilisateur choisit de chercher, quittent le serveur, et uniquement
depuis la page Réglages. **Aucun message d'erreur ou journal ne contient l'URL** (donc ni code postal ni
coordonnées) : on ne garde que le nom de l'exception.
"""

from __future__ import annotations

from typing import Any

import aiohttp

from app.domain.errors import ProviderUnavailable
from app.domain.forecast import FoundPlace, Place

BASE_URL = "https://geo.api.gouv.fr"
TIMEOUT = aiohttp.ClientTimeout(total=10)
FIELDS = "nom,codesPostaux,centre"
MAX_RESULTS = 20


class GeoClient:
    def __init__(self, session: aiohttp.ClientSession, *, base_url: str = BASE_URL) -> None:
        self._session = session
        self._base = base_url.rstrip("/")

    async def by_postal_code(self, postal_code: str) -> list[FoundPlace]:
        rows = await self._communes({"codePostal": postal_code, "fields": FIELDS, "format": "json"})
        return [found for row in rows[:MAX_RESULTS] if (found := _found(row)) is not None]

    async def at(self, place: Place) -> FoundPlace | None:
        rows = await self._communes(
            {"lat": f"{place.latitude:.4f}", "lon": f"{place.longitude:.4f}", "fields": FIELDS, "limit": "1"}
        )
        return _found(rows[0]) if rows else None

    async def _communes(self, params: dict[str, str]) -> list[dict[str, Any]]:
        try:
            async with self._session.get(f"{self._base}/communes", params=params, timeout=TIMEOUT) as r:
                if not r.ok:
                    raise ProviderUnavailable(f"communes : HTTP {r.status}")
                try:
                    payload = await r.json(content_type=None)
                except ValueError:
                    raise ProviderUnavailable("communes : réponse illisible") from None
        except (aiohttp.ClientError, TimeoutError) as exc:
            raise ProviderUnavailable(f"communes : {type(exc).__name__}") from None
        if not isinstance(payload, list):
            raise ProviderUnavailable("communes : réponse inattendue")
        return [row for row in payload if isinstance(row, dict)]


def _found(row: dict[str, Any]) -> FoundPlace | None:
    """Une commune sans nom ou sans centre lisible est ignorée : jamais de lieu inventé."""
    name = row.get("nom")
    centre = row.get("centre")
    coordinates = centre.get("coordinates") if isinstance(centre, dict) else None
    if not isinstance(name, str) or not name or not isinstance(coordinates, list) or len(coordinates) != 2:
        return None
    lon, lat = coordinates  # GeoJSON : longitude d'abord
    if (
        isinstance(lat, bool)
        or isinstance(lon, bool)
        or not isinstance(lat, int | float)
        or not isinstance(lon, int | float)
    ):
        return None
    try:
        place = Place.of(float(lat), float(lon))
    except ValueError:
        return None
    codes = row.get("codesPostaux")
    postal = tuple(c for c in codes if isinstance(c, str)) if isinstance(codes, list) else ()
    return FoundPlace(name, postal, place)
