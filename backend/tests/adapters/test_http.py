"""API HTTP sur les doublures en mémoire (aucun réseau)."""

from __future__ import annotations

import asyncio
from datetime import date
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.adapters.inbound.http import HttpApi, mount_spa, router
from app.adapters.outbound.fake import (
    FakeMetricCatalog,
    FakeStorageStats,
    InMemoryAssignmentRepository,
    InMemoryEnergyRepository,
    InMemoryEquipmentRepository,
    InMemoryGapRepository,
    InMemoryMeasurementRepository,
    InMemoryPollLogRepository,
    InMemorySettingsRepository,
)
from app.adapters.outbound.system import FixedClock
from app.application.ports import MetricInfo
from app.application.usecases.assignments import GetAssignments, SetAssignment
from app.application.usecases.plug_energy import GetPlugEnergy
from app.application.usecases.prices import GetTariffPrices, SetTariffPrices
from app.application.usecases.queries import (
    CycleSources,
    GetCycles,
    GetEnergy,
    GetEquipment,
    GetGaps,
    GetHealth,
    GetLatest,
    GetMetrics,
    GetPower,
    GetSchedule,
    GetSeries,
    GetTariffSplit,
    PowerSource,
)
from app.domain.model import Equipment, Gap, GapCause
from app.domain.services import GapDetector, TimeWindow
from app.domain.values import (
    EnergyDay,
    EquipmentId,
    ErrorKind,
    Instant,
    Measurement,
    MeasurementValue,
    MetricKey,
    PollOutcome,
    Tariff,
    ValueType,
)
from tests.builders import COUNTER, DHW, TEMP, m, paris

INTERVAL = 300
NOW = paris(2026, 10, 18, 12)
MODE = MetricKey("dhw_mode")
STATUS = MetricKey("dhw_status")
ROOM = EquipmentId("room_1")


class World:
    def __init__(self) -> None:
        self.clock = FixedClock(NOW)
        self.equipment = InMemoryEquipmentRepository()
        self.measurements = InMemoryMeasurementRepository()
        self.gaps = InMemoryGapRepository()
        self.poll_log = InMemoryPollLogRepository()
        self.energy = InMemoryEnergyRepository()
        self.assignments = InMemoryAssignmentRepository()
        self.user_settings = InMemorySettingsRepository()
        self.catalog = FakeMetricCatalog(
            [
                MetricInfo(DHW, TEMP, "Température ECS", "°C"),
                MetricInfo(DHW, COUNTER, "Énergie ECS", "Wh", cumulative=True),
                MetricInfo(DHW, MODE, "Mode", None, enum={0: "Chauffage", 1: "Veille"}),
                MetricInfo(ROOM, MetricKey("setpoint_mode"), "Mode de consigne", None, enum={0: "BASIC", 1: "PROG"}),
            ]
        )
        self.state = SimpleNamespace(
            running=True, stopped_reason=None, consecutive_failures=0, next_delay_seconds=290.5
        )
        detector = GapDetector(INTERVAL)
        self.api = HttpApi(
            get_health=GetHealth(
                poll_log=self.poll_log,
                gaps=self.gaps,
                equipment=self.equipment,
                storage=FakeStorageStats(4096),
                clock=self.clock,
                gap_detector=detector,
                poll_interval=INTERVAL,
            ),
            get_equipment=GetEquipment(self.equipment),
            get_latest=GetLatest(self.measurements, self.clock),
            get_series=GetSeries(
                measurements=self.measurements,
                gaps=self.gaps,
                poll_log=self.poll_log,
                clock=self.clock,
                gap_detector=detector,
                cumulative_metrics=[COUNTER],
            ),
            get_gaps=GetGaps(self.gaps, self.poll_log, self.clock, detector),
            get_energy=GetEnergy(self.energy),
            get_cycles=GetCycles(
                sources=CycleSources(status=(DHW, STATUS), temperature=(DHW, TEMP), energy=(DHW, COUNTER)),
                measurements=self.measurements,
                gaps=self.gaps,
                poll_log=self.poll_log,
                clock=self.clock,
                gap_detector=detector,
            ),
            get_tariff_split=GetTariffSplit(
                source=(DHW, COUNTER),
                off_peak=[TimeWindow(98, 398), TimeWindow(848, 1028)],
                measurements=self.measurements,
                clock=self.clock,
            ),
            get_power=GetPower(
                sources=[PowerSource("dhw", "Eau chaude", DHW, COUNTER)],
                measurements=self.measurements,
                clock=self.clock,
            ),
            get_metrics=GetMetrics(self.catalog),
            get_schedule=GetSchedule(self.measurements, self.clock, ROOM),
            get_assignments=GetAssignments(self.assignments),
            set_assignment=SetAssignment(self.equipment, self.assignments, asyncio.Lock()),
            get_prices=GetTariffPrices(self.user_settings),
            set_prices=SetTariffPrices(self.user_settings, asyncio.Lock()),
            get_plug_energy=GetPlugEnergy(
                equipment=self.equipment,
                measurements=self.measurements,
                off_peak=[TimeWindow(60, 360)],
                clock=self.clock,
            ),
            scheduler_state=lambda: self.state,
            clock=self.clock,
        )

    def app(self) -> FastAPI:
        app = FastAPI()
        app.include_router(router)
        app.state.api = self.api
        return app


