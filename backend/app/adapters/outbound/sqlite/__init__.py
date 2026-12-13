"""Adaptateur de persistance SQLite (aiosqlite)."""

from app.adapters.outbound.sqlite.connection import Database, StorageNotWritable, migrate
from app.adapters.outbound.sqlite.repositories import (
    SqliteAlertStateRepository,
    SqliteAssignmentRepository,
    SqliteCatalogueStore,
    SqliteEnergyRepository,
    SqliteEquipmentRepository,
    SqliteGapRepository,
    SqliteMeasurementRepository,
    SqlitePollLogRepository,
    SqliteSettingsRepository,
    SqliteTokenStore,
)
from app.adapters.outbound.sqlite.system import SqliteBackupService, SqliteStorageStats

__all__ = [
    "Database",
    "SqliteAlertStateRepository",
    "SqliteAssignmentRepository",
    "SqliteBackupService",
    "SqliteCatalogueStore",
    "SqliteEnergyRepository",
    "SqliteEquipmentRepository",
    "SqliteGapRepository",
    "SqliteMeasurementRepository",
    "SqlitePollLogRepository",
    "SqliteSettingsRepository",
    "SqliteStorageStats",
    "SqliteTokenStore",
    "StorageNotWritable",
    "migrate",
]
