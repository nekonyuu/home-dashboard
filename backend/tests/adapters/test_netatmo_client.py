"""Client HTTP contre un faux serveur Netatmo local (aucun appel réseau réel)."""

import aiohttp
import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer

from app.adapters.outbound.fake import InMemoryTokenStore
from app.adapters.outbound.netatmo.client import PROVIDER, NetatmoClient
from app.domain.errors import CredentialsRejected, ProviderThrottled, ProviderUnavailable
from tests import netatmo_fixture as fx


class Fake:
    """Serveur Netatmo minimal : refresh token tournant, jeton d'accès à durée limitée."""

    def __init__(self):
        self.valid_refresh = {"stored-1"}
        self.counter = 0
        self.token_status = 200
        self.token_error = None
        self.api_status = 200
        self.api_error: dict | None = None
        self.api_headers: dict = {}
        self.refresh_seen: list[str] = []
        self.auth_seen: list[str] = []
        self.expired_access: set[str] = set()
        self.expires_in = 10800

    def app(self):
        app = web.Application()
        app.router.add_post("/oauth2/token", self.token)
        app.router.add_get("/api/getstationsdata", self.stations)
        app.router.add_get("/api/getmeasure", self.measure)
        return app

    async def token(self, request):
        form = await request.post()
        presented = form["refresh_token"]
        self.refresh_seen.append(presented)
        if self.token_status != 200:
            return web.json_response({"error": self.token_error or "x"}, status=self.token_status)
        if presented not in self.valid_refresh:
            return web.json_response({"error": "invalid_grant"}, status=400)
        self.valid_refresh.discard(presented)  # l'ancien jeton est invalidé
        self.counter += 1
        new = f"refresh-{self.counter}"
        self.valid_refresh.add(new)
        return web.json_response(
            {"access_token": f"access-{self.counter}", "refresh_token": new, "expires_in": self.expires_in}
        )

    async def _api(self, request, body):
        auth = request.headers["Authorization"]
        self.auth_seen.append(auth)
        if auth.removeprefix("Bearer ") in self.expired_access:
            return web.json_response({"error": {"code": 3, "message": "Access token expired"}}, status=403)
        if self.api_status != 200:
            return web.json_response({"error": self.api_error or {}}, status=self.api_status, headers=self.api_headers)
        return web.json_response({"body": body})

    async def stations(self, request):
        return await self._api(request, {"devices": fx.stations()})

    async def measure(self, request):
        self.last_query = dict(request.query)
        return await self._api(request, [{"beg_time": 100, "step_time": 1800, "value": [[1.5, 80]]}])


class Mono:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


@pytest.fixture
async def env():
    fake, store, mono = Fake(), InMemoryTokenStore({PROVIDER: "stored-1"}), Mono()
    server = TestServer(fake.app())
    await server.start_server()
    async with aiohttp.ClientSession() as session:
        client = NetatmoClient(
            session, "cid", "csecret", store, "bootstrap", base_url=str(server.make_url("")), monotonic=mono
        )
        yield fake, store, mono, client
    await server.close()


async def test_stations_are_returned_and_the_new_refresh_token_is_stored(env):
    fake, store, _, client = env
    assert len(await client.stations()) == 1
    assert store.tokens[PROVIDER] == "refresh-1" and fake.auth_seen == ["Bearer access-1"]
    assert fake.refresh_seen == ["stored-1"]  # le jeton d'amorçage n'est pas utilisé quand un jeton est enregistré


async def test_access_token_is_reused_until_it_expires(env):
    fake, store, mono, client = env
    await client.stations()
    await client.stations()
    assert len(fake.refresh_seen) == 1
    mono.t += fake.expires_in  # au-delà de l'échéance (marge comprise)
    await client.stations()
    assert fake.refresh_seen == ["stored-1", "refresh-1"] and store.tokens[PROVIDER] == "refresh-2"


