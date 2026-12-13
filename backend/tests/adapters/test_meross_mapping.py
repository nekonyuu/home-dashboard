"""Traduction Meross -> domaine, sur la fixture réelle anonymisée de la sonde."""

from app.adapters.outbound.meross.mapping import (
    Semantics,
    day_entries,
    electricity_measurements,
    energy_measurement,
    equipment_id_of,
    resolve_plugs,
)
from app.adapters.outbound.meross.protocol import CONSUMPTION_X, ELECTRICITY
from app.domain.values import Instant, MetricKey, Origin
from tests import meross_fixture as fx

NOW = Instant(fx.NOW_EPOCH)
SEM = Semantics.load()


def plugs():
    return resolve_plugs(fx.devices(), SEM)


def test_only_described_types_are_plugs():
    found = plugs()
    assert [p.uuid for p in found] == ["device-1", "device-2", "device-6", "device-7"]
    assert {p.equipment.kind for p in found} == {"smart_plug"}  # les multiprises mss425f n'ont aucune mesure


def test_ids_are_stable_opaque_and_unique():
    ids = [p.equipment.id for p in plugs()]
    assert len(set(ids)) == 4
    assert ids[0] == equipment_id_of("device-1")
    assert all(i.value.startswith("plug_") and "device" not in i.value for i in ids)


def test_name_is_a_label_never_the_identity():
    devices = fx.devices()
    devices[0]["devName"] = "Salon"
    devices[1]["devName"] = "  "
    devices[3]["devName"] = ""
    first, second, *_ = resolve_plugs(devices, SEM)
    assert first.equipment.label == "Salon" and first.equipment.id == equipment_id_of("device-1")
    assert second.equipment.label == "Prise"


def test_offline_plug_is_unavailable():
    devices = fx.devices()
    devices[1]["onlineStatus"] = 2
    states = {p.uuid: p.online for p in resolve_plugs(devices, SEM)}
    assert states["device-1"] is True and states["device-2"] is False


def test_electricity_units_come_out_in_w_v_a():
    plug = plugs()[0]
    reply = fx.replies("device-1")[ELECTRICITY]
    got = {m.metric_key: m for m in electricity_measurements(plug, reply, SEM, NOW)}
    raw = reply["payload"]["electricity"]
    assert got[MetricKey("power")].value.number == raw["power"] / 1000
    assert got[MetricKey("voltage")].value.number == raw["voltage"] / 10
    assert got[MetricKey("current")].value.number == raw["current"] / 1000
    assert got[MetricKey("voltage")].value.unit == "V" and 200 < got[MetricKey("voltage")].value.number < 260
    assert {m.instant.epoch for m in got.values()} == {reply["header"]["timestamp"]}
    assert all(m.provider_timestamped and m.origin is Origin.LIVE for m in got.values())


def test_instant_never_after_the_poll():
    reply = fx.replies("device-1")[ELECTRICITY]
    early = Instant(reply["header"]["timestamp"] - 100)
    assert {m.instant for m in electricity_measurements(plugs()[0], reply, SEM, early)} == {early}


def test_missing_or_malformed_electricity_gives_nothing():
    plug = plugs()[0]
    assert electricity_measurements(plug, None, SEM, NOW) == []
    assert electricity_measurements(plug, {"payload": {"electricity": {"power": "x", "voltage": None}}}, SEM, NOW) == []


def test_day_entries_sorted_valid_and_not_in_the_future():
    reply = fx.replies("device-2")[CONSUMPTION_X]
    entries = day_entries(reply, NOW)
    assert len(entries) == 31
    assert [e.instant.epoch for e in entries] == sorted(e.instant.epoch for e in entries)  # l'API ne trie pas
    assert day_entries(reply, Instant(entries[10].instant.epoch)) == entries[:11]
    junk = {"payload": {"consumptionx": [{"time": 5, "value": -3}, {"time": "x", "value": 1}, "y", {"time": 9}]}}
    assert day_entries(junk, NOW) == []


def test_daily_energy_point_is_dated_by_the_provider():
    plug, entry = plugs()[1], day_entries(fx.replies("device-2")[CONSUMPTION_X], NOW)[-1]
    m = energy_measurement(plug, entry, SEM, NOW)
    assert m.metric_key == MetricKey("energy_day") and m.value.unit == "Wh" and m.value.number == entry.wh
    assert m.instant == entry.instant and m.provider_timestamped
    assert energy_measurement(plug, entry, SEM, NOW, origin=Origin.BACKFILL).origin is Origin.BACKFILL


def test_semantics_keys_are_unique_and_cover_the_probe_fields():
    assert set(SEM.electricity) == {"power", "voltage", "current"}
    payload = fx.replies("device-1")[ELECTRICITY]["payload"]["electricity"]
    assert set(SEM.electricity) <= set(payload)
