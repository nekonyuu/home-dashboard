"""Client de l'annuaire des communes contre un faux serveur local (aucun appel réseau réel)."""

import aiohttp
import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer

from app.adapters.outbound.geo.client import GeoClient
from app.domain.errors import ProviderUnavailable
from app.domain.forecast import Place

COMMUNE = {
    "nom": "Ville-Test",
    "codesPostaux": ["12345", "12346"],
    "centre": {"type": "Point", "coordinates": [2.3456, 46.1234]},
}


class Fake:
    def __init__(self):
        self.status = 200
        self.body: object = [COMMUNE]
        self.queries: list[dict] = []

    def app(self):
        app = web.Application()
        app.router.add_get("/communes", self.reply)
        app.router.add_get("/search", self.reply)
        return app

    async def reply(self, request):
        self.queries.append(dict(request.query))
        return web.json_response(self.body, status=self.status)


@pytest.fixture
async def env():
    fake = Fake()
    server = TestServer(fake.app())
    await server.start_server()
    async with aiohttp.ClientSession() as session:
        url = str(server.make_url(""))
        yield fake, GeoClient(session, base_url=url, address_url=url)
    await server.close()


async def test_postal_code_gives_the_communes_with_their_centre_rounded(env):
    fake, client = env
    found = await client.by_postal_code("12345")
    assert [(f.name, f.postal_codes, f.place) for f in found] == [
        ("Ville-Test", ("12345", "12346"), Place(46.12, 2.35))
    ]
    assert fake.queries[0]["codePostal"] == "12345"  # GeoJSON : longitude d'abord, bien remise dans l'ordre


async def test_position_gives_the_commune_that_contains_it_or_none(env):
    fake, client = env
    assert (await client.at(Place(46.12, 2.35))).name == "Ville-Test"
    assert (fake.queries[0]["lat"], fake.queries[0]["lon"]) == ("46.1200", "2.3500")
    fake.body = []  # hors de France : aucune commune
    assert await client.at(Place(10.0, 10.0)) is None
    assert await client.by_postal_code("99999") == []


async def test_unreadable_communes_are_skipped_never_invented(env):
    fake, client = env
    fake.body = [
        {"nom": "Sans centre"},
        {"nom": "", "centre": COMMUNE["centre"]},
        {"centre": COMMUNE["centre"]},
        COMMUNE,
    ]
    assert [f.name for f in await client.by_postal_code("12345")] == ["Ville-Test"]


@pytest.mark.parametrize("status, body", [(500, []), (200, {"message": "x"}), (404, [])])
async def test_errors_are_provider_unavailable_without_the_url(env, status, body):
    fake, client = env
    fake.status, fake.body = status, body
    with pytest.raises(ProviderUnavailable) as exc:
        await client.by_postal_code("12345")
    assert "12345" not in str(exc.value) and "http" not in str(exc.value)


ADDRESS = {
    "type": "Feature",
    "geometry": {"type": "Point", "coordinates": [2.3456, 46.1234]},
    "properties": {"label": "1 Rue du Test 12345 Ville-Test", "city": "Ville-Test", "postcode": "12345"},
}


async def test_address_gives_its_point_and_commune(env):
    fake, client = env
    fake.body = {"features": [{"geometry": ADDRESS["geometry"]}, {"properties": ADDRESS["properties"]}, ADDRESS]}
    found = await client.by_address("1 rue du test")
    assert [(f.name, f.postal_codes, f.place, f.address) for f in found] == [
        ("Ville-Test", ("12345",), Place(46.12, 2.35), "1 Rue du Test 12345 Ville-Test")
    ]
    assert fake.queries[0] == {"q": "1 rue du test", "index": "address", "limit": "5"}


@pytest.mark.parametrize("status, body", [(500, {}), (400, {"code": 400}), (200, [])])
async def test_address_errors_never_carry_the_query(env, status, body):
    fake, client = env
    fake.status, fake.body = status, body
    with pytest.raises(ProviderUnavailable) as exc:
        await client.by_address("1 rue secrète")
    assert "secr" not in str(exc.value) and "http" not in str(exc.value)
