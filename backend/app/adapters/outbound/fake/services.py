"""Gateway, historique et services techniques factices, pilotables par les tests."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import UTC, date, datetime

from app.application.ports.history import HistoryCapabilities
from app.application.ports.metrics import MetricInfo
from app.domain.forecast import DaysOutlook, FoundPlace, Place, RainOutlook
from app.domain.model import Equipment
from app.domain.values import EnergyDay, EquipmentId, Instant, Measurement, MetricKey


class FakeEquipmentGateway:
    def __init__(self, equipment: Sequence[Equipment] = (), measurements: Sequence[Measurement] = ()) -> None:
        self.equipment: list[Equipment] = list(equipment)
        self.measurements: list[Measurement] = list(measurements)
        self.available: dict[EquipmentId, bool] = {e.id: e.available for e in self.equipment if e.available is not None}
        self.fail_with: Exception | None = None
        self.calls = 0

    def _check(self) -> None:
        if self.fail_with is not None:
            raise self.fail_with

    async def list_equipment(self) -> list[Equipment]:
        self._check()
        return list(self.equipment)

    async def read_measurements(self, equipment_ids: list[EquipmentId] | None = None) -> list[Measurement]:
        self.calls += 1
        self._check()
        if equipment_ids is None:
            return list(self.measurements)
        wanted = set(equipment_ids)
        return [m for m in self.measurements if m.equipment_id in wanted]

    async def availability(self) -> dict[EquipmentId, bool]:
        self._check()
        return dict(self.available)


class FakeHistorySource:
    def __init__(self, days: Sequence[EnergyDay] = (), max_days: int = 32, enabled: bool = True) -> None:
        self.days: list[EnergyDay] = list(days)
        self.max_days = max_days
        self.enabled = enabled
        self.requests: list[tuple[date, date]] = []
        self.fail_with: Exception | None = None

    def capabilities(self) -> HistoryCapabilities:
        return HistoryCapabilities(energy_daily=self.enabled, max_days=self.max_days)

    async def fetch_energy_days(self, since: date, until: date) -> list[EnergyDay]:
        self.requests.append((since, until))
        if self.fail_with is not None:
            raise self.fail_with
        return [d for d in self.days if since <= d.day <= until]


class NullHistorySource:
    """Fournisseur sans historique."""

    def capabilities(self) -> HistoryCapabilities:
        return HistoryCapabilities()

    async def fetch_energy_days(self, since: date, until: date) -> list[EnergyDay]:
        return []


class FakeBackupService:
    def __init__(self) -> None:
        self.snapshots: list[str] = []

    async def snapshot(self, now: Instant) -> str:
        name = f"pac-{datetime.fromtimestamp(now.epoch, UTC).date().isoformat()}.db"
        self.snapshots.append(name)
        return name


class FakeStorageStats:
    def __init__(self, size: int = 0) -> None:
        self.size = size

    async def size_bytes(self) -> int:
        return self.size


class FakeMetricCatalog:
    def __init__(self, infos: Sequence[MetricInfo] = ()) -> None:
        self.infos = list(infos)

    async def describe(self) -> list[MetricInfo]:
        return list(self.infos)


class InMemoryTokenStore:
    def __init__(self, tokens: dict[str, str] | None = None) -> None:
        self.tokens: dict[str, str] = dict(tokens or {})
        self.saves: list[tuple[str, str]] = []

    async def load(self, provider: str) -> str | None:
        return self.tokens.get(provider)

    async def save(self, provider: str, token: str) -> None:
        self.tokens[provider] = token
        self.saves.append((provider, token))


class FakeMeasurementHistory:
    """Historique de mesures du fournisseur : points connus par équipement, appels journalisés."""

    def __init__(self, points: Sequence[Measurement] = (), reference: MetricKey | None = None, max_days: int = 30):
        self.points: list[Measurement] = list(points)
        self.reference = reference or MetricKey("temperature")
        self._max_days = max_days
        self.requests: list[tuple[EquipmentId, Instant, Instant]] = []
        self.fail_with: Exception | None = None

    @property
    def max_days(self) -> int:
        return self._max_days

    async def series(self) -> list[tuple[EquipmentId, MetricKey]]:
        return [(eid, self.reference) for eid in dict.fromkeys(p.equipment_id for p in self.points)]

    async def fetch_measurements(self, equipment_id: EquipmentId, since: Instant, until: Instant) -> list[Measurement]:
        self.requests.append((equipment_id, since, until))
        if self.fail_with is not None:
            raise self.fail_with
        return [p for p in self.points if p.equipment_id == equipment_id and since < p.instant < until]


class FakeForecastSource:
    """Prévisions en mémoire : ``fail_with`` fait échouer les deux appels, ``calls`` compte les appels."""

    def __init__(self, rain: RainOutlook | None = None, days: DaysOutlook | None = None) -> None:
        self.rain_outlook = rain
        self.days_outlook = days or DaysOutlook(Instant(0), ())
        self.fail_with: Exception | None = None
        self.calls = {"rain": 0, "days": 0}
        self.places: list[Place] = []  # lieu demandé à chaque appel

    async def rain(self, place: Place) -> RainOutlook | None:
        self.calls["rain"] += 1
        self.places.append(place)
        if self.fail_with is not None:
            raise self.fail_with
        return self.rain_outlook

    async def days(self, count: int, place: Place) -> DaysOutlook:
        self.calls["days"] += 1
        self.places.append(place)
        if self.fail_with is not None:
            raise self.fail_with
        return DaysOutlook(
            self.days_outlook.updated_at, self.days_outlook.days[:count], self.days_outlook.hours
        )  # sert la liste telle quelle


class FakePlaceFinder:
    """Annuaire en mémoire : ``communes`` par code postal ; ``at`` rend la commune à moins de 0,1° de la position."""

    def __init__(
        self, communes: dict[str, list[FoundPlace]] | None = None, addresses: list[FoundPlace] | None = None
    ) -> None:
        self.communes = communes or {}
        self.addresses = addresses or []
        self.fail_with: Exception | None = None

    async def by_postal_code(self, postal_code: str) -> list[FoundPlace]:
        if self.fail_with is not None:
            raise self.fail_with
        return list(self.communes.get(postal_code, []))

    async def by_address(self, query: str) -> list[FoundPlace]:
        if self.fail_with is not None:
            raise self.fail_with
        words = query.casefold().split()
        return [f for f in self.addresses if all(w in (f.address or "").casefold() for w in words)]

    async def at(self, place: Place) -> FoundPlace | None:
        if self.fail_with is not None:
            raise self.fail_with
        for found in (f for group in self.communes.values() for f in group):
            if abs(found.place.latitude - place.latitude) < 0.1 and abs(found.place.longitude - place.longitude) < 0.1:
                return found
        return None
