"""Transport MQTT vers le broker Meross : **seul** module qui importe ``aiomqtt``.

Une connexion par lecture (quelques requêtes toutes les 5 min) : pas d'état de connexion à réparer.
Les réponses perdues ne sont pas fatales (prise muette) ; seul un refus d'authentification invalide la session.
"""

from __future__ import annotations

import asyncio
import json
import logging
import secrets
import ssl
from collections.abc import Sequence
from typing import TYPE_CHECKING, Any

import aiomqtt

from app.adapters.outbound.meross.protocol import SessionRejected, device_packet, md5
from app.domain.errors import ProviderUnavailable

if TYPE_CHECKING:
    from app.adapters.outbound.meross.client import CloudSession

log = logging.getLogger(__name__)

PORT = 443
CONNECT_TIMEOUT = 10.0
REPLY_TIMEOUT = 10.0
# Codes de refus MQTT 3.1.1 : 4 = identifiants incorrects, 5 = non autorisé.
AUTH_REFUSED = (4, 5)


class MqttBroker:
    def __init__(self, *, reply_timeout: float = REPLY_TIMEOUT) -> None:
        self._reply_timeout = reply_timeout
        self._tls = ssl.create_default_context()

    async def exchange(
        self, session: CloudSession, requests: Sequence[tuple[str, str]]
    ) -> dict[tuple[str, str], dict[str, Any]]:
        """Envoie ``(uuid, espace de noms)`` en GET ; renvoie les réponses reçues à temps, par requête."""
        app_id = md5(secrets.token_hex(8))
        reply_topic = f"/app/{session.user_id}-{app_id}/subscribe"
        pending: dict[str, tuple[str, str]] = {}
        replies: dict[tuple[str, str], dict[str, Any]] = {}
        try:
            async with aiomqtt.Client(
                hostname=session.mqtt,
                port=PORT,
                username=session.user_id,
                password=md5(f"{session.user_id}{session.key}"),
                identifier=f"app:{app_id}",
                tls_context=self._tls,
                timeout=CONNECT_TIMEOUT,
            ) as client:
                await client.subscribe([(f"/app/{session.user_id}/subscribe", 0), (reply_topic, 0)])
                for uuid, namespace in requests:
                    packet = device_packet(session.key, namespace, reply_topic)
                    pending[packet["header"]["messageId"]] = (uuid, namespace)
                    await client.publish(f"/appliance/{uuid}/subscribe", json.dumps(packet))
                try:
                    async with asyncio.timeout(self._reply_timeout):
                        async for message in client.messages:
                            self._take(message.payload, pending, replies)
                            if not pending:
                                break
                except TimeoutError:
                    log.info("Meross : %d réponse(s) manquante(s) sur %d", len(pending), len(requests))
        except aiomqtt.MqttCodeError as exc:
            if exc.rc in AUTH_REFUSED:
                raise SessionRejected from None
            raise ProviderUnavailable(f"broker Meross : refus (code {exc.rc})") from None
        except (aiomqtt.MqttError, OSError, TimeoutError) as exc:
            raise ProviderUnavailable(f"broker Meross : {type(exc).__name__}") from None
        return replies

    @staticmethod
    def _take(
        payload: Any, pending: dict[str, tuple[str, str]], replies: dict[tuple[str, str], dict[str, Any]]
    ) -> None:
        try:
            packet = json.loads(payload)
            target = pending.pop(packet["header"]["messageId"], None)
        except (ValueError, KeyError, TypeError):
            return
        if target is not None and isinstance(packet, dict):
            replies[target] = packet