def run(coro):
    return asyncio.run(coro)


@pytest.fixture
def world() -> World:
    w = World()
    run(
        w.equipment.upsert(
            [
                Equipment(
                    DHW,
                    "Ballon ECS",
                    "dhw",
                    available=True,
                    first_seen=NOW,
                    last_seen=NOW,
                    provider_ref={"deviceId": 4242, "x": "s"},
                )
            ]
        )
    )
    return w


@pytest.fixture
def client(world: World):
    return TestClient(world.app())


def test_health_ok_even_when_stale_with_ongoing_gap(world, client):
    last = Instant(NOW.epoch - 3600)
    run(world.poll_log.add(PollOutcome.success(last, 10, 3)))
    run(world.poll_log.add(PollOutcome.failure(Instant(NOW.epoch - 600), 10, ErrorKind.UNAVAILABLE, "HTTP 503")))
    world.state.consecutive_failures = 2
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["poller"] == {
        "running": True,
        "stale": True,
        "stopped_reason": None,
        "last_success": last.epoch,
        "consecutive_failures": 2,
        "next_poll_in_seconds": 290.5,
    }
    assert body["errors"]["counts"] == {"unavailable": 1}
    assert body["errors"]["last"]["unavailable"] == {"at": NOW.epoch - 600, "message": "HTTP 503"}
    assert body["equipment"] == [{"id": "dhw_0", "available": True}]
    assert body["db_size_bytes"] == 4096
    assert [g["ongoing"] for g in body["recent_gaps"]] == [True]
    assert set(body["recent_gaps"][0]) == {"start", "end", "duration_seconds", "cause", "recovered", "ongoing"}


def test_health_without_any_poll(client):
    body = client.get("/api/health").json()
    assert body["poller"]["stale"] is True and body["poller"]["last_success"] is None


def test_equipment_with_metrics_and_no_provider_ref(client):
    r = client.get("/api/equipment")
    assert r.status_code == 200
    (eq,) = r.json()
    assert (eq["id"], eq["label"], eq["kind"], eq["available"], eq["last_seen"]) == (
        "dhw_0",
        "Ballon ECS",
        "dhw",
        True,
        NOW.epoch,
    )
    assert eq["first_seen"] == NOW.epoch
    by_key = {x["key"]: x for x in eq["metrics"]}
    assert by_key["dhw_mode"]["enum"] == {"0": "Chauffage", "1": "Veille"}
    assert by_key["energy_dhw_cumulative"]["cumulative"] is True
    assert by_key["dhw_temperature"] == {
        "key": "dhw_temperature",
        "label": "Température ECS",
        "unit": "°C",
        "cumulative": False,
        "enum": {},
    }
    assert "4242" not in r.text and "provider" not in r.text and "deviceId" not in r.text


def _put(world: World, *items: Measurement) -> None:
    run(world.measurements.append(list(items)))


def _mv(key, value: MeasurementValue, t: int = NOW.epoch - 120) -> Measurement:
    return Measurement(DHW, key, Instant(t), value, "1", Instant(t + 5))


def test_latest_typing_display_and_age(world, client):
    _put(
        world,
        _mv(TEMP, MeasurementValue.of_number(51.5, "°C")),
        _mv(MODE, MeasurementValue.of_number(0)),
        _mv(MetricKey("flag"), MeasurementValue.of_bool(True)),
        _mv(MetricKey("name"), MeasurementValue.of_text("abc")),
        _mv(MetricKey("blob"), MeasurementValue.of_json({"a": [1, 2]})),
        _mv(MetricKey("nothing"), MeasurementValue.absent()),
        _mv(MetricKey("day"), MeasurementValue(ValueType.DATE, number=20000.0)),
    )
    rows = {x["metric"]: x for x in client.get("/api/latest").json()}
    assert rows["dhw_temperature"]["value"] == 51.5 and rows["dhw_temperature"]["value_type"] == "FLOAT"
    assert rows["dhw_temperature"]["unit"] == "°C" and rows["dhw_temperature"]["label"] == "Température ECS"
    assert rows["dhw_temperature"]["display"] is None
    assert rows["dhw_temperature"]["age_seconds"] == 120
    assert rows["dhw_temperature"]["at"] == NOW.epoch - 120 and rows["dhw_temperature"]["polled_at"] == NOW.epoch - 115
    assert rows["dhw_mode"]["value"] == 0 and isinstance(rows["dhw_mode"]["value"], int)
    assert rows["dhw_mode"]["display"] == "Chauffage"
    assert rows["flag"]["value"] is True
    assert rows["name"]["value"] == "abc"
    assert rows["blob"]["value"] == {"a": [1, 2]}
    assert rows["nothing"]["value"] is None
    assert rows["day"]["value"] == 20000.0
    assert rows["name"]["label"] == "name"  # repli sans catalogue


