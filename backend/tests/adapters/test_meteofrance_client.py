"""Client HTTP contre un faux serveur Météo-France local (aucun appel réseau réel)."""

import json
from pathlib import Path

import aiohttp
import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer

from app.adapters.outbound.meteofrance.client import MeteoFranceClient
from app.domain.errors import CredentialsRejected, ProviderThrottled, ProviderUnavailable

FIXTURE = json.loads((Path(__file__).parents[1] / "fixtures" / "meteofrance_anonymized.json").read_text("utf-8"))
TOKEN = "jeton-secret-de-test"


class Fake:
    def __init__(self):
        self.status = 200
        self.headers: dict = {}
        self.body: object = None
        self.queries: list[dict] = []

    def app(self):
        app = web.Application()
        app.router.add_get("/rain", lambda r: self.reply(r, FIXTURE["rain"]))
        app.router.add_get("/forecast", lambda r: self.reply(r, FIXTURE["forecast"]))
        return app

    async def reply(self, request, default):
        self.queries.append(dict(request.query))
        if self.body == "not-json":
            return web.Response(text="<html>", status=self.status)
        return web.json_response(
            self.body if self.body is not None else default, status=self.status, headers=self.headers
        )


@pytest.fixture
async def env():
    fake = Fake()
    server = TestServer(fake.app())
    await server.start_server()
    async with aiohttp.ClientSession() as session:
        yield fake, MeteoFranceClient(session, TOKEN, base_url=str(server.make_url("")))
    await server.close()


async def test_rain_and_forecast_send_place_language_and_token(env):
    fake, client = env
    assert (await client.rain(48.123456, 2.9))["updated_on"] == FIXTURE["rain"]["updated_on"]
    assert "daily_forecast" in await client.forecast(48.123456, 2.9)
    assert fake.queries[0] == {"lat": "48.1235", "lon": "2.9000", "lang": "fr", "token": TOKEN}


@pytest.mark.parametrize(
    ("status", "headers", "error"),
    [
        (401, {}, CredentialsRejected),
        (403, {}, CredentialsRejected),
        (429, {"Retry-After": "90"}, ProviderThrottled),
        (500, {}, ProviderUnavailable),
        (503, {}, ProviderUnavailable),
    ],
)
async def test_http_errors_map_to_domain_errors_without_leaking_the_token(env, status, headers, error):
    fake, client = env
    fake.status, fake.headers, fake.body = status, headers, {"error": "x"}
    with pytest.raises(error) as caught:
        await client.rain(48.0, 2.0)
    assert TOKEN not in str(caught.value) and "lat=" not in str(caught.value)
    if error is ProviderThrottled:
        assert caught.value.retry_after == 90


async def test_unreadable_or_unexpected_body_is_unavailable(env):
    fake, client = env
    fake.body = "not-json"
    with pytest.raises(ProviderUnavailable):
        await client.rain(48.0, 2.0)
    fake.body = ["liste"]
    with pytest.raises(ProviderUnavailable):
        await client.rain(48.0, 2.0)


async def test_unreachable_server_is_unavailable_and_does_not_leak_the_url():
    async with aiohttp.ClientSession() as session:
        client = MeteoFranceClient(session, TOKEN, base_url="http://127.0.0.1:9")
        with pytest.raises(ProviderUnavailable) as caught:
            await client.forecast(48.0, 2.0)
    assert TOKEN not in str(caught.value) and "127.0.0.1" not in str(caught.value)
