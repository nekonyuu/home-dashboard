"""Configuration par variables d'environnement (PLAN.md §6)."""

from __future__ import annotations

import os
import uuid
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path

MIN_POLL_INTERVAL = 60
# plages d'heures creuses de l'installation (heure de Paris) ; OFF_PEAK_HOURS les remplace, « off » désactive
DEFAULT_OFF_PEAK_HOURS = "01:38-06:38,14:08-17:08"


class ConfigError(ValueError):
    pass


@dataclass(frozen=True, slots=True)
class Settings:
    username: str = field(repr=False)
    password: str = field(repr=False)
    poll_interval: int = 300
    db_path: Path = Path("/data/pac.db")
    backup_dir: Path = Path("/data/backup")
    backup_keep: int = 14
    retention_days_raw: int = 0
    static_dir: Path = Path("/app/static")
    log_level: str = "INFO"
    thinq_pat: str | None = field(default=None, repr=False)
    thinq_country: str = "FR"
    thinq_client_id: str = field(default="", repr=False)
    thinq_region: str = "eic"
    netatmo_client_id: str = field(default="", repr=False)
    netatmo_client_secret: str = field(default="", repr=False)
    netatmo_refresh_token: str | None = field(default=None, repr=False)
    netatmo_history_days: int = 30
    meross_email: str = field(default="", repr=False)
    meross_password: str = field(default="", repr=False)
    meross_region: str = "eu"
    meteofrance_token: str = field(default="", repr=False)
    off_peak_hours: tuple[tuple[int, int], ...] = ()

    @property
    def thinq_enabled(self) -> bool:
        return self.thinq_pat is not None

    @property
    def netatmo_enabled(self) -> bool:
        return bool(self.netatmo_client_id and self.netatmo_client_secret)

    @property
    def meross_enabled(self) -> bool:
        return bool(self.meross_email and self.meross_password)

    @property
    def meteofrance_enabled(self) -> bool:
        return bool(self.meteofrance_token)

    @classmethod
    def from_env(cls, env: Mapping[str, str] = os.environ) -> Settings:
        username = env.get("COZYTOUCH_USERNAME", "").strip()
        password = env.get("COZYTOUCH_PASSWORD", "")
        if not username or not password:
            raise ConfigError("COZYTOUCH_USERNAME et COZYTOUCH_PASSWORD sont requis")
        poll = _int(env, "POLL_INTERVAL_SECONDS", 300)
        if poll < MIN_POLL_INTERVAL:
            raise ConfigError(f"POLL_INTERVAL_SECONDS doit valoir au moins {MIN_POLL_INTERVAL}")
        keep = _int(env, "BACKUP_KEEP", 14)
        retention = _int(env, "RETENTION_DAYS_RAW", 0)
        if keep < 1 or retention < 0:
            raise ConfigError("BACKUP_KEEP >= 1 et RETENTION_DAYS_RAW >= 0 attendus")
        level = env.get("LOG_LEVEL", "INFO").upper()
        if level not in ("DEBUG", "INFO", "WARNING", "ERROR"):
            raise ConfigError("LOG_LEVEL invalide")
        thinq_pat = env.get("THINQ_PAT", "").strip() or None
        thinq_client_id = env.get("THINQ_CLIENT_ID", "").strip()
        thinq_region = env.get("THINQ_REGION", "eic").strip().lower()
        if thinq_pat:
            try:
                uuid.UUID(thinq_client_id)
            except ValueError:
                raise ConfigError("THINQ_CLIENT_ID (uuid) est requis avec THINQ_PAT") from None
            if thinq_region not in ("kic", "aic", "eic"):
                raise ConfigError("THINQ_REGION doit valoir kic, aic ou eic")
        netatmo_id = env.get("NETATMO_CLIENT_ID", "").strip()
        netatmo_secret = env.get("NETATMO_CLIENT_SECRET", "").strip()
        if bool(netatmo_id) != bool(netatmo_secret):
            raise ConfigError("NETATMO_CLIENT_ID et NETATMO_CLIENT_SECRET vont ensemble")
        netatmo_days = _int(env, "NETATMO_HISTORY_DAYS", 30)
        if not 1 <= netatmo_days <= 365:
            raise ConfigError("NETATMO_HISTORY_DAYS doit être compris entre 1 et 365")
        meross_email = env.get("MEROSS_EMAIL", "").strip()
        meross_password = env.get("MEROSS_PASSWORD", "")
        if bool(meross_email) != bool(meross_password):
            raise ConfigError("MEROSS_EMAIL et MEROSS_PASSWORD vont ensemble")
        meross_region = env.get("MEROSS_REGION", "eu").strip().lower() or "eu"
        if meross_region not in ("eu", "us", "ap"):
            raise ConfigError("MEROSS_REGION doit valoir eu, us ou ap")
        meteofrance_token = env.get("METEOFRANCE_TOKEN", "").strip()
        return cls(
            username=username,
            password=password,
            poll_interval=poll,
            db_path=Path(env.get("DB_PATH", "/data/pac.db")),
            backup_dir=Path(env.get("BACKUP_DIR", "/data/backup")),
            backup_keep=keep,
            retention_days_raw=retention,
            static_dir=Path(env.get("STATIC_DIR", "/app/static")),
            log_level=level,
            thinq_pat=thinq_pat,
            thinq_country=env.get("THINQ_COUNTRY", "FR").strip().upper() or "FR",
            thinq_client_id=thinq_client_id,
            thinq_region=thinq_region,
            netatmo_client_id=netatmo_id,
            netatmo_client_secret=netatmo_secret,
            netatmo_refresh_token=env.get("NETATMO_REFRESH_TOKEN", "").strip() or None,
            netatmo_history_days=netatmo_days,
            meross_email=meross_email,
            meross_password=meross_password,
            meross_region=meross_region,
            meteofrance_token=meteofrance_token,
            off_peak_hours=parse_hour_ranges(env.get("OFF_PEAK_HOURS", "").strip() or DEFAULT_OFF_PEAK_HOURS),
        )


def parse_hour_ranges(raw: str) -> tuple[tuple[int, int], ...]:
    """``"01:38-06:38,14:08-17:08"`` -> ((98, 398), (848, 1028)) en minutes depuis minuit (heure de Paris)."""
    if raw.strip().lower() == "off":
        return ()
    out = []
    for part in filter(None, (p.strip() for p in raw.split(","))):
        try:
            a, b = (_minute(x) for x in part.split("-"))
        except ValueError:
            raise ConfigError(f"OFF_PEAK_HOURS : plage invalide « {part} » (attendu HH:MM-HH:MM)") from None
        if a == b:
            raise ConfigError(f"OFF_PEAK_HOURS : plage vide « {part} »")
        out.append((a, b))
    return tuple(out)


def _minute(text: str) -> int:
    h, m = text.strip().split(":")
    if len(m) != 2 or not (0 <= int(h) < 24 and 0 <= int(m) < 60):
        raise ValueError(text)
    return int(h) * 60 + int(m)


def _int(env: Mapping[str, str], name: str, default: int) -> int:
    raw = env.get(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return int(raw)
    except ValueError:
        raise ConfigError(f"{name} doit être un entier") from None