def test_latest_filter_and_bad_id(world, client):
    _put(world, _mv(TEMP, MeasurementValue.of_number(50)))
    assert len(client.get("/api/latest", params={"equipment": "dhw_0"}).json()) == 1
    assert client.get("/api/latest", params={"equipment": "other_1"}).json() == []
    assert client.get("/api/latest", params={"equipment": "Bad Id"}).status_code == 400


def test_series_defaults_and_gaps(world, client):
    _put(world, m(NOW.epoch - 3600, 50.0), m(NOW.epoch - 1800, 52.0))
    run(world.gaps.add(Gap(Instant(NOW.epoch - 7200), Instant(NOW.epoch - 6000), GapCause.DOWNTIME)))
    r = client.get("/api/series", params={"equipment": "dhw_0", "metric": "dhw_temperature"})
    assert r.status_code == 200
    body = r.json()
    assert (body["from"], body["to"], body["bucket"]) == (NOW.epoch - 86400, NOW.epoch, "5m")
    assert (body["label"], body["unit"], body["cumulative"]) == ("Température ECS", "°C", False)
    assert len(body["points"]) == 288
    assert set(body["points"][0]) == {
        "start",
        "end",
        "avg",
        "min",
        "max",
        "last",
        "samples",
        "covered_seconds",
        "delta",
        "delta_spans_gap",
    }
    assert sum(p["samples"] for p in body["points"]) == 2
    assert [(g["cause"], g["ongoing"]) for g in body["gaps"]] == [("downtime", False)]


def test_series_cumulative_flag(client):
    body = client.get("/api/series", params={"equipment": "dhw_0", "metric": "energy_dhw_cumulative"}).json()
    assert body["cumulative"] is True


@pytest.mark.parametrize(
    ("days", "expected"), [(2, "5m"), (3, "1h"), (62, "1h"), (63, "1d")], ids=["2d", "3d", "62d", "63d"]
)
def test_series_bucket_auto(client, days, expected):
    r = client.get(
        "/api/series",
        params={"equipment": "dhw_0", "metric": "dhw_temperature", "from": NOW.epoch - days * 86400, "to": NOW.epoch},
    )
    assert r.status_code == 200 and r.json()["bucket"] == expected


@pytest.mark.parametrize(
    "params",
    [
        {"bucket": "2h"},
        {"from": 100, "to": 100},
        {"from": 200, "to": 100},
        {"from": "abc"},
        {"equipment": "Bad Id"},
        {"metric": "9bad"},
        {"bucket": "5m", "from": 0, "to": 8 * 86400},
        {"bucket": "1h", "from": 0, "to": 401 * 86400},
        {"bucket": "1d", "from": 0, "to": 3661 * 86400},
    ],
)
def test_series_validation(client, params):
    q = {"equipment": "dhw_0", "metric": "dhw_temperature", **params}
    r = client.get("/api/series", params=q)
    assert r.status_code == 400
    assert isinstance(r.json()["detail"], str)


def test_series_max_range_accepted(client):
    q = {"equipment": "dhw_0", "metric": "dhw_temperature", "bucket": "5m", "from": 0, "to": 7 * 86400}
    assert client.get("/api/series", params=q).status_code == 200


def test_gaps_default_window_and_ongoing(world, client):
    run(world.gaps.add(Gap(Instant(NOW.epoch - 3 * 86400), Instant(NOW.epoch - 3 * 86400 + 900), GapCause.DOWNTIME)))
    run(world.gaps.add(Gap(Instant(NOW.epoch - 20 * 86400), Instant(NOW.epoch - 20 * 86400 + 900), GapCause.UNKNOWN)))
    run(world.poll_log.add(PollOutcome.success(Instant(NOW.epoch - 1200), 10, 1)))
    rows = client.get("/api/gaps").json()
    assert [g["ongoing"] for g in rows] == [False, True]
    assert rows[0]["duration_seconds"] == 900
    assert client.get("/api/gaps", params={"from": 5, "to": 5}).status_code == 400


