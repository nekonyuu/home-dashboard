"""Port sortant : secret de renouvellement qui change à chaque usage (refresh token OAuth tournant)."""

from __future__ import annotations

from typing import Protocol


class TokenStore(Protocol):
    async def load(self, provider: str) -> str | None:
        """Dernier jeton enregistré pour ``provider``, ``None`` s'il n'y en a pas."""
        ...

    async def save(self, provider: str, token: str) -> None:
        """Remplace le jeton de ``provider``. Doit être durable avant de rendre la main : l'ancien est invalidé."""
        ...
