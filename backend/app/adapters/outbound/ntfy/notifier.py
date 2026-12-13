"""Publication sur ntfy par son API JSON (``POST /`` avec ``topic``, ``title``, ``message``, ``priority``, ``tags``).

Le corps JSON évite les en-têtes (ASCII uniquement) : titres et messages en français passent tels quels. Les erreurs
levées ne contiennent ni l'adresse du serveur ni le sujet.
"""

from __future__ import annotations

import logging

import aiohttp

from app.domain.alerts import Notification, NotifyTarget
from app.domain.errors import NotificationFailed

log = logging.getLogger(__name__)

TIMEOUT_SECONDS = 10


class NtfyNotifier:
    def __init__(self, session: aiohttp.ClientSession) -> None:
        self._session = session

    async def send(self, target: NotifyTarget, notification: Notification) -> None:
        payload = {
            "topic": target.topic,
            "title": notification.title,
            "message": notification.message,
            "priority": notification.priority,
            "tags": list(notification.tags),
        }
        try:
            async with self._session.post(
                target.url + "/", json=payload, timeout=aiohttp.ClientTimeout(total=TIMEOUT_SECONDS)
            ) as response:
                if response.status >= 400:
                    raise NotificationFailed(f"refusé par le serveur (HTTP {response.status})")
        except (aiohttp.ClientError, TimeoutError):
            raise NotificationFailed("serveur injoignable") from None