def test_energy_defaults_and_validation(world, client):
    run(
        world.energy.upsert(
            [
                EnergyDay(
                    date(2026, 10, 17),
                    1,
                    Tariff.PEAK,
                    3.5,
                    0.7,
                ),
                EnergyDay(date(2026, 9, 1), 1, Tariff.OFF_PEAK, 1.0),
            ]
        )
    )
    rows = client.get("/api/energy").json()  # 2026-09-18 -> 2026-10-18 : le 1er septembre est exclu
    assert rows == [{"day": "2026-10-17", "category": 1, "tariff": "peak", "kwh": 3.5, "cost": 0.7}]
    both = client.get("/api/energy", params={"from": "2026-09-01", "to": "2026-10-18"}).json()
    assert [r["cost"] for r in both] == [None, 0.7]
    for bad in ({"from": "2026-10-18", "to": "2026-10-01"}, {"from": "nope"}, {"to": "2026-13-01"}):
        assert client.get("/api/energy", params=bad).status_code == 400
    assert client.get("/api/energy", params={"from": "2010-01-01", "to": "2026-10-18"}).status_code == 400


def test_unknown_api_path_is_json_404(client):
    r = client.get("/api/nope")
    assert r.status_code == 404 and r.json() == {"detail": "Not Found"}


@pytest.fixture
def spa_client(world, tmp_path):
    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("<html>INDEX</html>")
    (static / "assets" / "app.js").write_text("console.log(1)")
    (static / "favicon.svg").write_text("<svg/>")
    (static / "widgets").mkdir()
    (static / "widgets" / "maison-lib.js").write_text("const BASE_URL = 1;")
    (tmp_path / "secret").write_text("TOP SECRET")
    app = world.app()
    mount_spa(app, static)
    return TestClient(app)


def test_spa_fallback_and_assets(spa_client):
    for path in ("/", "/historique", "/a/b/c"):
        r = spa_client.get(path)
        assert r.status_code == 200 and "INDEX" in r.text
    assert spa_client.get("/assets/app.js").text == "console.log(1)"
    assert spa_client.get("/favicon.svg").text == "<svg/>"
    assert spa_client.get("/api/health").json()["status"] == "ok"


def test_spa_serves_the_scriptable_widget_files_not_the_index(spa_client):
    r = spa_client.get("/widgets/maison-lib.js")
    assert r.status_code == 200 and r.text == "const BASE_URL = 1;" and "javascript" in r.headers["content-type"]
    # un fichier absent retombe sur l'index (HTML) : c'est ce que l'installeur détecte et refuse
    assert "INDEX" in spa_client.get("/widgets/absent.js").text


def test_spa_api_404_is_json(spa_client):
    for path in ("/api/nope", "/api"):
        r = spa_client.get(path)
        assert r.status_code == 404 and r.json() == {"detail": "Not Found"}


@pytest.mark.parametrize("path", ["/../secret", "/%2e%2e/secret", "/..%2fsecret", "/assets/../../secret"])
def test_spa_no_path_traversal(spa_client, path):
    r = spa_client.get(path)
    assert "TOP SECRET" not in r.text


def test_spa_missing_dir_does_nothing(world, tmp_path):
    app = world.app()
    mount_spa(app, tmp_path / "absent")
    c = TestClient(app)
    assert c.get("/").status_code == 404
    assert c.get("/api/health").status_code == 200


def test_cycles_from_valve_transitions(world, client):
    t = NOW.epoch - 7200
    run(
        world.measurements.append(
            [
                m(t - 600, 40.0),
                m(t - 600, 1000, key=COUNTER),
                m(t, 1, key=STATUS),
                m(t + 1500, 0, key=STATUS),
                m(t + 1700, 55.0),
                m(t + 1700, 2500, key=COUNTER),
            ]
        )
    )
    [c] = client.get("/api/cycles", params={"from": t - 3600, "to": NOW.epoch}).json()
    assert c == {
        "start": t,
        "end": t + 1500,
        "duration_seconds": 1500,
        "ongoing": False,
        "start_temperature": 40.0,
        "end_temperature": 55.0,
        "energy_wh": 1500.0,
    }


def test_cycles_validation_and_empty(world, client):
    assert client.get("/api/cycles").json() == []
    for bad in ({"from": "x"}, {"from": 10, "to": 5}, {"from": 0, "to": 10**9}):
        assert client.get("/api/cycles", params=bad).status_code == 400


DAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
WEEKDAY = [{"minute": 240, "setpoint": 21.0}, {"minute": 360, "setpoint": 20.0}, {"minute": 1320, "setpoint": 19.0}]


def _room(key: str, value: MeasurementValue, t: int = NOW.epoch - 3600) -> Measurement:
    return Measurement(ROOM, MetricKey(key), Instant(t), value, "1", Instant(t + 5))


def test_schedule_404_until_every_day_is_known(world, client):
    assert client.get("/api/schedule").status_code == 404
    _put(world, *(_room(f"heat_schedule_{d}", MeasurementValue.of_json(WEEKDAY)) for d in DAYS[:6]))
    assert client.get("/api/schedule").status_code == 404


