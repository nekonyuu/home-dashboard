"""Traduction Netatmo -> domaine sur la fixture anonymisée de la sonde."""

import pytest

from app.adapters.outbound.netatmo.mapping import (
    Semantics,
    equipment_id_of,
    history_points,
    measurements_of,
    resolve_modules,
)
from app.domain.values import Instant, MetricKey, Origin
from tests import netatmo_fixture as fx

NOW = Instant(int(fx.fixture()["generated_at"]))


@pytest.fixture
def semantics():
    return Semantics.load()


def resolved(semantics, stations=None):
    return resolve_modules(stations if stations is not None else fx.stations(), semantics)


def test_every_described_metric_exists_in_the_dump(semantics):
    dump_types = {t for s in fx.stations() for n in [s, *s.get("modules", [])] for t in n["data_type"]}
    assert dump_types <= set(semantics.metrics)  # tout ce que le dump expose est décrit


def test_base_and_modules_are_recognised_by_type(semantics):
    modules = resolved(semantics)
    assert [(m.spec.type, m.equipment.kind) for m in modules] == [
        ("NAMain", "weather_indoor"),
        ("NAModule1", "weather_outdoor"),
        ("NAModule4", "weather_indoor"),
        ("NAModule4", "weather_indoor"),
    ]
    base, outdoor, *_ = modules
    assert base.module_id is None and outdoor.module_id is not None and outdoor.device_id == base.device_id
    assert [spec.key for _, spec in outdoor.metrics] == [MetricKey("temperature"), MetricKey("humidity")]
    assert [spec.key for _, spec in base.metrics][:3] == [MetricKey(k) for k in ("temperature", "co2", "humidity")]


def test_equipment_ids_are_opaque_stable_and_unique(semantics):
    ids = [m.equipment.id for m in resolved(semantics)]
    assert len(set(ids)) == 4 and all(i.value.startswith("weather_") and ":" not in i.value for i in ids)
    assert ids == [m.equipment.id for m in resolved(semantics)]
    assert equipment_id_of("70:ee:50:00:00:01") == equipment_id_of("70:ee:50:00:00:01")


def test_label_comes_from_module_name_and_follows_renames(semantics):
    stations = fx.stations()
    stations[0]["module_name"] = "Salon"
    stations[0]["modules"][0]["module_name"] = "Jardin"
    before = resolved(semantics, stations)
    stations[0]["modules"][0]["module_name"] = "Terrasse"
    after = resolved(semantics, stations)
    assert (before[0].equipment.label, before[1].equipment.label) == ("Salon", "Jardin")
    assert after[1].equipment.label == "Terrasse" and after[1].equipment.id == before[1].equipment.id


def test_empty_names_fall_back_to_type_label_and_are_numbered(semantics):
    stations = fx.stations()
    for node in [stations[0], *stations[0]["modules"]]:
        node["module_name"] = ""
    assert [m.equipment.label for m in resolved(semantics, stations)] == [
        "Station",
        "Extérieur",
        "Intérieur",
        "Intérieur 2",
    ]


def test_new_module_is_detected_without_any_configuration(semantics):
    stations = fx.stations()
    extra = fx.module_of_type("NAModule4", 1)
    extra["_id"] = "70:ee:50:99:99:99"
    extra["module_name"] = "Bureau"
    stations[0]["modules"].append(extra)
    modules = resolved(semantics, stations)
    assert len(modules) == 5 and modules[-1].equipment.label == "Bureau"
    assert modules[-1].equipment.id not in {m.equipment.id for m in modules[:-1]}


def test_unknown_module_type_is_ignored(semantics):
    stations = fx.stations()
    stations[0]["modules"].append({"_id": "x", "type": "NAModule9", "data_type": ["Rain"], "reachable": True})
    assert len(resolved(semantics, stations)) == 4


def test_measurements_use_provider_time_and_cover_battery(semantics):
    outdoor = resolved(semantics)[1]
    ms = {str(x.metric_key): x for x in measurements_of(outdoor, NOW)}
    assert set(ms) == {"temperature", "humidity", "battery"}
    assert ms["temperature"].value.number == outdoor.state["Temperature"] and ms["temperature"].value.unit == "°C"
    assert ms["temperature"].instant == Instant(outdoor.state["time_utc"]) and ms["temperature"].provider_timestamped
    assert ms["battery"].value.number == 100 and all(
        x.polled_at == NOW and x.origin is Origin.LIVE for x in ms.values()
    )


def test_base_has_no_battery_and_exposes_its_five_measures(semantics):
    keys = {str(x.metric_key) for x in measurements_of(resolved(semantics)[0], NOW)}
    assert keys == {"temperature", "co2", "humidity", "noise", "pressure"}


def test_unreachable_module_yields_nothing_and_is_unavailable(semantics):
    stations = fx.stations()
    stations[0]["modules"][0]["reachable"] = False
    outdoor = resolved(semantics, stations)[1]
    assert outdoor.equipment.available is False and measurements_of(outdoor, NOW) == []


def test_missing_or_invalid_values_are_skipped_never_invented(semantics):
    stations = fx.stations()
    stations[0]["modules"][0]["dashboard_data"].pop("Humidity")
    stations[0]["modules"][0]["dashboard_data"]["Temperature"] = "n/a"
    stations[0]["modules"][0].pop("battery_percent")
    assert measurements_of(resolved(semantics, stations)[1], NOW) == []


def test_missing_timestamp_falls_back_to_poll_time_and_is_flagged(semantics):
    stations = fx.stations()
    stations[0]["modules"][0]["dashboard_data"].pop("time_utc")
    x = measurements_of(resolved(semantics, stations)[1], NOW)[0]
    assert x.instant == NOW and not x.provider_timestamped


def test_future_timestamp_is_clamped_to_poll_time(semantics):
    stations = fx.stations()
    stations[0]["modules"][0]["dashboard_data"]["time_utc"] = NOW.epoch + 600
    assert all(x.instant == NOW for x in measurements_of(resolved(semantics, stations)[1], NOW))


def test_history_points_follow_requested_type_order_and_skip_nulls(semantics):
    outdoor = resolved(semantics)[1]
    blocks = [{"beg_time": 1_000_000, "step_time": 1800, "value": [[10.0, 90], [None, 91], [11.0, None]]}]
    points = history_points(outdoor, blocks, NOW)
    assert [(str(p.metric_key), p.instant.epoch, p.value.number) for p in points] == [
        ("temperature", 1_000_000, 10.0),
        ("humidity", 1_000_000, 90.0),
        ("humidity", 1_001_800, 91.0),
        ("temperature", 1_003_600, 11.0),
    ]
    assert all(p.origin is Origin.BACKFILL for p in points)


def test_history_points_ignore_future_and_malformed_blocks(semantics):
    outdoor = resolved(semantics)[1]
    blocks = [{"beg_time": NOW.epoch + 10, "step_time": 1800, "value": [[1, 2]]}, {"beg_time": "x"}, {"value": 3}]
    assert history_points(outdoor, blocks, NOW) == []
