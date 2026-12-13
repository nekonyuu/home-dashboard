"""Adaptateur de persistance SQLite (aiosqlite)."""

from app.adapters.outbound.sqlite.connection import Database, StorageNotWritable, migrate
from app.adapters.outbound.sqlite.repositories import (
    SqliteAssignmentRepository,
    SqliteCatalogueStore,
    SqliteEnergyRepository,
    SqliteEquipmentRepository,
    SqliteGapRepository,
    SqliteMeasurementRepository,
    SqlitePollLogRepository,
    SqliteTokenStore,
)
from app.adapters.outbound.sqlite.system import SqliteBackupService, SqliteStorageStats

__all__ = [
    "Database",
    "SqliteAssignmentRepository",
    "SqliteBackupService",
    "SqliteCatalogueStore",
    "SqliteEnergyRepository",
    "SqliteEquipmentRepository",
    "SqliteGapRepository",
    "SqliteMeasurementRepository",
    "SqlitePollLogRepository",
    "SqliteStorageStats",
    "SqliteTokenStore",
    "StorageNotWritable",
    "migrate",
]