async def test_bootstrap_token_is_used_when_nothing_is_stored(env):
    fake, store, _, client = env
    store.tokens.clear()
    fake.valid_refresh = {"bootstrap"}
    await client.stations()
    assert fake.refresh_seen == ["bootstrap"] and store.tokens[PROVIDER] == "refresh-1"


async def test_stale_stored_token_falls_back_to_bootstrap_once(env):
    fake, store, _, client = env
    fake.valid_refresh = {"bootstrap"}  # le jeton enregistré n'est plus valable, celui du .env si
    await client.stations()
    assert fake.refresh_seen == ["stored-1", "bootstrap"] and store.tokens[PROVIDER] == "refresh-1"


async def test_invalid_grant_everywhere_is_credentials_rejected(env):
    fake, store, _, client = env
    fake.valid_refresh = set()
    with pytest.raises(CredentialsRejected):
        await client.stations()
    assert len(fake.refresh_seen) == 2 and store.saves == []


async def test_no_token_at_all_is_credentials_rejected(env):
    fake, store, _, client = env
    store.tokens.clear()
    client._bootstrap = None
    with pytest.raises(CredentialsRejected):
        await client.stations()
    assert fake.refresh_seen == []


async def test_expired_access_token_is_renewed_once_then_the_call_is_retried(env):
    fake, store, _, client = env
    await client.stations()
    fake.expired_access.add("access-1")
    assert len(await client.stations()) == 1
    assert fake.auth_seen[-2:] == ["Bearer access-1", "Bearer access-2"] and store.tokens[PROVIDER] == "refresh-2"


async def test_access_still_refused_after_renewal_is_credentials_rejected(env):
    fake, _, _, client = env
    fake.api_status, fake.api_error = 403, {"code": 2}
    with pytest.raises(CredentialsRejected):
        await client.stations()
    assert len(fake.refresh_seen) == 2  # une seule tentative de renouvellement de plus


async def test_usage_limit_is_throttled_with_retry_after(env):
    fake, _, _, client = env
    fake.api_status, fake.api_error, fake.api_headers = 429, {"code": 26}, {"Retry-After": "900"}
    with pytest.raises(ProviderThrottled) as exc:
        await client.stations()
    assert exc.value.retry_after == 900
    fake.api_status, fake.api_headers = 403, {}
    with pytest.raises(ProviderThrottled) as exc:  # code 26 en HTTP 403 : même chose, délai par défaut
        await client.stations()
    assert exc.value.retry_after >= 300


async def test_server_errors_are_unavailable(env):
    fake, _, _, client = env
    fake.api_status = 503
    with pytest.raises(ProviderUnavailable):
        await client.stations()


async def test_token_endpoint_server_error_is_unavailable_and_keeps_the_stored_token(env):
    fake, store, _, client = env
    fake.token_status = 500
    with pytest.raises(ProviderUnavailable):
        await client.stations()
    assert store.tokens[PROVIDER] == "stored-1"


async def test_invalid_client_is_credentials_rejected_without_a_second_try(env):
    fake, _, _, client = env
    fake.token_status, fake.token_error = 401, "invalid_client"
    with pytest.raises(CredentialsRejected):
        await client.stations()
    assert fake.refresh_seen == ["stored-1"]


async def test_measure_sends_the_expected_query(env):
    fake, _, _, client = env
    blocks = await client.measure("dev", "mod", ["Temperature", "Humidity"], 10, 20, limit=5)
    assert blocks[0]["value"] == [[1.5, 80]]
    assert fake.last_query == {
        "device_id": "dev",
        "module_id": "mod",
        "scale": "30min",
        "type": "Temperature,Humidity",
        "date_begin": "10",
        "date_end": "20",
        "limit": "5",
        "real_time": "true",
    }
    await client.measure("dev", None, ["Temperature"], 10, 20)
    assert "module_id" not in fake.last_query


async def test_errors_never_contain_secrets(env):
    fake, _, _, client = env
    fake.valid_refresh = set()
    with pytest.raises(CredentialsRejected) as exc:
        await client.stations()
    assert not any(secret in str(exc.value) for secret in ("stored-1", "bootstrap", "csecret"))