def test_schedule_current_next_mode_and_override(world, client):
    # NOW = dimanche 18/10/2026 12:00 Paris ; le dimanche n'a qu'un changement, à 08:00
    _put(
        world,
        *(_room(f"heat_schedule_{d}", MeasurementValue.of_json(WEEKDAY)) for d in DAYS[:6]),
        _room("heat_schedule_sunday", MeasurementValue.of_json([{"minute": 480, "setpoint": 20.5}]), NOW.epoch - 60),
        _room("setpoint_mode", MeasurementValue(ValueType.INTEGER, number=1)),
        _room("override_active", MeasurementValue.of_bool(True)),
        _room("override_remaining", MeasurementValue(ValueType.INTEGER, number=45, unit="min")),
        _room("room_setpoint", MeasurementValue.of_number(21.5, "°C")),
    )
    body = client.get("/api/schedule").json()
    assert body["mode"] == 1 and body["mode_display"] == "PROG"
    assert [d["weekday"] for d in body["days"]] == list(range(7))
    assert body["days"][0]["transitions"][0] == {"minute": 240, "setpoint": 21.0}
    assert body["current_setpoint"] == 20.5
    assert body["applied_setpoint"] == 21.5
    # prochain changement : lundi 19/10 04:00 Paris
    assert body["next"] == {"at": paris(2026, 10, 19, 4).epoch, "setpoint": 21.0}
    assert body["override"] == {"active": True, "remaining_minutes": 45}
    assert body["updated_at"] == NOW.epoch - 60


def test_tariff_split(world, client):
    t = paris(2026, 10, 17, 2).epoch
    run(world.measurements.append([m(t, 1000, key=COUNTER), m(t + 600, 1600, key=COUNTER)]))
    body = client.get("/api/energy/tariff-split", params={"from": "2026-10-17", "to": "2026-10-18"}).json()
    assert body["off_peak_hours"] == ["01:38-06:38", "14:08-17:08"]
    assert body["days"] == [
        {"day": "2026-10-17", "off_peak_kwh": 0.6, "peak_kwh": 0.0, "unassigned_kwh": 0.0, "covered_seconds": 600}
    ]
    assert body["hourly"][2] == {"hour": 2, "off_peak_kwh": 0.6, "peak_kwh": 0.0}
    assert client.get("/api/energy/tariff-split", params={"from": "2026-10-18", "to": "2026-10-17"}).status_code == 400


def test_tariff_split_not_configured(world, client):
    world.api.get_tariff_split = GetTariffSplit(
        source=(DHW, COUNTER), off_peak=[], measurements=world.measurements, clock=world.clock
    )
    assert client.get("/api/energy/tariff-split").status_code == 404


def test_energy_power(world, client):
    t = paris(2026, 10, 18, 2).epoch
    run(world.measurements.append([m(t, 1000, key=COUNTER), m(t + 600, 1600, key=COUNTER)]))
    body = client.get("/api/energy/power", params={"day": "2026-10-18"}).json()
    assert body["day"] == "2026-10-18" and body["from"] == paris(2026, 10, 18).epoch and body["to"] == NOW.epoch
    assert body["series"] == [
        {"key": "dhw", "label": "Eau chaude", "intervals": [{"start": t, "end": t + 600, "watts": 3600.0}]}
    ]
    assert client.get("/api/energy/power").json()["day"] == "2026-10-18"  # aujourd'hui par défaut
    past = client.get("/api/energy/power", params={"day": "2026-10-17"}).json()
    assert past["to"] == paris(2026, 10, 18).epoch and past["series"][0]["intervals"] == []
    assert client.get("/api/energy/power", params={"day": "2026-10-19"}).status_code == 400
    assert client.get("/api/energy/power", params={"day": "nope"}).status_code == 400


def test_refresh_delegates_with_minimum_age(world):
    seen = []

    async def refresh(min_age):
        seen.append(min_age)
        return "refreshed"

    world.api.refresh = refresh
    r = TestClient(world.app()).post("/api/refresh")
    assert r.status_code == 200 and r.json() == {"status": "refreshed"} and seen == [60]


def test_refresh_unavailable_without_scheduler(client):
    assert client.post("/api/refresh").json() == {"status": "unavailable"}


# -- association prises / appareils -----------------------------------------------------------------------------------

PLUG_A, PLUG_B = EquipmentId("plug_a"), EquipmentId("plug_b")
WASHER, DISHWASHER, FRIDGE = EquipmentId("washer_1"), EquipmentId("dishwasher_1"), EquipmentId("fridge_1")


@pytest.fixture
def home(world: World, client):
    run(
        world.equipment.upsert(
            [
                Equipment(PLUG_A, "Prise A", "smart_plug", available=True),
                Equipment(PLUG_B, "Prise B", "smart_plug", available=True),
                Equipment(WASHER, "Lave-linge", "washer", available=True),
                Equipment(DISHWASHER, "Lave-vaisselle", "dishwasher", available=True),
                Equipment(FRIDGE, "Frigo", "fridge", available=True),
            ]
        )
    )
    return client


