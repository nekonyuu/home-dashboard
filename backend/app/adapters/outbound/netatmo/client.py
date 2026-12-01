"""Client HTTP Netatmo Connect (lecture seule : ``read_station``).

Le refresh token **tourne** : chaque renouvellement en renvoie un nouveau et invalide l'ancien. Il est donc enregistré
(``TokenStore``) avant tout autre appel ; ``NETATMO_REFRESH_TOKEN`` ne sert qu'à amorcer, ou à repartir si le jeton
enregistré est refusé. Aucun secret (jeton, ``client_secret``, adresses des modules) dans les messages d'erreur.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable
from typing import Any

import aiohttp

from app.application.ports import TokenStore
from app.domain.errors import CredentialsRejected, ProviderThrottled, ProviderUnavailable

log = logging.getLogger(__name__)

PROVIDER = "netatmo"
BASE_URL = "https://api.netatmo.com"
TIMEOUT = aiohttp.ClientTimeout(total=30)
DEFAULT_THROTTLE = 300
EXPIRY_MARGIN = 120
# Code d'erreur Netatmo « limite d'utilisation atteinte » (HTTP 403 ou 429).
USAGE_LIMIT_CODE = 26


class NetatmoClient:
    def __init__(
        self,
        session: aiohttp.ClientSession,
        client_id: str,
        client_secret: str,
        tokens: TokenStore,
        bootstrap_token: str | None = None,
        *,
        base_url: str = BASE_URL,
        monotonic: Callable[[], float] = time.monotonic,
    ) -> None:
        self._session = session
        self._client_id = client_id
        self._client_secret = client_secret
        self._tokens = tokens
        self._bootstrap = bootstrap_token or None
        self._base = base_url.rstrip("/")
        self._monotonic = monotonic
        self._access: str | None = None
        self._expires_at = 0.0
        self._lock = asyncio.Lock()

    async def stations(self) -> list[dict[str, Any]]:
        body = await self._get("getstationsdata", {"get_favorites": "false"})
        devices = body.get("devices") if isinstance(body, dict) else None
        if not isinstance(devices, list):
            raise ProviderUnavailable("getstationsdata : réponse inattendue")
        return [d for d in devices if isinstance(d, dict)]

    async def measure(
        self,
        device_id: str,
        module_id: str | None,
        types: list[str],
        begin: int,
        end: int,
        *,
        scale: str = "30min",
        limit: int = 1024,
    ) -> list[dict[str, Any]]:
        """Blocs ``{beg_time, step_time, value: [[...]]}`` ; ``module_id`` est ``None`` pour la base."""
        params: dict[str, Any] = {
            "device_id": device_id,
            "scale": scale,
            "type": ",".join(types),
            "date_begin": begin,
            "date_end": end,
            "limit": limit,
            "real_time": "true",
        }
        if module_id:
            params["module_id"] = module_id
        body = await self._get("getmeasure", params)
        if not isinstance(body, list):
            raise ProviderUnavailable("getmeasure : réponse inattendue")
        return [b for b in body if isinstance(b, dict)]

    async def _get(self, route: str, params: dict[str, Any]) -> Any:
        for attempt in (1, 2):
            access = await self._access_token()
            try:
                async with self._session.get(
                    f"{self._base}/api/{route}",
                    params=params,
                    headers={"Authorization": f"Bearer {access}"},
                    timeout=TIMEOUT,
                ) as r:
                    payload = await _json(r)
                    if r.ok:
                        return (payload or {}).get("body") if isinstance(payload, dict) else None
                    code = _error_code(payload)
                    if r.status == 429 or code == USAGE_LIMIT_CODE:
                        raise ProviderThrottled(f"{route} : limite d'appels", retry_after=_retry_after(r))
                    if r.status in (401, 403):
                        if attempt == 1:  # jeton d'accès expiré ou révoqué : un seul renouvellement
                            self._access = None
                            continue
                        raise CredentialsRejected(f"{route} : accès refusé (HTTP {r.status}, code {code or '?'})")
                    raise ProviderUnavailable(f"{route} : HTTP {r.status}")
            except (aiohttp.ClientError, TimeoutError) as exc:
                raise ProviderUnavailable(f"{route} : {type(exc).__name__}") from None
        raise ProviderUnavailable(f"{route} : renouvellement du jeton sans effet")  # pragma: no cover

    async def _access_token(self) -> str:
        if self._access is not None and self._monotonic() < self._expires_at:
            return self._access
        async with self._lock:
            if self._access is not None and self._monotonic() < self._expires_at:
                return self._access
            await self._renew()
            assert self._access is not None
            return self._access

    async def _renew(self) -> None:
        stored = await self._tokens.load(PROVIDER)
        candidates = [t for t in (stored, self._bootstrap) if t]
        candidates = list(dict.fromkeys(candidates))  # même jeton deux fois : un seul essai
        if not candidates:
            raise CredentialsRejected("aucun refresh token Netatmo (NETATMO_REFRESH_TOKEN)")
        for token in candidates:
            payload = await self._refresh(token)
            if payload is None:
                continue  # invalid_grant : on tente le jeton d'amorçage s'il diffère du jeton enregistré
            # L'ancien jeton est désormais invalide : conserver le nouveau avant tout autre appel.
            await self._tokens.save(PROVIDER, payload["refresh_token"])
            self._access = payload["access_token"]
            self._expires_at = self._monotonic() + max(int(payload.get("expires_in") or 0) - EXPIRY_MARGIN, 0)
            return
        raise CredentialsRejected("refresh token Netatmo refusé (invalid_grant) : en générer un nouveau")

    async def _refresh(self, token: str) -> dict[str, Any] | None:
        data = {
            "grant_type": "refresh_token",
            "refresh_token": token,
            "client_id": self._client_id,
            "client_secret": self._client_secret,
        }
        try:
            async with self._session.post(f"{self._base}/oauth2/token", data=data, timeout=TIMEOUT) as r:
                payload = await _json(r)
                if r.ok and isinstance(payload, dict) and payload.get("access_token") and payload.get("refresh_token"):
                    return payload
                error = payload.get("error") if isinstance(payload, dict) else None
                if r.status == 429:
                    raise ProviderThrottled("oauth2/token : limite d'appels", retry_after=_retry_after(r))
                if error == "invalid_grant":
                    return None
                if r.status in (400, 401, 403):  # invalid_client, invalid_request... : rien à réessayer
                    raise CredentialsRejected(f"oauth2/token : refusé (HTTP {r.status}, {error or '?'})")
                raise ProviderUnavailable(f"oauth2/token : HTTP {r.status}")
        except (aiohttp.ClientError, TimeoutError) as exc:
            raise ProviderUnavailable(f"oauth2/token : {type(exc).__name__}") from None


async def _json(r: aiohttp.ClientResponse) -> Any:
    try:
        return await r.json(content_type=None)
    except ValueError:
        return None


def _error_code(payload: Any) -> int | None:
    error = payload.get("error") if isinstance(payload, dict) else None
    code = error.get("code") if isinstance(error, dict) else None
    return code if isinstance(code, int) else None


def _retry_after(r: aiohttp.ClientResponse) -> int:
    header = r.headers.get("Retry-After", "")
    return int(header) if header.isdigit() else DEFAULT_THROTTLE
