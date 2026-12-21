"""Accès à Météo-France par le wrapper communautaire ``meteofrance-api`` (service mobile non documenté, lecture seule).

**C'est le seul module du projet qui importe ``meteofrance_api`` et ``requests``** (contrat import-linter) : le reste de
l'application ne voit que des dictionnaires JSON et les erreurs de domaine. Le wrapper porte lui-même la clé de l'appli
mobile ; si Météo-France la change, il faut mettre à jour le paquet (``uv lock --upgrade-package meteofrance-api``).

Le wrapper est synchrone et sans délai d'attente : on l'appelle dans un thread (``asyncio.to_thread``), un appel à la
fois, avec un délai imposé par un adaptateur ``requests``. **Aucun message d'erreur ou journal ne contient l'URL** (la
clé et les coordonnées y figurent) : on ne garde que le code HTTP ou le nom de l'exception.
"""

from __future__ import annotations

import asyncio
from typing import Any, Protocol

import requests
from meteofrance_api import MeteoFranceClient as Wrapper
from requests.adapters import HTTPAdapter

from app.domain.errors import CredentialsRejected, ProviderThrottled, ProviderUnavailable

TIMEOUT = 20  # s
DEFAULT_THROTTLE = 300


class _Wrapper(Protocol):
    """Ce que l'on utilise du wrapper (permet une doublure en test)."""

    def get_rain(self, latitude: float, longitude: float, language: str = "fr") -> Any: ...

    def get_forecast(self, latitude: float, longitude: float, language: str = "fr") -> Any: ...


class _TimeoutAdapter(HTTPAdapter):
    """Impose un délai à toute requête : le wrapper n'en fixe aucun et pourrait bloquer le thread indéfiniment."""

    def send(self, request: requests.PreparedRequest, **kwargs: Any) -> requests.Response:  # type: ignore[override]
        kwargs["timeout"] = kwargs.get("timeout") or TIMEOUT
        return super().send(request, **kwargs)


def _wrapper() -> Wrapper:
    client = Wrapper()
    client.session.mount("https://", _TimeoutAdapter())
    return client


class MeteoFranceClient:
    def __init__(self, wrapper: _Wrapper | None = None) -> None:
        self._wrapper: _Wrapper = wrapper or _wrapper()
        self._lock = asyncio.Lock()  # la session du wrapper sert un thread à la fois

    async def rain(self, latitude: float, longitude: float) -> dict[str, Any]:
        return await self._call("rain", self._wrapper.get_rain, latitude, longitude)

    async def forecast(self, latitude: float, longitude: float) -> dict[str, Any]:
        return await self._call("forecast", self._wrapper.get_forecast, latitude, longitude)

    async def _call(self, route: str, fetch: Any, latitude: float, longitude: float) -> dict[str, Any]:
        async with self._lock:
            try:
                result = await asyncio.to_thread(fetch, latitude, longitude, "fr")
            except requests.HTTPError as exc:
                raise _http_error(route, exc.response) from None
            except (requests.RequestException, ValueError) as exc:  # réseau, délai, JSON illisible
                raise ProviderUnavailable(f"{route} : {type(exc).__name__}") from None
        payload = getattr(result, "raw_data", None)
        if not isinstance(payload, dict):
            raise ProviderUnavailable(f"{route} : réponse inattendue")
        return payload


def _http_error(route: str, response: requests.Response | None) -> Exception:
    status = response.status_code if response is not None else 0
    if status == 429:
        return ProviderThrottled(f"{route} : limite d'appels", retry_after=_retry_after(response))
    if status in (401, 403):
        return CredentialsRejected(f"{route} : clé refusée (HTTP {status}), mettre à jour meteofrance-api")
    return ProviderUnavailable(f"{route} : HTTP {status}")


def _retry_after(response: requests.Response | None) -> int:
    try:
        return max(int(response.headers.get("Retry-After", "")), 1) if response is not None else DEFAULT_THROTTLE
    except ValueError:
        return DEFAULT_THROTTLE
