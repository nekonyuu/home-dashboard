"""Port sortant : prévisions météo d'un lieu."""

from __future__ import annotations

from typing import Protocol

from app.domain.forecast import DaysOutlook, FoundPlace, Place, RainOutlook


class ForecastSource(Protocol):
    """Lève uniquement des ``app.domain.errors.ProviderError``."""

    async def rain(self, place: Place) -> RainOutlook | None:
        """Pluie dans l'heure ; ``None`` si le fournisseur ne la calcule pas pour ce lieu."""
        ...

    async def days(self, count: int, place: Place) -> DaysOutlook:
        """Les ``count`` prochains jours, aujourd'hui compris (moins si le fournisseur en publie moins)."""
        ...


class PlaceFinder(Protocol):
    """Trouve des communes et des adresses (annuaires officiels). Lève uniquement des ``ProviderError``."""

    async def by_postal_code(self, postal_code: str) -> list[FoundPlace]:
        """Communes d'un code postal (plusieurs possibles), vide si le code n'existe pas."""
        ...

    async def by_address(self, query: str) -> list[FoundPlace]:
        """Adresses qui ressemblent à la saisie, la plus probable d'abord ; vide si aucune."""
        ...

    async def at(self, place: Place) -> FoundPlace | None:
        """Commune qui contient ce point ; ``None`` hors du territoire couvert."""
        ...
