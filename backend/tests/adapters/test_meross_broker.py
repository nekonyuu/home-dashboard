"""Transport MQTT Meross avec un faux ``aiomqtt.Client`` (aucune connexion réelle)."""

import asyncio
import json
from typing import ClassVar

import aiomqtt
import pytest

from app.adapters.outbound.meross import broker as broker_module
from app.adapters.outbound.meross.broker import MqttBroker
from app.adapters.outbound.meross.client import CloudSession
from app.adapters.outbound.meross.protocol import ELECTRICITY, SessionRejected, md5
from app.domain.errors import ProviderUnavailable

SESSION = CloudSession("tok", "k3y", "42", "https://iotx.test", "mqtt.test")


class Message:
    def __init__(self, payload):
        self.payload = payload


class FakeClient:
    """Répond à chaque publication avec un GETACK (sauf pour les uuid de ``mute``)."""

    instances: ClassVar[list["FakeClient"]] = []
    connect_error: Exception | None = None
    mute: ClassVar[set[str]] = set()
    garbage = False

    def __init__(self, **kwargs):
        self.kwargs = kwargs
        self.published: list[tuple[str, dict]] = []
        self.subscribed = None
        self.queue: asyncio.Queue = asyncio.Queue()
        FakeClient.instances.append(self)

    async def __aenter__(self):
        if FakeClient.connect_error:
            raise FakeClient.connect_error
        return self

    async def __aexit__(self, *exc):
        return False

    async def subscribe(self, topics):
        self.subscribed = topics

    async def publish(self, topic, payload):
        packet = json.loads(payload)
        self.published.append((topic, packet))
        uuid = topic.split("/")[2]
        if self.garbage:
            await self.queue.put(Message(b"\xff not json"))
            await self.queue.put(Message(json.dumps({"header": {}}).encode()))
        if uuid in FakeClient.mute:
            return
        reply = {
            "header": {"messageId": packet["header"]["messageId"], "method": "GETACK"},
            "payload": {"electricity": {"power": 1000}},
        }
        await self.queue.put(Message(json.dumps(reply).encode()))

    @property
    def messages(self):
        async def gen():
            while True:
                yield await self.queue.get()

        return gen()


@pytest.fixture(autouse=True)
def fake_client(monkeypatch):
    FakeClient.instances, FakeClient.connect_error, FakeClient.mute, FakeClient.garbage = [], None, set(), False
    monkeypatch.setattr(broker_module.aiomqtt, "Client", FakeClient)
    return FakeClient


async def test_requests_are_signed_published_and_replies_matched_by_message_id():
    replies = await MqttBroker().exchange(SESSION, [("u1", ELECTRICITY), ("u2", ELECTRICITY)])
    client = FakeClient.instances[0]
    assert set(replies) == {("u1", ELECTRICITY), ("u2", ELECTRICITY)}
    assert [t for t, _ in client.published] == ["/appliance/u1/subscribe", "/appliance/u2/subscribe"]
    header = client.published[0][1]["header"]
    assert header["sign"] == md5(f"{header['messageId']}k3y{header['timestamp']}")
    assert header["from"] in [t for t, _ in client.subscribed]  # on écoute là où on demande la réponse
    assert client.kwargs["username"] == "42" and client.kwargs["password"] == md5("42k3y")
    assert client.kwargs["hostname"] == "mqtt.test" and client.kwargs["port"] == 443


async def test_missing_replies_are_not_an_error():
    FakeClient.mute = {"u2"}
    replies = await MqttBroker(reply_timeout=0.05).exchange(SESSION, [("u1", ELECTRICITY), ("u2", ELECTRICITY)])
    assert set(replies) == {("u1", ELECTRICITY)}


async def test_garbage_and_unknown_messages_are_ignored():
    FakeClient.garbage = True
    replies = await MqttBroker().exchange(SESSION, [("u1", ELECTRICITY)])
    assert set(replies) == {("u1", ELECTRICITY)}


@pytest.mark.parametrize("code", [4, 5])
async def test_authentication_refusal_invalidates_the_session(code):
    FakeClient.connect_error = aiomqtt.MqttCodeError(code)
    with pytest.raises(SessionRejected):
        await MqttBroker().exchange(SESSION, [("u1", ELECTRICITY)])


@pytest.mark.parametrize("error", [aiomqtt.MqttCodeError(3), aiomqtt.MqttError("x"), OSError("réseau"), TimeoutError()])
async def test_other_failures_are_unavailable_without_leaking_details(error):
    FakeClient.connect_error = error
    with pytest.raises(ProviderUnavailable) as err:
        await MqttBroker().exchange(SESSION, [("u1", ELECTRICITY)])
    assert "k3y" not in str(err.value) and "tok" not in str(err.value)