def test_assignments_start_empty(home):
    assert home.get("/api/assignments").json() == []


def test_a_plug_is_assigned_then_listed(home):
    r = home.put("/api/assignments/plug_a", json={"appliance_id": "washer_1"})
    assert r.status_code == 200 and r.json() == [{"plug_id": "plug_a", "appliance_id": "washer_1"}]
    assert home.get("/api/assignments").json() == r.json()


def test_one_plug_per_appliance_and_one_appliance_per_plug(home):
    home.put("/api/assignments/plug_a", json={"appliance_id": "washer_1"})
    # l'appareil change de prise : l'ancienne association disparaît
    r = home.put("/api/assignments/plug_b", json={"appliance_id": "washer_1"})
    assert r.json() == [{"plug_id": "plug_b", "appliance_id": "washer_1"}]
    # la prise change d'appareil
    r = home.put("/api/assignments/plug_b", json={"appliance_id": "dishwasher_1"})
    assert r.json() == [{"plug_id": "plug_b", "appliance_id": "dishwasher_1"}]


def test_a_plug_is_unassigned_with_null(home):
    home.put("/api/assignments/plug_a", json={"appliance_id": "washer_1"})
    home.put("/api/assignments/plug_b", json={"appliance_id": "dishwasher_1"})
    r = home.put("/api/assignments/plug_a", json={"appliance_id": None})
    assert r.json() == [{"plug_id": "plug_b", "appliance_id": "dishwasher_1"}]
    assert home.put("/api/assignments/plug_a", json={}).status_code == 200  # déjà dissociée : sans effet


@pytest.mark.parametrize(
    ("plug", "body"),
    [
        ("nope", {"appliance_id": "washer_1"}),  # prise inconnue
        ("washer_1", {"appliance_id": "dishwasher_1"}),  # un appareil n'est pas une prise
        ("plug_a", {"appliance_id": "nope"}),  # appareil inconnu
        ("plug_a", {"appliance_id": "fridge_1"}),  # seuls lave-linge et lave-vaisselle
        ("plug_a", {"appliance_id": "plug_b"}),
    ],
)
def test_invalid_assignments_are_refused_without_effect(home, plug, body):
    r = home.put(f"/api/assignments/{plug}", json=body)
    assert r.status_code == 400 and r.json()["detail"]
    assert home.get("/api/assignments").json() == []


def test_unknown_body_fields_are_rejected(home):
    assert home.put("/api/assignments/plug_a", json={"appliance_id": "washer_1", "x": 1}).status_code == 422


# -- prix du kWh et énergie des prises --------------------------------------------------------------------------------


def test_prices_start_empty_then_roundtrip(client):
    assert client.get("/api/settings/prices").json() == {"off_peak": None, "peak": None}
    r = client.put("/api/settings/prices", json={"off_peak": 0.1952, "peak": 0.2516})
    assert r.status_code == 200 and r.json() == {"off_peak": 0.1952, "peak": 0.2516}
    assert client.get("/api/settings/prices").json() == r.json()
    assert client.put("/api/settings/prices", json={"peak": 0.2}).json() == {"off_peak": None, "peak": 0.2}


@pytest.mark.parametrize("body", [{"peak": 0}, {"off_peak": -0.1}, {"peak": 12}])
def test_prices_out_of_range_are_refused(client, body):
    assert client.put("/api/settings/prices", json=body).status_code == 400
    assert client.get("/api/settings/prices").json() == {"off_peak": None, "peak": None}


def test_prices_reject_unknown_fields(client):
    assert client.put("/api/settings/prices", json={"peak": 0.2, "x": 1}).status_code == 422


def test_plug_energy_lists_days_per_plug(home, world):
    run(
        world.measurements.append(
            [
                m(paris(2026, 10, 17, 2), 0, eq=PLUG_A, key=MetricKey("energy_day")),
                m(paris(2026, 10, 17, 3), 120, eq=PLUG_A, key=MetricKey("energy_day")),
            ]
        )
    )
    rows = home.get("/api/plugs/energy", params={"from": "2026-10-17", "to": "2026-10-17"}).json()
    assert rows == [
        {
            "plug_id": "plug_a",
            "day": "2026-10-17",
            "kwh": 0.12,
            "off_peak_kwh": 0.12,
            "peak_kwh": 0.0,
            "unassigned_kwh": 0.0,
        }
    ]
    [hours] = home.get("/api/plugs/energy/hourly", params={"day": "2026-10-17"}).json()
    assert (hours["plug_id"], hours["hours_kwh"][2], sum(hours["hours_kwh"])) == ("plug_a", 0.12, 0.12)


