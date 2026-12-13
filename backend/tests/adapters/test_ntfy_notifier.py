"""Adaptateur ntfy contre un faux serveur local (aucun appel réseau réel)."""

import aiohttp
import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer

from app.adapters.outbound.ntfy.notifier import NtfyNotifier
from app.domain.alerts import Notification, NotifyTarget
from app.domain.errors import NotificationFailed

NOTE = Notification("Eau chaude trop froide", "Le ballon est à 38,0 °C. Vérifiez é à ç.", priority=4, tags=("warning",))


class Fake:
    def __init__(self, status=200):
        self.status = status
        self.bodies = []
        self.paths = []

    def app(self):
        app = web.Application()
        app.router.add_post("/", self.publish)
        return app

    async def publish(self, request):
        self.paths.append(request.path)
        self.bodies.append(await request.json())
        return web.json_response({"id": "x"}, status=self.status)


async def with_server(fake):
    server = TestServer(fake.app())
    await server.start_server()
    return server


async def test_publishes_json_with_utf8_title_and_message():
    fake = Fake()
    server = await with_server(fake)
    try:
        async with aiohttp.ClientSession() as session:
            await NtfyNotifier(session).send(NotifyTarget(str(server.make_url("")).rstrip("/"), "maison-1"), NOTE)
    finally:
        await server.close()
    assert fake.bodies == [
        {
            "topic": "maison-1",
            "title": "Eau chaude trop froide",
            "message": "Le ballon est à 38,0 °C. Vérifiez é à ç.",
            "priority": 4,
            "tags": ["warning"],
        }
    ]
    assert fake.paths == ["/"]


@pytest.mark.parametrize("status", [401, 403, 429, 500])
async def test_refusal_is_reported_without_the_address(status):
    server = await with_server(Fake(status))
    url = str(server.make_url("")).rstrip("/")
    try:
        async with aiohttp.ClientSession() as session:
            with pytest.raises(NotificationFailed) as err:
                await NtfyNotifier(session).send(NotifyTarget(url, "secret-topic"), NOTE)
    finally:
        await server.close()
    assert f"HTTP {status}" in str(err.value)
    assert url not in str(err.value) and "secret-topic" not in str(err.value)


async def test_unreachable_server_is_a_notification_failure():
    server = await with_server(Fake())
    url = str(server.make_url("")).rstrip("/")
    await server.close()  # plus personne n'écoute
    async with aiohttp.ClientSession() as session:
        with pytest.raises(NotificationFailed, match="injoignable") as err:
            await NtfyNotifier(session).send(NotifyTarget(url, "t"), NOTE)
    assert url not in str(err.value)
