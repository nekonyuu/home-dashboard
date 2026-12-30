"""``PlaceFinder`` sur les API publiques ``geo.api.gouv.fr`` (communes) et Géoplateforme de l'IGN (adresses),
lecture seule, sans identifiant.

Seuls le code postal ou l'adresse saisis, ou la position que l'utilisateur choisit de chercher, quittent le serveur,
et uniquement à sa demande. **Aucun message d'erreur ou journal ne contient l'URL** (donc ni adresse, ni code postal,
ni coordonnées) : on ne garde que le nom de l'exception.
"""

from __future__ import annotations

from typing import Any

import aiohttp

from app.domain.errors import ProviderUnavailable
from app.domain.forecast import FoundPlace, Place

BASE_URL = "https://geo.api.gouv.fr"
ADDRESS_URL = "https://data.geopf.fr/geocodage"
TIMEOUT = aiohttp.ClientTimeout(total=10)
FIELDS = "nom,codesPostaux,centre"
MAX_RESULTS = 20
MAX_ADDRESSES = 5


class GeoClient:
    def __init__(
        self, session: aiohttp.ClientSession, *, base_url: str = BASE_URL, address_url: str = ADDRESS_URL
    ) -> None:
        self._session = session
        self._base = base_url.rstrip("/")
        self._addresses = address_url.rstrip("/")

    async def by_postal_code(self, postal_code: str) -> list[FoundPlace]:
        rows = await self._communes({"codePostal": postal_code, "fields": FIELDS, "format": "json"})
        return [found for row in rows[:MAX_RESULTS] if (found := _found(row)) is not None]

    async def by_address(self, query: str) -> list[FoundPlace]:
        payload = await self._get(
            "adresses",
            f"{self._addresses}/search",
            {"q": query, "index": "address", "limit": str(MAX_ADDRESSES)},
        )
        features = payload.get("features") if isinstance(payload, dict) else None
        if not isinstance(features, list):
            raise ProviderUnavailable("adresses : réponse inattendue")
        rows = [row for row in features[:MAX_ADDRESSES] if isinstance(row, dict)]
        return [found for row in rows if (found := _address(row)) is not None]

    async def at(self, place: Place) -> FoundPlace | None:
        rows = await self._communes(
            {"lat": f"{place.latitude:.4f}", "lon": f"{place.longitude:.4f}", "fields": FIELDS, "limit": "1"}
        )
        return _found(rows[0]) if rows else None

    async def _communes(self, params: dict[str, str]) -> list[dict[str, Any]]:
        payload = await self._get("communes", f"{self._base}/communes", params)
        if not isinstance(payload, list):
            raise ProviderUnavailable("communes : réponse inattendue")
        return [row for row in payload if isinstance(row, dict)]

    async def _get(self, directory: str, url: str, params: dict[str, str]) -> Any:
        try:
            async with self._session.get(url, params=params, timeout=TIMEOUT) as r:
                if not r.ok:
                    raise ProviderUnavailable(f"{directory} : HTTP {r.status}")
                try:
                    return await r.json(content_type=None)
                except ValueError:
                    raise ProviderUnavailable(f"{directory} : réponse illisible") from None
        except (aiohttp.ClientError, TimeoutError) as exc:
            raise ProviderUnavailable(f"{directory} : {type(exc).__name__}") from None


def _found(row: dict[str, Any]) -> FoundPlace | None:
    """Une commune sans nom ou sans centre lisible est ignorée : jamais de lieu inventé."""
    name = row.get("nom")
    place = _point(row.get("centre"))
    if not isinstance(name, str) or not name or place is None:
        return None
    codes = row.get("codesPostaux")
    postal = tuple(c for c in codes if isinstance(c, str)) if isinstance(codes, list) else ()
    return FoundPlace(name, postal, place)


def _address(feature: dict[str, Any]) -> FoundPlace | None:
    """Une adresse sans libellé, commune ou point lisible est ignorée."""
    properties = feature.get("properties")
    place = _point(feature.get("geometry"))
    if not isinstance(properties, dict) or place is None:
        return None
    label, city, postcode = properties.get("label"), properties.get("city"), properties.get("postcode")
    if not isinstance(label, str) or not label or not isinstance(city, str) or not city:
        return None
    return FoundPlace(city, (postcode,) if isinstance(postcode, str) else (), place, label)


def _point(geometry: Any) -> Place | None:
    """Point GeoJSON ``{"coordinates": [lon, lat]}``, ou rien s'il est illisible."""
    coordinates = geometry.get("coordinates") if isinstance(geometry, dict) else None
    if not isinstance(coordinates, list) or len(coordinates) != 2:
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
        return Place.of(float(lat), float(lon))
    except ValueError:
        return None
