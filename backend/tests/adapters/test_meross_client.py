"""Client Meross contre un faux cloud local (aucun appel réseau réel) et un faux broker MQTT."""

import base64
import json

import aiohttp
import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer

from app.adapters.outbound.fake import InMemoryTokenStore
from app.adapters.outbound.meross.client import PROVIDER, CloudSession, MerossClient
from app.adapters.outbound.meross.protocol import (
    APP_SECRET,
    CONSUMPTION_X,
    ELECTRICITY,
    SessionRejected,
    cloud_body,
    device_packet,
    md5,
)
from app.domain.errors import CredentialsRejected, ProviderThrottled, ProviderUnavailable
from tests import meross_fixture as fx

PASSWORD = "p@ss*word"


class FakeCloud:
    """Serveur Meross minimal : vérifie la signature et le mot de passe haché, compte les connexions."""

    def __init__(self):
        self.logins = 0
        self.dev_lists = 0
        self.sign_in_status = 0
        self.sign_in_data: dict | None = None
        self.dev_list_status = 0
        self.http_status = 200
        self.headers: dict = {}
        self.seen_params: dict = {}
        self.redirect_to: str | None = None

    def app(self):
        app = web.Application()
        app.router.add_post("/v1/Auth/signIn", self.sign_in)
        app.router.add_post("/v1/Device/devList", self.dev_list)
        return app

    async def _check(self, request):
        body = await request.json()
        expected = md5(f"{APP_SECRET}{body['timestamp']}{body['nonce']}{body['params']}")
        assert body["sign"] == expected, "signature invalide"
        return json.loads(base64.b64decode(body["params"]))

    async def sign_in(self, request):
        self.logins += 1
        self.seen_params = await self._check(request)
        if self.http_status != 200:
            return web.Response(status=self.http_status, headers=self.headers)
        if self.redirect_to and self.logins == 1:
            return web.json_response({"apiStatus": 1030, "data": {"apiDomain": self.redirect_to}})
        if self.sign_in_status:
            return web.json_response({"apiStatus": self.sign_in_status, "info": "Wrong password"})
        data = self.sign_in_data or {"token": "tok", "key": "k3y", "userId": 42, "mqttDomain": "mqtt.test"}
        return web.json_response({"apiStatus": 0, "data": data})

    async def dev_list(self, request):
        self.dev_lists += 1
        await self._check(request)
        assert request.headers["Authorization"] == "Basic tok"
        if self.dev_list_status:
            return web.json_response({"apiStatus": self.dev_list_status})
        return web.json_response({"apiStatus": 0, "data": fx.devices()})


class FakeBroker:
    def __init__(self):
        self.requests: list = []
        self.sessions: list[CloudSession] = []
        self.reject = False
        self.error: Exception | None = None
        self.drop: set[str] = set()

    async def exchange(self, session, requests):
        self.requests.append(list(requests))
        self.sessions.append(session)
        if self.reject:
            raise SessionRejected
        if self.error:
            raise self.error
        out = {}
        for uuid, ns in requests:
            if uuid in self.drop:
                continue
            reply = fx.replies(uuid).get(ns)
            if reply:
                out[(uuid, ns)] = {"header": {**reply["header"], "method": "GETACK"}, "payload": reply["payload"]}
        out[("device-1", "Appliance.Control.ToggleX")] = {"header": {"method": "ERROR"}, "payload": {"error": {}}}
        return out


class Mono:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


@pytest.fixture
async def env():
    cloud, broker, store, mono = FakeCloud(), FakeBroker(), InMemoryTokenStore(), Mono()
    server = TestServer(cloud.app())
    await server.start_server()
    async with aiohttp.ClientSession() as http:
        client = MerossClient(
            http, "a@example.invalid", PASSWORD, "eu", store, broker,
            api_origin=str(server.make_url("")).rstrip("/"), monotonic=mono,
        )  # fmt: skip
        yield cloud, broker, store, mono, client
    await server.close()


# -- protocole -------------------------------------------------------------------------------------------------


def test_packet_signature_is_md5_of_id_key_and_timestamp():
    p = device_packet("secret-key", ELECTRICITY, "/app/1-2/subscribe", now=1700000000.25)
    h = p["header"]
    assert h["sign"] == md5(f"{h['messageId']}secret-key1700000000") and h["timestampMs"] == 250
    assert h["method"] == "GET" and h["from"] == "/app/1-2/subscribe" and p["payload"] == {}


def test_cloud_body_signature_and_params_round_trip():
    body = cloud_body({"a": 1}, secret="s", now_ms=5, nonce="n")
    assert body["sign"] == md5(f"s5n{body['params']}")
    assert json.loads(base64.b64decode(body["params"])) == {"a": 1}


# -- session ---------------------------------------------------------------------------------------------------


async def test_login_hashes_the_password_and_saves_the_session_first(env):
    cloud, _, store, _, client = env
    assert len(await client.devices()) == 7
    assert cloud.seen_params["password"] == md5(PASSWORD) and PASSWORD not in json.dumps(cloud.seen_params)
    assert cloud.seen_params["encryption"] == 1
    saved = CloudSession.loads(store.tokens[PROVIDER])
    assert saved and (saved.token, saved.key, saved.user_id, saved.mqtt) == ("tok", "k3y", "42", "mqtt.test")


