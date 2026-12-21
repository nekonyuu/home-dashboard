"""Client HTTP du service Météo-France utilisé par l'appli mobile (non documenté, lecture seule).

Deux routes : ``rain`` (pluie dans l'heure) et ``forecast`` (prévisions). Le jeton d'appli (``METEOFRANCE_TOKEN``)
et les coordonnées passent dans la chaîne de requête : **aucun message d'erreur, journal ou exception ne doit
contenir l'URL** (les exceptions aiohttp la contiennent : on ne garde que leur nom).
"""

from __future__ import annotations

import logging
from typing import Any

import aiohttp

from app.domain.errors import CredentialsRejected, ProviderThrottled, ProviderUnavailable

log = logging.getLogger(__name__)

BASE_URL = "https://webservice.meteofrance.com"
TIMEOUT = aiohttp.ClientTimeout(total=20)
DEFAULT_THROTTLE = 300


class MeteoFranceClient:
    def __init__(self, session: aiohttp.ClientSession, token: str, *, base_url: str = BASE_URL) -> None:
        self._session = session
        self._token = token
        self._base = base_url.rstrip("/")

    async def rain(self, latitude: float, longitude: float) -> dict[str, Any]:
        return await self._get("rain", latitude, longitude)

    async def forecast(self, latitude: float, longitude: float) -> dict[str, Any]:
        return await self._get("forecast", latitude, longitude)

    async def _get(self, route: str, latitude: float, longitude: float) -> dict[str, Any]:
        params = {"lat": f"{latitude:.4f}", "lon": f"{longitude:.4f}", "lang": "fr", "token": self._token}
        try:
            async with self._session.get(f"{self._base}/{route}", params=params, timeout=TIMEOUT) as r:
                if r.status == 429:
                    raise ProviderThrottled(f"{route} : limite d'appels", retry_after=_retry_after(r))
                if r.status in (401, 403):
                    raise CredentialsRejected(f"{route} : jeton refusé (HTTP {r.status})")
                if not r.ok:
                    raise ProviderUnavailable(f"{route} : HTTP {r.status}")
                try:
                    payload = await r.json(content_type=None)
                except ValueError:
                    raise ProviderUnavailable(f"{route} : réponse illisible") from None
        except (aiohttp.ClientError, TimeoutError) as exc:
            raise ProviderUnavailable(f"{route} : {type(exc).__name__}") from None
        if not isinstance(payload, dict):
            raise ProviderUnavailable(f"{route} : réponse inattendue")
        return payload


def _retry_after(r: aiohttp.ClientResponse) -> int:
    try:
        return max(int(r.headers.get("Retry-After", "")), 1)
    except ValueError:
        return DEFAULT_THROTTLE