def test_plug_energy_rejects_a_bad_period(client):
    assert client.get("/api/plugs/energy", params={"from": "2026-10-18", "to": "2026-10-17"}).status_code == 400


# ---- prévisions Météo-France ----


def _forecast_api(world, source):
    import asyncio

    from app.adapters.outbound.fake import InMemorySettingsRepository
    from app.application.usecases.forecast import GetForecast
    from app.application.usecases.home_place import GetHomePlace, SetHomePlace

    settings = InMemorySettingsRepository()
    home = GetHomePlace(settings)
    run(SetHomePlace(settings, asyncio.Lock()).run(46.0, 2.0, "Ville-Test"))
    world.api.get_forecast = GetForecast(source, world.clock, home.place)
    return TestClient(world.app())


def test_forecast_is_404_when_not_configured(client):
    assert client.get("/api/forecast").status_code == 404


def test_forecast_gives_the_rain_summary_and_the_days(world):
    from datetime import date

    from app.adapters.outbound.fake import FakeForecastSource
    from app.domain.forecast import DayForecast, DaysOutlook, RainLevel, RainOutlook, RainStep, Sky

    steps = tuple(RainStep(NOW + 300 * (i + 1), RainLevel(v)) for i, v in enumerate((1, 2, 3, 1)))
    days = tuple(DayForecast(date(2026, 10, d), 5.5, 12.0, 0.4, Sky.PARTLY, "Eclaircies") for d in (18, 19, 20, 21))
    c = _forecast_api(world, FakeForecastSource(RainOutlook(NOW + -60, steps), DaysOutlook(NOW + -600, days)))
    r = c.get("/api/forecast")
    assert r.status_code == 200
    body = r.json()
    assert body["rain"]["state"] == "coming" and body["rain"]["starts_at"] == NOW.epoch + 600
    assert (
        body["rain"]["ends_at"] is None and body["rain"]["peak"] == 3 and body["rain"]["updated_at"] == NOW.epoch - 60
    )
    assert [s["level"] for s in body["rain"]["steps"]] == [1, 2, 3, 1]
    assert {s["duration"] for s in body["rain"]["steps"]} == {300}
    assert [d["day"] for d in body["days"]] == ["2026-10-18", "2026-10-19", "2026-10-20", "2026-10-21"]
    assert body["days"][0] == {
        "day": "2026-10-18",
        "t_min": 5.5,
        "t_max": 12.0,
        "rain_mm": 0.4,
        "sky": "partly",
        "description": "Eclaircies",
        "sunrise": None,
        "sunset": None,
        "uv": None,
    }
    assert body["days_updated_at"] == NOW.epoch - 600
    assert body["outdoor"] is None  # pas de prévision horaire fournie : un trou, pas 0 °C


def test_forecast_gives_the_forecast_temperature_of_the_current_hour(world):
    from app.adapters.outbound.fake import FakeForecastSource
    from app.domain.forecast import DaysOutlook, HourForecast

    hours = (HourForecast(NOW + -1200, 7.5), HourForecast(NOW + 2400, 8.0))
    c = _forecast_api(world, FakeForecastSource(None, DaysOutlook(NOW + -600, (), hours)))
    assert c.get("/api/forecast").json()["outdoor"] == {"temperature": 7.5, "at": NOW.epoch - 1200}


def test_forecast_is_200_and_empty_when_the_provider_is_down(world):
    from app.adapters.outbound.fake import FakeForecastSource
    from app.domain.errors import ProviderUnavailable

    source = FakeForecastSource()
    source.fail_with = ProviderUnavailable("panne")
    r = _forecast_api(world, source).get("/api/forecast")
    assert r.status_code == 200 and r.json() == {
        "place_known": True,
        "rain": None,
        "outdoor": None,
        "days": [],
        "days_updated_at": None,
        "hours": [],
        "at_home": True,
    }


def test_forecast_for_another_place_rounds_it_and_rejects_half_a_position(world):
    from app.adapters.outbound.fake import FakeForecastSource
    from app.domain.forecast import Place

    source = FakeForecastSource()
    c = _forecast_api(world, source)
    assert c.get("/api/forecast?lat=48.85341&lon=2.34881").status_code == 200
    assert source.places[0] == Place(48.85, 2.35)  # le lieu demandé, pas celui de la maison
    assert c.get("/api/forecast?lat=48.85").status_code == 400
    assert c.get("/api/forecast?lat=120&lon=2").status_code == 422


# ---- lieu de la maison et recherche de commune ----


