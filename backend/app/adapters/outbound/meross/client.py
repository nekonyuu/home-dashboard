"""Client du cloud Meross : connexion, liste des appareils (HTTP) et lecture des prises (MQTT, via ``Broker``).

Le login est le point sensible : le cloud limite les connexions et peut verrouiller un compte. On se connecte donc **une
fois**, la session (jeton + clé) est enregistrée (``TokenStore``) et réutilisée d'un redémarrage à l'autre. Un refus
d'identifiants arrête définitivement les tentatives ; une session périmée déclenche une reconnexion, au plus une par
heure. Aucun secret (mot de passe, jeton, clé) dans les messages d'erreur.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from collections.abc import Callable, Sequence
from dataclasses import asdict, dataclass
from typing import Any, Protocol

import aiohttp

from app.adapters.outbound.meross.protocol import SessionRejected, cloud_body, md5
from app.application.ports import TokenStore
from app.domain.errors import CredentialsRejected, ProviderThrottled, ProviderUnavailable

log = logging.getLogger(__name__)

PROVIDER = "meross"
API_DOMAINS = {"eu": "iotx-eu.meross.com", "us": "iotx-us.meross.com", "ap": "iotx-ap.meross.com"}
TIMEOUT = aiohttp.ClientTimeout(total=20)
DEFAULT_THROTTLE = 300
RELOGIN_MIN_INTERVAL = 3600.0
REGION_REDIRECT = 1030


@dataclass(frozen=True, slots=True)
class CloudSession:
    token: str = ""
    key: str = ""
    user_id: str = ""
    api: str = ""  # origine HTTP, par exemple https://iotx-eu.meross.com
    mqtt: str = ""  # hôte du broker

    def dumps(self) -> str:
        return json.dumps(asdict(self))

    @classmethod
    def loads(cls, raw: str | None) -> CloudSession | None:
        try:
            data = json.loads(raw or "")
            session = cls(**{k: str(data[k]) for k in ("token", "key", "user_id", "api", "mqtt")})
        except (ValueError, KeyError, TypeError):
            return None
        return session if all(asdict(session).values()) else None


class Broker(Protocol):
    async def exchange(
        self, session: CloudSession, requests: Sequence[tuple[str, str]]
    ) -> dict[tuple[str, str], dict[str, Any]]: ...


class MerossClient:
    def __init__(
        self,
        http: aiohttp.ClientSession,
        email: str,
        password: str,
        region: str,
        tokens: TokenStore,
        broker: Broker,
        *,
        api_origin: str | None = None,
        monotonic: Callable[[], float] = time.monotonic,
    ) -> None:
        self._http = http
        self._email = email
        self._password = password
        self._origin = api_origin or f"https://{API_DOMAINS[region]}"
        self._tokens = tokens
        self._broker = broker
        self._monotonic = monotonic
        self._session: CloudSession | None = None
        self._last_login: float | None = None
        self._rejected = False
        self._lock = asyncio.Lock()

    async def devices(self) -> list[dict[str, Any]]:
        """``devList`` : tous les appareils du compte (type, nom, état en ligne)."""
        session = await self._ensure_session()
        reply = await self._post(f"{session.api}/v1/Device/devList", {}, session.token)
        data = reply.get("data")
        if reply.get("apiStatus") != 0 or not isinstance(data, list):
            await self._forget_session()  # jeton probablement périmé : reconnexion au prochain cycle
            raise ProviderUnavailable(f"devList : refusé (apiStatus {reply.get('apiStatus')})")
        return [d for d in data if isinstance(d, dict)]

    async def read(self, uuids: Sequence[str], namespaces: Sequence[str]) -> dict[str, dict[str, dict[str, Any]]]:
        """GET MQTT de chaque espace de noms sur chaque prise : ``{uuid: {espace: {"header": ..., "payload": ...}}}``.

        Une prise qui ne répond pas est simplement absente du résultat.
        """
        if not uuids:
            return {}
        session = await self._ensure_session()
        try:
            replies = await self._broker.exchange(session, [(u, ns) for u in uuids for ns in namespaces])
        except SessionRejected:
            await self._forget_session()
            raise ProviderUnavailable("broker Meross : session refusée, reconnexion au prochain cycle") from None
        out: dict[str, dict[str, dict[str, Any]]] = {}
        for (uuid, namespace), packet in replies.items():
            header, payload = packet.get("header"), packet.get("payload")
            if isinstance(header, dict) and header.get("method") == "GETACK" and isinstance(payload, dict):
                out.setdefault(uuid, {})[namespace] = {"header": header, "payload": payload}
        return out

    # -- session ------------------------------------------------------------------------------------------------

    async def _ensure_session(self) -> CloudSession:
        async with self._lock:
            if self._rejected:
                raise CredentialsRejected("identifiants Meross refusés : appels arrêtés jusqu'au redémarrage")
            if self._session is None:
                self._session = CloudSession.loads(await self._tokens.load(PROVIDER))
            if self._session is None:
                self._session = await self._login()
            return self._session

    async def _forget_session(self) -> None:
        async with self._lock:
            self._session = None
            await self._tokens.save(PROVIDER, "")

    async def _login(self) -> CloudSession:
        now = self._monotonic()
        if self._last_login is not None and now - self._last_login < RELOGIN_MIN_INTERVAL:
            raise ProviderUnavailable("reconnexion Meross trop rapprochée : attente")
        self._last_login = now
        params = {"email": self._email, "password": md5(self._password), "encryption": 1, "accountCountryCode": "--"}
        origin = self._origin
        for attempt in (1, 2):
            reply = await self._post(f"{origin}/v1/Auth/signIn", params, "")
            status, data = reply.get("apiStatus"), reply.get("data")
            data = data if isinstance(data, dict) else {}
            if status == 0:
                session = CloudSession(
                    token=str(data.get("token") or ""),
                    key=str(data.get("key") or ""),
                    user_id=str(data.get("userId", data.get("userid", "")) or ""),
                    api=origin,
                    mqtt=str(data.get("mqttDomain") or data.get("domain") or ""),
                )
                if not all(asdict(session).values()):
                    raise ProviderUnavailable("connexion Meross : réponse inattendue")
                await self._tokens.save(PROVIDER, session.dumps())  # avant tout autre appel
                return session
            redirect = data.get("apiDomain")
            if status == REGION_REDIRECT and isinstance(redirect, str) and redirect and attempt == 1:
                origin = redirect if redirect.startswith("http") else f"https://{redirect}"
                continue
            self._rejected = True  # toute autre réponse (mot de passe, verrouillage, trop de jetons) : on s'arrête
            raise CredentialsRejected(f"connexion Meross refusée (apiStatus {status})")
        raise CredentialsRejected("connexion Meross : redirection de région en boucle")  # pragma: no cover

    async def _post(self, url: str, params: dict[str, Any], token: str) -> dict[str, Any]:
        headers = {"Authorization": f"Basic {token}".strip(), "vender": "Meross", "AppType": "Android"}
        try:
            async with self._http.post(url, json=cloud_body(params), headers=headers, timeout=TIMEOUT) as r:
                if r.status == 429:
                    header = r.headers.get("Retry-After", "")
                    retry_after = int(header) if header.isdigit() else DEFAULT_THROTTLE
                    raise ProviderThrottled("Meross : limite d'appels", retry_after)
                if not r.ok:
                    raise ProviderUnavailable(f"Meross : HTTP {r.status}")
                payload = await r.json(content_type=None)
        except (aiohttp.ClientError, TimeoutError, ValueError) as exc:
            raise ProviderUnavailable(f"Meross : {type(exc).__name__}") from None
        if not isinstance(payload, dict):
            raise ProviderUnavailable("Meross : réponse inattendue")
        return payload
