from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import ConfigError, Settings
from app.main import create_app

ENV = {"COZYTOUCH_USERNAME": "user@example.invalid", "COZYTOUCH_PASSWORD": "secret"}


def test_defaults():
    s = Settings.from_env(ENV)
    assert (s.poll_interval, s.db_path, s.backup_keep, s.retention_days_raw) == (300, Path("/data/pac.db"), 14, 0)


def test_off_peak_hours():
    assert Settings.from_env(ENV).off_peak_hours == ((98, 398), (848, 1028))
    assert Settings.from_env({**ENV, "OFF_PEAK_HOURS": ""}).off_peak_hours == ((98, 398), (848, 1028))
    assert Settings.from_env({**ENV, "OFF_PEAK_HOURS": " 22:00-06:00 "}).off_peak_hours == ((1320, 360),)
    assert Settings.from_env({**ENV, "OFF_PEAK_HOURS": "off"}).off_peak_hours == ()


def test_secrets_are_not_in_repr():
    assert "secret" not in repr(Settings.from_env(ENV)) and "user@" not in repr(Settings.from_env(ENV))


@pytest.mark.parametrize(
    "override",
    [
        {"COZYTOUCH_PASSWORD": ""},
        {"POLL_INTERVAL_SECONDS": "59"},
        {"POLL_INTERVAL_SECONDS": "abc"},
        {"BACKUP_KEEP": "0"},
        {"RETENTION_DAYS_RAW": "-1"},
        {"LOG_LEVEL": "LOUD"},
        {"OFF_PEAK_HOURS": "1h38-6h38"},
        {"OFF_PEAK_HOURS": "25:00-06:00"},
        {"OFF_PEAK_HOURS": "06:00-06:00"},
    ],
)
def test_invalid_config(override):
    with pytest.raises(ConfigError):
        Settings.from_env({**ENV, **override})


def test_lifespan_builds_and_closes_without_network(tmp_path):
    settings = Settings.from_env({**ENV, "DB_PATH": str(tmp_path / "pac.db"), "BACKUP_DIR": str(tmp_path / "b")})
    app = create_app(settings, start_scheduler=False)
    with TestClient(app) as client:
        container = client.app.state.container
        assert container.semantics.equipment
        assert client.get("/api/health").status_code == 200
    assert (tmp_path / "pac.db").exists()
    assert container.session.closed


def test_netatmo_is_optional_and_secrets_stay_out_of_repr():
    assert not Settings.from_env(ENV).netatmo_enabled
    s = Settings.from_env(
        {**ENV, "NETATMO_CLIENT_ID": "cid-123", "NETATMO_CLIENT_SECRET": "sec-456", "NETATMO_REFRESH_TOKEN": "a|b"}
    )
    assert s.netatmo_enabled and s.netatmo_refresh_token == "a|b" and s.netatmo_history_days == 30
    assert not any(x in repr(s) for x in ("cid-123", "sec-456", "a|b"))


@pytest.mark.parametrize(
    "override",
    [
        {"NETATMO_CLIENT_ID": "cid"},
        {"NETATMO_CLIENT_SECRET": "secret"},
        {"NETATMO_CLIENT_ID": "cid", "NETATMO_CLIENT_SECRET": "s", "NETATMO_HISTORY_DAYS": "0"},
        {"NETATMO_CLIENT_ID": "cid", "NETATMO_CLIENT_SECRET": "s", "NETATMO_HISTORY_DAYS": "400"},
    ],
)
def test_invalid_netatmo_config(override):
    with pytest.raises(ConfigError):
        Settings.from_env({**ENV, **override})


def test_lifespan_wires_netatmo_without_network(tmp_path):
    env = {
        **ENV,
        "DB_PATH": str(tmp_path / "pac.db"),
        "BACKUP_DIR": str(tmp_path / "b"),
        "NETATMO_CLIENT_ID": "cid",
        "NETATMO_CLIENT_SECRET": "secret",
    }
    app = create_app(Settings.from_env(env), start_scheduler=False)
    with TestClient(app) as client:
        assert client.get("/api/health").status_code == 200
        assert app.state.container.backfill is not None


def test_meross_is_optional_and_secrets_stay_out_of_repr():
    assert not Settings.from_env(ENV).meross_enabled
    s = Settings.from_env({**ENV, "MEROSS_EMAIL": "me@example.invalid", "MEROSS_PASSWORD": "pw-789"})
    assert s.meross_enabled and s.meross_region == "eu"
    assert not any(x in repr(s) for x in ("me@example.invalid", "pw-789"))
    assert (
        Settings.from_env({**ENV, "MEROSS_EMAIL": "a", "MEROSS_PASSWORD": "b", "MEROSS_REGION": "US"}).meross_region
        == "us"
    )


@pytest.mark.parametrize(
    "override",
    [
        {"MEROSS_EMAIL": "me@example.invalid"},
        {"MEROSS_PASSWORD": "pw"},
        {"MEROSS_EMAIL": "a", "MEROSS_PASSWORD": "b", "MEROSS_REGION": "mars"},
    ],
)
def test_invalid_meross_config(override):
    with pytest.raises(ConfigError):
        Settings.from_env({**ENV, **override})


def test_lifespan_wires_meross_without_network(tmp_path):
    env = {
        **ENV,
        "DB_PATH": str(tmp_path / "pac.db"),
        "BACKUP_DIR": str(tmp_path / "b"),
        "MEROSS_EMAIL": "me@example.invalid",
        "MEROSS_PASSWORD": "pw",
    }
    app = create_app(Settings.from_env(env), start_scheduler=False)
    with TestClient(app) as client:
        assert client.get("/api/health").status_code == 200
        assert app.state.container.backfill is not None


def test_meteofrance_is_enabled_by_the_token_alone_and_it_does_not_leak_in_repr():
    assert not Settings.from_env(ENV).meteofrance_enabled
    s = Settings.from_env({**ENV, "METEOFRANCE_TOKEN": "tok-789"})
    assert s.meteofrance_enabled and "tok-789" not in repr(s)
    assert not hasattr(s, "meteofrance_lat")  # le lieu se choisit dans les Réglages, plus par variable d'environnement


def test_lifespan_wires_forecast_only_when_configured(tmp_path):
    base = {**ENV, "DB_PATH": str(tmp_path / "pac.db"), "BACKUP_DIR": str(tmp_path / "b")}
    with TestClient(create_app(Settings.from_env(base), start_scheduler=False)) as client:
        assert client.app.state.container.get_forecast is None
        assert client.get("/api/forecast").status_code == 404
        assert client.get("/api/settings/home-place").json() == {"enabled": False, "label": None}
    configured = {**base, "DB_PATH": str(tmp_path / "pac2.db"), "METEOFRANCE_TOKEN": "t"}
    with TestClient(create_app(Settings.from_env(configured), start_scheduler=False)) as client:
        assert client.app.state.container.get_forecast is not None
        assert client.get("/api/settings/home-place").json() == {"enabled": True, "label": None}
        assert client.get("/api/forecast").json()["place_known"] is False  # aucun lieu choisi : rien à prévoir
        client.put("/api/settings/home-place", json={"latitude": 48.0, "longitude": 2.0, "label": "Ici"})
        assert client.get("/api/settings/home-place").json() == {"enabled": True, "label": "Ici"}