async def test_stored_session_is_reused_without_login(env):
    cloud, _, store, _, client = env
    await client.devices()
    await client.devices()
    assert cloud.logins == 1 and cloud.dev_lists == 2
    # redémarrage : nouveau client, même stockage
    async with aiohttp.ClientSession() as http:
        again = MerossClient(http, "a@example.invalid", PASSWORD, "eu", store, FakeBroker(), api_origin=client._origin)
        assert len(await again.devices()) == 7
    assert cloud.logins == 1


async def test_region_redirect_is_followed_once(env):
    cloud, _, store, _, client = env
    cloud.redirect_to = client._origin
    await client.devices()
    assert cloud.logins == 2 and CloudSession.loads(store.tokens[PROVIDER]).api == client._origin


@pytest.mark.parametrize("status", [1004, 1005, 1008, 5000])
async def test_any_refused_login_stops_for_good(env, status):
    cloud, _, store, mono, client = env
    cloud.sign_in_status = status
    with pytest.raises(CredentialsRejected) as err:
        await client.devices()
    assert PASSWORD not in str(err.value) and "a@example" not in str(err.value)
    mono.t += 10**6
    with pytest.raises(CredentialsRejected):
        await client.devices()
    assert cloud.logins == 1 and PROVIDER not in store.tokens  # pas de session enregistrée, pas de nouvel essai


async def test_login_reply_without_the_needed_fields_is_unavailable_not_a_ban(env):
    cloud, _, _, mono, client = env
    cloud.sign_in_data = {"token": "tok"}
    with pytest.raises(ProviderUnavailable):
        await client.devices()
    cloud.sign_in_data = None
    mono.t += 4000
    assert await client.devices()  # pas d'arrêt définitif pour une réponse mal formée


async def test_stale_session_is_forgotten_and_login_is_limited_to_once_an_hour(env):
    cloud, _, store, mono, client = env
    await client.devices()
    cloud.dev_list_status = 1019  # jeton périmé
    with pytest.raises(ProviderUnavailable):
        await client.devices()
    assert store.tokens[PROVIDER] == ""  # session oubliée
    cloud.dev_list_status = 0
    mono.t += 60
    with pytest.raises(ProviderUnavailable):  # reconnexion trop rapprochée : on attend, on ne martèle pas le cloud
        await client.devices()
    assert cloud.logins == 1
    mono.t += 3600
    assert await client.devices() and cloud.logins == 2


async def test_http_errors_map_to_domain_errors(env):
    cloud, _, _, _, client = env
    cloud.http_status = 503
    with pytest.raises(ProviderUnavailable):
        await client.devices()
    cloud.http_status, cloud.headers = 429, {"Retry-After": "120"}
    client._last_login = None
    with pytest.raises(ProviderThrottled) as err:
        await client.devices()
    assert err.value.retry_after == 120


async def test_unreachable_cloud_is_unavailable():
    async with aiohttp.ClientSession() as http:
        client = MerossClient(http, "a@example.invalid", PASSWORD, "eu", InMemoryTokenStore(), FakeBroker(),
                              api_origin="http://127.0.0.1:1")  # fmt: skip
        with pytest.raises(ProviderUnavailable):
            await client.devices()


# -- lecture MQTT ----------------------------------------------------------------------------------------------


async def test_read_asks_every_namespace_of_every_plug_and_keeps_only_acks(env):
    _, broker, _, _, client = env
    out = await client.read(["device-1", "device-2"], [ELECTRICITY, CONSUMPTION_X])
    assert broker.requests == [[(u, n) for u in ("device-1", "device-2") for n in (ELECTRICITY, CONSUMPTION_X)]]
    assert set(out) == {"device-1", "device-2"} and set(out["device-1"]) == {ELECTRICITY, CONSUMPTION_X}
    assert out["device-1"][ELECTRICITY]["payload"]["electricity"]["voltage"]
    assert broker.sessions[0].user_id == "42"


async def test_silent_plug_is_absent_from_the_result(env):
    _, broker, _, _, client = env
    broker.drop.add("device-1")
    assert set(await client.read(["device-1", "device-2"], [ELECTRICITY])) == {"device-2"}


async def test_nothing_to_read_makes_no_call(env):
    cloud, broker, _, _, client = env
    assert await client.read([], [ELECTRICITY]) == {} and broker.requests == [] and cloud.logins == 0


async def test_broker_refusing_the_session_forgets_it(env):
    cloud, broker, store, mono, client = env
    await client.devices()
    broker.reject = True
    with pytest.raises(ProviderUnavailable):
        await client.read(["device-1"], [ELECTRICITY])
    assert store.tokens[PROVIDER] == ""
    broker.reject = False
    mono.t += 3600
    assert (await client.read(["device-1"], [ELECTRICITY]))["device-1"] and cloud.logins == 2


async def test_broker_failure_propagates_as_unavailable(env):
    _, broker, store, _, client = env
    broker.error = ProviderUnavailable("broker Meross : TimeoutError")
    with pytest.raises(ProviderUnavailable):
        await client.read(["device-1"], [ELECTRICITY])
    assert store.tokens[PROVIDER]  # une panne réseau ne casse pas la session


def test_session_serialisation_rejects_garbage():
    assert CloudSession.loads(None) is None and CloudSession.loads("") is None
    assert CloudSession.loads("{") is None and CloudSession.loads('{"token": "x"}') is None
    ok = CloudSession("t", "k", "1", "https://a", "m")
    assert CloudSession.loads(ok.dumps()) == ok
