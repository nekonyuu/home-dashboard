"""Ports des notifications : envoi et mémoire des alertes déjà annoncées."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol

from app.domain.alerts import AlertState, Notification, NotifyTarget


class Notifier(Protocol):
    async def send(self, target: NotifyTarget, notification: Notification) -> None:
        """Envoie la notification ; lève ``NotificationFailed`` si elle n'est pas prise en charge."""
        ...


class AlertStateRepository(Protocol):
    async def all(self) -> list[AlertState]: ...

    async def put(self, state: AlertState) -> None:
        """Crée ou remplace l'état de ``state.key``."""
        ...

    async def delete(self, keys: Sequence[str]) -> None: ...

    async def clear(self) -> None: ...