def _place_api(world, *, chosen=False):
    import asyncio

    from app.adapters.outbound.fake import FakeForecastSource, FakePlaceFinder, InMemorySettingsRepository
    from app.application.usecases.forecast import GetForecast
    from app.application.usecases.home_place import FindPlaces, GetHomePlace, SetHomePlace
    from app.domain.forecast import FoundPlace, Place

    settings = InMemorySettingsRepository()
    home = GetHomePlace(settings)
    if chosen:
        run(SetHomePlace(settings, asyncio.Lock()).run(46.0, 2.0, "Ville-Test"))
    finder = FakePlaceFinder({"12345": [FoundPlace("Ville-Test", ("12345",), Place.of(48.8017, 2.44))]})
    source = FakeForecastSource()
    world.api.get_forecast = GetForecast(source, world.clock, home.place)
    world.api.get_home_place = home
    world.api.set_home_place = SetHomePlace(settings, asyncio.Lock())
    world.api.find_places = FindPlaces(finder)
    return TestClient(world.app()), source, finder


def test_home_place_routes_are_404_when_the_forecast_is_not_wired(client):
    assert client.get("/api/settings/home-place").status_code == 404
    assert (
        client.put("/api/settings/home-place", json={"latitude": 48, "longitude": 2, "label": "x"}).status_code == 404
    )
    assert client.get("/api/places/search", params={"postal_code": "12345"}).status_code == 404
    assert client.get("/api/places/locate", params={"lat": 48, "lon": 2}).status_code == 404
    assert client.post("/api/places/address", json={"query": "rue"}).status_code == 404


def test_home_place_setting_is_used_by_the_forecast_and_never_exposes_coordinates(world):
    c, source, _ = _place_api(world)
    assert c.get("/api/settings/home-place").json() == {"label": None}
    r = c.put("/api/settings/home-place", json={"latitude": 48.80171, "longitude": 2.44, "label": "Ville-Test"})
    assert r.status_code == 200 and r.json() == {"label": "Ville-Test"}
    assert "48.8" not in c.get("/api/settings/home-place").text
    assert c.get("/api/forecast").status_code == 200
    from app.domain.forecast import Place

    assert source.places[0] == Place(48.8, 2.44)  # la prévision suit le réglage
    assert c.delete("/api/settings/home-place").json() == {"label": None}
    assert c.get("/api/forecast").json()["place_known"] is False  # oublié : les prévisions attendent un autre lieu


def test_forecast_waits_for_a_place_when_none_is_set(world):
    c, source, _ = _place_api(world)
    assert c.get("/api/settings/home-place").json() == {"label": None}
    body = c.get("/api/forecast").json()
    assert (body["place_known"], body["rain"], body["days"]) == (False, None, []) and source.calls == {
        "rain": 0,
        "days": 0,
    }


def test_home_place_rejects_bad_input(world):
    c, _, _ = _place_api(world)
    assert c.put("/api/settings/home-place", json={"latitude": 95, "longitude": 2, "label": "x"}).status_code == 400
    assert c.put("/api/settings/home-place", json={"latitude": 48, "longitude": 2, "label": " "}).status_code == 400
    assert c.put("/api/settings/home-place", json={"latitude": 48, "longitude": 2}).status_code == 422


def test_search_by_address(world):
    from app.domain.errors import ProviderUnavailable
    from app.domain.forecast import FoundPlace, Place

    c, _, finder = _place_api(world)
    finder.addresses = [FoundPlace("Ville-Test", ("12345",), Place.of(48.81, 2.45), "1 Rue du Test 12345 Ville-Test")]
    search = lambda query: c.post("/api/places/address", json={"query": query})  # noqa: E731
    assert search("rue du test").json() == [
        {
            "name": "Ville-Test",
            "postal_codes": ["12345"],
            "latitude": 48.81,
            "longitude": 2.45,
            "address": "1 Rue du Test 12345 Ville-Test",
        }
    ]
    assert search("ab").status_code == 400
    finder.fail_with = ProviderUnavailable("panne")
    assert search("rue du test").status_code == 502


def test_search_by_postal_code_and_by_position(world):
    c, _, finder = _place_api(world)
    found = c.get("/api/places/search", params={"postal_code": "12345"}).json()
    assert found == [
        {"name": "Ville-Test", "postal_codes": ["12345"], "latitude": 48.8, "longitude": 2.44, "address": None}
    ]
    assert c.get("/api/places/search", params={"postal_code": "99999"}).json() == []
    assert c.get("/api/places/search", params={"postal_code": "12"}).status_code == 400
    assert c.get("/api/places/locate", params={"lat": 48.8, "lon": 2.44}).json()["name"] == "Ville-Test"
    assert c.get("/api/places/locate", params={"lat": 10, "lon": 10}).status_code == 404
    from app.domain.errors import ProviderUnavailable

    finder.fail_with = ProviderUnavailable("panne")
    assert c.get("/api/places/search", params={"postal_code": "12345"}).status_code == 502
    assert c.get("/api/places/locate", params={"lat": 48.8, "lon": 2.44}).status_code == 502
