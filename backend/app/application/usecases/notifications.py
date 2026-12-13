"""Cas d'usage : réglages des notifications (serveur ntfy, sujet, règles actives) et notification d'essai."""

from __future__ import annotations

import asyncio
from collections.abc import Iterable

from app.application.ports import Notifier, SettingsRepository
from app.domain.alerts import ALL_RULES, DEFAULT_NTFY_URL, Notification, NotificationSettings, Rule
from app.domain.errors import InvalidSetting

ENABLED_KEY = "notify_enabled"
URL_KEY = "notify_url"
TOPIC_KEY = "notify_topic"
RULES_KEY = "notify_rules"  # règles actives séparées par des virgules ; absent = toutes


def _rules(raw: str | None) -> frozenset[Rule]:
    if raw is None:
        return ALL_RULES
    return frozenset(Rule(name) for name in raw.split(",") if name in Rule._value2member_map_)


class GetNotificationSettings:
    def __init__(self, settings: SettingsRepository) -> None:
        self._settings = settings

    async def run(self) -> NotificationSettings:
        try:
            return NotificationSettings(
                enabled=await self._settings.get(ENABLED_KEY) == "1",
                url=await self._settings.get(URL_KEY) or DEFAULT_NTFY_URL,
                topic=await self._settings.get(TOPIC_KEY) or "",
                rules=_rules(await self._settings.get(RULES_KEY)),
            )
        except ValueError:
            return NotificationSettings()  # réglage illisible : désactivé plutôt que d'empêcher la page de s'ouvrir


class SetNotificationSettings:
    """Enregistre les réglages d'un bloc ; invalides (adresse, sujet manquant) : refusés sans rien modifier."""

    def __init__(self, settings: SettingsRepository, writer_lock: asyncio.Lock) -> None:
        self._settings = settings
        self._lock = writer_lock

    async def run(self, *, enabled: bool, url: str, topic: str, rules: Iterable[Rule]) -> NotificationSettings:
        try:
            new = NotificationSettings(enabled=enabled, url=url, topic=topic, rules=frozenset(rules))
        except ValueError as exc:
            raise InvalidSetting(str(exc)) from None
        async with self._lock:
            await self._settings.put(ENABLED_KEY, "1" if new.enabled else "0")
            await self._settings.put(URL_KEY, new.url)
            await self._settings.put(TOPIC_KEY, new.topic or None)
            await self._settings.put(RULES_KEY, ",".join(sorted(r.value for r in new.rules)))
        return new


class SendTestNotification:
    """Notification d'essai au serveur et au sujet enregistrés (même si les notifications sont désactivées)."""

    def __init__(self, settings: GetNotificationSettings, notifier: Notifier) -> None:
        self._settings = settings
        self._notifier = notifier

    async def run(self) -> None:
        current = await self._settings.run()
        if not current.topic:
            raise InvalidSetting("enregistrez d'abord un sujet")
        await self._notifier.send(
            current.target,
            Notification(
                "Notification d'essai",
                "Si vous lisez ceci, les notifications du tableau de bord arrivent bien.",
                tags=("bell",),
            ),
        )
