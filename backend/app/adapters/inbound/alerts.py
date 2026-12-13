"""Boucle d'évaluation des alertes : toutes les minutes, indépendante de la collecte.

Elle ne lit que la base, donc elle voit aussi une collecte arrêtée (identifiants refusés). Une erreur ne la tue jamais.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import Awaitable, Callable

from app.application.usecases.alerts import EvaluateAlerts

log = logging.getLogger(__name__)

INTERVAL_SECONDS = 60


class AlertLoop:
    def __init__(
        self,
        evaluate: EvaluateAlerts,
        *,
        interval: float = INTERVAL_SECONDS,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self._evaluate = evaluate
        self._interval = interval
        self._sleep = sleep
        self._task: asyncio.Task[None] | None = None

    def start(self) -> asyncio.Task[None]:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._run(), name="alert-loop")
        return self._task

    async def stop(self) -> None:
        if self._task is None:
            return
        self._task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await self._task
        self._task = None

    async def _run(self) -> None:
        while True:
            try:
                await self._evaluate.run()
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("Évaluation des alertes en échec")
            await self._sleep(self._interval)
