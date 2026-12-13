"""Gateway et source d'historique Meross : cycle de lecture, pannes, rattrapage sans appel supplémentaire."""

import pytest

from app.adapters.outbound.meross.gateway import NAMESPACES, MerossGateway, MerossHistorySource
from app.adapters.outbound.meross.mapping import Semantics, equipment_id_of
from app.adapters.outbound.system import FixedClock
from app.domain.errors import CredentialsRejected, ProviderThrottled, ProviderUnavailable
from app.domain.values import Instant, MetricKey, Origin
from tests import meross_fixture as fx

NOW = Instant(fx.NOW_EPOCH)
SEM = Semantics.load()


class Mono:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


@pytest.fixture
def env():
    client, mono, clock = fx.FixtureClient(), Mono(), FixedClock(NOW)
    gw = MerossGateway(client, SEM, clock, monotonic=mono)
    return client, mono, gw, MerossHistorySource(gw, SEM, clock)


async def test_one_cycle_makes_one_cloud_read(env):
    client, _, gw, _ = env
    await gw.list_equipment()
    await gw.read_measurements()
    await gw.availability()
    assert client.calls == ["devices", "read"]


async def test_next_cycle_reads_again(env):
    client, mono, gw, _ = env
    await gw.list_equipment()
    mono.t += 300
    await gw.list_equipment()
    assert client.calls == ["devices", "read", "devices", "read"]


async def test_only_online_plugs_are_queried_over_mqtt(env):
    client, _, gw, _ = env
    asked = []
    original = client.read

    async def spy(uuids, namespaces):
        asked.append((list(uuids), tuple(namespaces)))
        return await original(uuids, namespaces)

    client.read = spy
    client.device_list[0]["onlineStatus"] = 2
    await gw.list_equipment()
    assert asked == [(["device-2", "device-6", "device-7"], NAMESPACES)]


async def test_equipment_and_availability(env):
    client, _, gw, _ = env
    client.device_list[1]["onlineStatus"] = 2
    eqs = await gw.list_equipment()
    assert len(eqs) == 4 and {e.kind for e in eqs} == {"smart_plug"}
    avail = await gw.availability()
    assert avail[equipment_id_of("device-1")] is True and avail[equipment_id_of("device-2")] is False


async def test_measurements_power_voltage_current_and_latest_day(env):
    _, _, gw, _ = env
    ms = await gw.read_measurements()
    by_plug = {}
    for m in ms:
        by_plug.setdefault(m.equipment_id, {})[m.metric_key] = m
    assert len(by_plug) == 4
    for metrics in by_plug.values():
        assert set(metrics) == {MetricKey(k) for k in ("power", "voltage", "current", "energy_day")}
    assert all(m.instant <= m.polled_at == NOW for m in ms)


async def test_selection_by_equipment_id(env):
    _, _, gw, _ = env
    wanted = equipment_id_of("device-2")
    assert {m.equipment_id for m in await gw.read_measurements([wanted])} == {wanted}


async def test_silent_plug_yields_nothing_but_stays_listed(env):
    client, _, gw, _ = env
    client.silent.add("device-1")
    eqs = {e.id for e in await gw.list_equipment()}
    got = {m.equipment_id for m in await gw.read_measurements()}
    assert equipment_id_of("device-1") in eqs and equipment_id_of("device-1") not in got
    assert len(got) == 3


async def test_added_plug_appears_at_the_next_cycle(env):
    client, mono, gw, _ = env
    assert len(await gw.list_equipment()) == 4
    extra = dict(client.device_list[0], uuid="device-99", devName="Bureau")
    client.device_list.append(extra)
    mono.t += 300
    assert len(await gw.list_equipment()) == 5


async def test_describe_is_empty_before_first_read_then_lists_metrics(env):
    _, _, gw, _ = env
    assert await gw.describe() == []
    await gw.list_equipment()
    info = await gw.describe()
    assert len(info) == 4 * 4
    assert {(i.metric_key.value, i.unit) for i in info} == {
        ("power", "W"), ("voltage", "V"), ("current", "A"), ("energy_day", "Wh")
    }  # fmt: skip


async def test_rejected_credentials_stop_all_calls(env):
    client, mono, gw, _ = env
    client.fail_with = CredentialsRejected("non")
    with pytest.raises(CredentialsRejected):
        await gw.list_equipment()
    client.fail_with = None
    mono.t += 99999
    with pytest.raises(CredentialsRejected):
        await gw.list_equipment()
    assert client.calls == ["devices"]


async def test_throttling_suspends_calls_until_retry_after(env):
    client, mono, gw, _ = env
    client.fail_with = ProviderThrottled("limite", retry_after=600)
    with pytest.raises(ProviderThrottled):
        await gw.list_equipment()
    client.fail_with = None
    mono.t += 100
    with pytest.raises(ProviderThrottled) as again:
        await gw.list_equipment()
    assert client.calls == ["devices"] and again.value.retry_after == 501
    mono.t += 600
    assert await gw.list_equipment()


async def test_unavailable_error_is_retried_at_next_cycle(env):
    client, _, gw, _ = env
    client.fail_with = ProviderUnavailable("panne")
    with pytest.raises(ProviderUnavailable):
        await gw.list_equipment()
    client.fail_with = None
    assert await gw.list_equipment()  # pas de verrou : l'erreur n'a pas été mémorisée comme un instantané


# -- rattrapage ------------------------------------------------------------------------------------------------


async def test_history_series_is_one_per_plug(env):
    history = env[3]
    series = await history.series()
    assert len(series) == 4 and {k for _, k in series} == {MetricKey("energy_day")}
    assert history.max_days == 31


async def test_history_makes_no_extra_cloud_call_and_stays_in_the_window(env):
    client, _, _, history = env
    eq = equipment_id_of("device-2")
    all_days = await history.fetch_measurements(eq, Instant(0), Instant(NOW.epoch + 1))
    assert len(all_days) == 31 and {m.origin for m in all_days} == {Origin.BACKFILL}
    assert client.calls == ["devices", "read"]  # une seule lecture, déjà faite pour le cycle
    middle = sorted(m.instant.epoch for m in all_days)[10:20]
    window = await history.fetch_measurements(eq, Instant(middle[0] - 1), Instant(middle[-1] + 1))
    assert sorted(m.instant.epoch for m in window) == middle
    assert await history.fetch_measurements(equipment_id_of("device-99"), Instant(0), NOW) == []


async def test_history_is_empty_for_a_silent_plug(env):
    client, _, _, history = env
    client.silent.add("device-2")
    assert await history.fetch_measurements(equipment_id_of("device-2"), Instant(0), NOW) == []
