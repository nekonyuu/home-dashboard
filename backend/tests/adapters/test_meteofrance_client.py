"""Client sur le wrapper ``meteofrance-api`` : doublure du wrapper, et faux serveur local (aucun appel réseau réel)."""

import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest
import requests
from meteofrance_api.model import Forecast, Rain

from app.adapters.outbound.meteofrance import client as client_module
from app.adapters.outbound.meteofrance.client import MeteoFranceClient
from app.domain.errors import CredentialsRejected, ProviderThrottled, ProviderUnavailable

FIXTURE = json.loads((Path(__file__).parents[1] / "fixtures" / "meteofrance_anonymized.json").read_text("utf-8"))


def http_error(status: int, headers: dict | None = None) -> requests.HTTPError:
    response = requests.Response()
    response.status_code = status
    response.headers.update(headers or {})
    response.url = "https://exemple.invalide/rain?token=jeton-secret&lat=48.0"
    return requests.HTTPError(f"{status} pour {response.url}", response=response)


class FakeWrapper:
    def __init__(self):
        self.error: Exception | None = None
        self.result: object = None
        self.calls: list[tuple] = []

    def _answer(self, name, latitude, longitude, language, default):
        self.calls.append((name, latitude, longitude, language))
        if self.error is not None:
            raise self.error
        return default if self.result is None else self.result

    def get_rain(self, latitude, longitude, language="fr"):
        return self._answer("rain", latitude, longitude, language, Rain(FIXTURE["rain"]))

    def get_forecast(self, latitude, longitude, language="fr"):
        return self._answer("forecast", latitude, longitude, language, Forecast(FIXTURE["forecast"]))


@pytest.fixture
def env():
    wrapper = FakeWrapper()
    return wrapper, MeteoFranceClient(wrapper)


async def test_rain_and_forecast_give_the_raw_payloads_for_the_asked_place_in_french(env):
    wrapper, client = env
    assert (await client.rain(48.12, 2.9))["updated_on"] == FIXTURE["rain"]["updated_on"]
    assert "daily_forecast" in await client.forecast(48.12, 2.9)
    assert wrapper.calls == [("rain", 48.12, 2.9, "fr"), ("forecast", 48.12, 2.9, "fr")]


@pytest.mark.parametrize(
    ("status", "headers", "error"),
    [
        (401, {}, CredentialsRejected),
        (403, {}, CredentialsRejected),
        (429, {"Retry-After": "90"}, ProviderThrottled),
        (429, {}, ProviderThrottled),
        (500, {}, ProviderUnavailable),
        (503, {}, ProviderUnavailable),
    ],
)
async def test_http_errors_map_to_domain_errors_without_leaking_the_url(env, status, headers, error):
    wrapper, client = env
    wrapper.error = http_error(status, headers)
    with pytest.raises(error) as caught:
        await client.rain(48.0, 2.0)
    assert (
        "jeton-secret" not in str(caught.value) and "lat=" not in str(caught.value) and "http" not in str(caught.value)
    )
    if error is ProviderThrottled:
        assert caught.value.retry_after == (90 if headers else client_module.DEFAULT_THROTTLE)


@pytest.mark.parametrize(
    "failure", [requests.ConnectionError("http://x/?token=jeton-secret"), requests.Timeout("lent"), ValueError("JSON")]
)
async def test_network_and_decoding_failures_are_unavailable(env, failure):
    wrapper, client = env
    wrapper.error = failure
    with pytest.raises(ProviderUnavailable) as caught:
        await client.forecast(48.0, 2.0)
    assert "jeton-secret" not in str(caught.value)


async def test_an_unexpected_result_is_unavailable(env):
    wrapper, client = env
    wrapper.result = object()  # pas d'objet du wrapper : rien d'exploitable
    with pytest.raises(ProviderUnavailable):
        await client.rain(48.0, 2.0)


class _Server:
    """Faux Météo-France local en HTTP : sert la fixture, ou ne répond jamais (délai)."""

    def __init__(self, stall: bool):
        stall_flag = stall

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                if stall_flag:
                    threading.Event().wait(5)
                    return
                body = json.dumps(FIXTURE["rain"]).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        self.httpd = HTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return f"http://127.0.0.1:{self.httpd.server_port}"

    def __exit__(self, *exc):
        self.httpd.shutdown()
        self.httpd.server_close()


async def test_the_real_wrapper_gets_a_timeout_from_our_adapter_and_never_hangs(monkeypatch):
    """Le wrapper n'impose aucun délai : sans notre adaptateur, ce serveur muet bloquerait le thread."""
    monkeypatch.setattr(client_module, "TIMEOUT", 0.3)
    with _Server(stall=True) as base:
        wrapper = client_module._wrapper()
        wrapper.session.host = base  # le seul réglage de test : l'hôte (http), le reste est le vrai code
        wrapper.session.mount("http://", client_module._TimeoutAdapter())
        with pytest.raises(ProviderUnavailable) as caught:
            await MeteoFranceClient(wrapper).rain(48.0, 2.0)
    assert "127.0.0.1" not in str(caught.value) and "Timeout" in str(caught.value)


async def test_the_real_wrapper_end_to_end_against_a_local_server():
    with _Server(stall=False) as base:
        wrapper = client_module._wrapper()
        wrapper.session.host = base
        wrapper.session.mount("http://", client_module._TimeoutAdapter())
        payload = await MeteoFranceClient(wrapper).rain(48.0, 2.0)
    assert payload["updated_on"] == FIXTURE["rain"]["updated_on"]
