"""Gateway et source d'historique Netatmo : cycle de lecture, pannes, pagination de getmeasure."""

import pytest

from app.adapters.outbound.netatmo.gateway import HISTORY_PAGE, NetatmoGateway, NetatmoHistorySource
from app.adapters.outbound.netatmo.mapping import Semantics
from app.adapters.outbound.system import FixedClock
from app.domain.errors import CredentialsRejected, ProviderThrottled, ProviderUnavailable
from app.domain.values import EquipmentId, Instant, MetricKey, Origin
from tests import netatmo_fixture as fx

NOW = Instant(int(fx.fixture()["generated_at"]))


class Mono:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


@pytest.fixture
def env():
    client, mono, clock = fx.FixtureClient(), Mono(), FixedClock(NOW)
    gw = NetatmoGateway(client, Semantics.load(), clock, monotonic=mono)
    return client, mono, gw, NetatmoHistorySource(client, gw, clock, max_days=30)


async def test_one_cycle_reads_stations_once(env):
    client, _, gw, _ = env
    await gw.list_equipment()
    await gw.read_measurements()
    await gw.availability()
    assert client.calls == ["stations"]


async def test_next_cycle_rereads_stations(env):
    client, mono, gw, _ = env
    await gw.list_equipment()
    mono.t += 300
    await gw.list_equipment()
    assert client.calls == ["stations", "stations"]


async def test_added_module_appears_at_the_next_cycle(env):
    client, mono, gw, _ = env
    assert len(await gw.list_equipment()) == 4
    extra = fx.module_of_type("NAModule4", 1)
    extra.update(_id="70:ee:50:99:99:99", module_name="Bureau")
    client.station_list[0]["modules"].append(extra)
    mono.t += 300
    labels = [e.label for e in await gw.list_equipment()]
    assert len(labels) == 5 and labels[-1] == "Bureau"


async def test_unreachable_module_is_unavailable_without_measurements(env):
    client, _, gw, _ = env
    client.station_list[0]["modules"][0]["reachable"] = False
    availability = await gw.availability()
    assert list(availability.values()) == [True, False, True, True]
    outdoor = (await gw.list_equipment())[1].id
    assert outdoor not in {m.equipment_id for m in await gw.read_measurements()}


async def test_measurements_can_be_filtered_by_equipment(env):
    _, _, gw, _ = env
    base = (await gw.list_equipment())[0].id
    assert {m.equipment_id for m in await gw.read_measurements([base])} == {base}


async def test_describe_is_empty_before_first_read_then_lists_labelled_metrics(env):
    client, _, gw, _ = env
    assert await gw.describe() == [] and client.calls == []
    await gw.read_measurements()
    infos = {(i.equipment_id, i.metric_key.value): i for i in await gw.describe()}
    base, outdoor = [e.id for e in await gw.list_equipment()][:2]
    assert infos[(base, "co2")].unit == "ppm" and infos[(outdoor, "battery")].label == "Batterie"
    assert (base, "battery") not in infos  # la base est sur secteur
    assert client.calls == ["stations"]


async def test_rejected_credentials_stop_all_calls(env):
    client, mono, gw, _ = env
    client.fail_with = CredentialsRejected("refusé")
    with pytest.raises(CredentialsRejected):
        await gw.list_equipment()
    client.fail_with = None
    mono.t += 300
    with pytest.raises(CredentialsRejected):
        await gw.list_equipment()
    assert client.calls == ["stations"]


async def test_throttling_suspends_calls_for_the_requested_time(env):
    client, mono, gw, _ = env
    client.fail_with = ProviderThrottled("limite", retry_after=900)
    with pytest.raises(ProviderThrottled):
        await gw.list_equipment()
    client.fail_with = None
    mono.t += 600
    with pytest.raises(ProviderThrottled):
        await gw.list_equipment()
    mono.t += 400
    assert await gw.list_equipment()


async def test_unavailable_is_retried_next_cycle(env):
    client, mono, gw, _ = env
    client.fail_with = ProviderUnavailable("503")
    with pytest.raises(ProviderUnavailable):
        await gw.list_equipment()
    client.fail_with = None
    mono.t += 300
    assert await gw.list_equipment()


# --- historique ---------------------------------------------------------------------------------------------------


async def test_history_series_reference_is_the_temperature_of_every_module(env):
    _, _, gw, history = env
    ids = [e.id for e in await gw.list_equipment()]
    assert await history.series() == [(i, MetricKey("temperature")) for i in ids]


async def test_history_fetch_returns_backfill_points_strictly_inside_the_interval(env):
    client, _, gw, history = env
    outdoor = (await gw.list_equipment())[1].id
    first, last = (t for t, _ in (client.series["device-2"][0], client.series["device-2"][-1]))
    points = await history.fetch_measurements(outdoor, Instant(first), Instant(last))
    assert points and all(p.origin is Origin.BACKFILL and first < p.instant.epoch < last for p in points)
    assert {str(p.metric_key) for p in points} == {"temperature", "humidity"}


async def test_history_paginates_in_pages_of_1024_values(env):
    client, _, gw, history = env
    base = (await gw.list_equipment())[0].id
    step = 1800
    start = NOW.epoch - 40 * 86400
    client.series["device-1"] = [(start + i * step, [10.0 + i % 5, 800, 50, 30, 1000.0]) for i in range(1500)]
    points = await history.fetch_measurements(base, Instant(start - 1), NOW)
    temperatures = [p for p in points if str(p.metric_key) == "temperature"]
    assert len(temperatures) == 1500
    assert len(client.measure_calls) == 2 and HISTORY_PAGE < 1500
    assert client.measure_calls[1][1] == start + (HISTORY_PAGE - 1) * step + 1  # la page 2 reprend après la page 1


async def test_history_without_data_is_empty_and_for_unknown_equipment_too(env):
    _, _, gw, history = env
    outdoor = (await gw.list_equipment())[1].id
    assert await history.fetch_measurements(outdoor, Instant(1), Instant(2)) == []
    assert await history.fetch_measurements(EquipmentId("weather_inconnu"), Instant(1), NOW) == []


async def test_history_errors_surface_as_domain_errors(env):
    client, _, gw, history = env
    outdoor = (await gw.list_equipment())[1].id
    client.fail_with = ProviderUnavailable("503")
    with pytest.raises(ProviderUnavailable):
        await history.fetch_measurements(outdoor, Instant(1), NOW)


async def test_history_max_days(env):
    assert env[3].max_days == 30


async def test_history_keeps_a_provider_hole_as_a_hole(env):
    client, _, gw, history = env
    outdoor = (await gw.list_equipment())[1].id
    start = NOW.epoch - 3 * 86400
    first, second = range(start, start + 4 * 1800, 1800), range(start + 20 * 1800, start + 24 * 1800, 1800)
    client.series["device-2"] = [(t, [5.0, 90]) for t in [*first, *second]]
    points = await history.fetch_measurements(outdoor, Instant(start - 1), NOW)
    instants = sorted({p.instant.epoch for p in points})
    assert instants == [*first, *second]  # rien n'est comblé ni décalé entre les deux plages
