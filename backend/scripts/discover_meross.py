"""Découverte des prises connectées Meross (MSS315 : mesure d'énergie), lecture seule.

Voir docs/meross-discovery.md. L'API Meross n'est pas documentée : le protocole ci-dessous (signature, routes,
espaces de noms) vient de mémoire des projets communautaires et est À CONFIRMER par cette sonde, rien n'est supposé.

Usage (depuis backend/, identifiants dans ../.env, jamais en ligne de commande) :
    set -a && source ../.env && set +a && uv run python scripts/discover_meross.py
    # avec le chemin cloud MQTT (nécessite paho-mqtt, non ajouté au projet) :
    set -a && source ../.env && set +a && uv run --with paho-mqtt python scripts/discover_meross.py --mqtt

Variables :
- MEROSS_EMAIL, MEROSS_PASSWORD   compte Meross (l'appli mobile)
- MEROSS_REGION                   eu (défaut), us ou ap : domaine d'API ; une redirection de région est suivie une fois
- MEROSS_DEVICE_HOSTS             optionnel : adresses IP locales des prises, séparées par des virgules (chemin local HTTP)
- MEROSS_APP_SECRET               optionnel : constante de signature de l'appli, si celle du script est refusée

Prudence : le cloud Meross limite les connexions et peut verrouiller un compte. La sonde ne fait qu'UN login, enregistre
le jeton dans backend/.meross_session (600, hors git) et le réutilise aux essais suivants. Toute erreur d'API arrête la
sonde immédiatement, sans nouvelle tentative : ne pas relancer en boucle.

Appels, espacés :
- POST /v1/Auth/signIn (une fois, sauf session enregistrée), POST /v1/Device/devList
- par prise, en local (HTTP) et/ou via MQTT : Appliance.System.All, Appliance.System.Ability,
  Appliance.Control.Electricity, Appliance.Control.ConsumptionX (tous en GET)

Sorties : discover_meross_output.json (BRUT, hors git, 600) et tests/fixtures/meross_anonymized.json
(à relire avant commit). `--refixture` régénère la fixture depuis le dump, sans réseau.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import json
import os
import re
import secrets
import ssl
import sys
import threading
import time
from pathlib import Path
from typing import Any

import aiohttp

# Constante de signature de l'appli mobile telle que la citent les projets communautaires : à confirmer.
DEFAULT_APP_SECRET = "23x17ahWarFH6w29"
API_DOMAINS = {"eu": "iotx-eu.meross.com", "us": "iotx-us.meross.com", "ap": "iotx-ap.meross.com"}
PAUSE = 2.0  # secondes entre deux appels
QUERIES = (
    "Appliance.System.All",
    "Appliance.System.Ability",
    "Appliance.Control.Electricity",
    "Appliance.Control.ConsumptionX",
)

BACKEND_DIR = Path(__file__).resolve().parent.parent
RAW_OUTPUT = BACKEND_DIR / "discover_meross_output.json"
FIXTURE_OUTPUT = BACKEND_DIR / "tests" / "fixtures" / "meross_anonymized.json"
SESSION_FILE = BACKEND_DIR / ".meross_session"

_SENSITIVE_KEYS = {
    "email",
    "userId",
    "token",
    "key",
    "devName",
    "domain",
    "reservedDomain",
    "server",
    "port",
    "secondServer",
    "secondPort",
    "innerIp",
    "ssid",
    "bssid",
    "gateway",
    "latitude",
    "longitude",
    "from",
    "sign",
    "messageId",
    "bindTime",
    "timezone",
}
_UUID = re.compile(r"\b[0-9a-fA-F]{32}\b")
_MAC = re.compile(r"\b[0-9a-fA-F]{2}(?::[0-9a-fA-F]{2}){5}\b")
_IPV4 = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}\b")
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+")


class Stop(Exception):
    """Arrêt de la sonde (erreur d'API, identifiants refusés ou limitation)."""


# --- signature et paquets -------------------------------------------------------------------------------------


def md5(text: str) -> str:
    return hashlib.md5(text.encode()).hexdigest()


def sign_cloud(secret: str, timestamp_ms: int, nonce: str, params_b64: str) -> str:
    return md5(f"{secret}{timestamp_ms}{nonce}{params_b64}")


def cloud_body(secret: str, params: dict[str, Any]) -> dict[str, Any]:
    """Corps d'une requête cloud : paramètres JSON encodés en base64 + signature."""
    params_b64 = base64.b64encode(json.dumps(params, separators=(",", ":")).encode()).decode()
    ts = int(time.time() * 1000)
    nonce = secrets.token_hex(8)
    return {"params": params_b64, "sign": sign_cloud(secret, ts, nonce, params_b64), "timestamp": ts, "nonce": nonce}


def device_packet(key: str, namespace: str, from_: str, method: str = "GET", payload: dict | None = None) -> dict:
    """Paquet adressé à une prise (HTTP local ou MQTT) : signature = md5(messageId + clé + timestamp)."""
    message_id = md5(secrets.token_hex(16))
    ts = int(time.time())
    return {
        "header": {
            "messageId": message_id,
            "namespace": namespace,
            "method": method,
            "payloadVersion": 1,
            "from": from_,
            "timestamp": ts,
            "timestampMs": int(time.time() * 1000) % 1000,
            "sign": md5(f"{message_id}{key}{ts}"),
            "triggerSrc": "Android",
        },
        "payload": payload or {},
    }


# --- anonymisation --------------------------------------------------------------------------------------------


def anonymize(node: Any, pseudo: dict[str, str] | None = None) -> Any:
    """Masque les champs identifiants ; uuid, adresses MAC et IP sont pseudonymisés de façon stable."""
    pseudo = {} if pseudo is None else pseudo

    def alias(value: str, prefix: str) -> str:
        return pseudo.setdefault(value.lower(), f"{prefix}-{len(pseudo) + 1}")

    if isinstance(node, dict):
        return {
            k: ("MASKED" if k in _SENSITIVE_KEYS and v not in (None, "") else anonymize(v, pseudo))
            for k, v in node.items()
        }
    if isinstance(node, list):
        return [anonymize(i, pseudo) for i in node]
    if isinstance(node, str):
        node = _EMAIL.sub("user@example.invalid", node)
        node = _MAC.sub(lambda m: alias(m.group(), "mac"), node)
        node = _UUID.sub(lambda m: alias(m.group(), "device"), node)
        return _IPV4.sub(lambda m: alias(m.group(), "ip"), node)
    return node


def anonymized(out: dict[str, Any]) -> dict[str, Any]:
    """Un seul dictionnaire de pseudonymes, y compris pour les clés (uuid) des réponses par prise."""
    pseudo: dict[str, str] = {}
    result: dict[str, Any] = {k: v for k, v in out.items() if k not in ("devices", "responses")}
    result["devices"] = anonymize(out.get("devices"), pseudo)
    result["responses"] = {
        anonymize(uuid, pseudo): anonymize(body, pseudo) for uuid, body in (out.get("responses") or {}).items()
    }
    return result


def write_fixture(out: dict[str, Any]) -> None:
    FIXTURE_OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    FIXTURE_OUTPUT.write_text(json.dumps(anonymized(out), indent=2, ensure_ascii=False))


# --- cloud ----------------------------------------------------------------------------------------------------


def _base(domain: str) -> str:
    return domain if domain.startswith("http") else f"https://{domain}"


async def _post(session: aiohttp.ClientSession, url: str, secret: str, token: str, params: dict[str, Any]) -> Any:
    await asyncio.sleep(PAUSE)
    headers = {"Authorization": f"Basic {token}".strip(), "vender": "Meross", "AppType": "Android", "AppLanguage": "EN"}
    async with session.post(url, json=cloud_body(secret, params), headers=headers) as r:
        if r.status == 429:
            raise Stop(f"429 sur {url}; Retry-After={r.headers.get('Retry-After')}")
        if not r.ok:
            raise Stop(f"HTTP {r.status} sur {url}")
        try:
            return await r.json(content_type=None)
        except ValueError:
            raise Stop(f"réponse non JSON sur {url}") from None


async def login(session: aiohttp.ClientSession, secret: str, email: str, password: str, region: str) -> dict[str, Any]:
    """Un login ; une redirection de région (apiStatus 1030) est suivie une seule fois, tout le reste arrête."""
    domain = API_DOMAINS[region]
    params = {"email": email, "password": password, "encryption": 1, "accountCountryCode": "--"}
    for attempt in range(2):
        reply = await _post(session, f"{_base(domain)}/v1/Auth/signIn", secret, "", params)
        status, data = reply.get("apiStatus"), reply.get("data") or {}
        if status == 0 and data.get("token"):
            return {
                "token": data["token"],
                "key": data["key"],
                "userId": str(data["userId"]),
                "api": domain,
                "mqtt": data.get("mqttDomain") or data.get("domain"),
            }
        redirect = data.get("apiDomain") or data.get("domain")
        if status == 1030 and redirect and attempt == 0:
            domain = redirect.removeprefix("https://")
            continue
        raise Stop(f"connexion refusée (apiStatus {status}, {reply.get('info')})")
    raise Stop("redirection de région en boucle")


def save_session(sess: dict[str, Any]) -> None:
    SESSION_FILE.write_text(json.dumps(sess))
    os.chmod(SESSION_FILE, 0o600)


async def list_devices(session: aiohttp.ClientSession, secret: str, sess: dict[str, Any]) -> list[dict[str, Any]]:
    reply = await _post(session, f"{_base(sess['api'])}/v1/Device/devList", secret, sess["token"], {})
    if reply.get("apiStatus") != 0:
        # Jeton enregistré probablement expiré : on l'oublie, l'utilisateur relance une fois (pas de boucle).
        SESSION_FILE.unlink(missing_ok=True)
        raise Stop(f"liste refusée (apiStatus {reply.get('apiStatus')}, {reply.get('info')}) ; session oubliée")
    return reply.get("data") or []


# --- interrogation des prises ---------------------------------------------------------------------------------


async def query_local(session: aiohttp.ClientSession, host: str, key: str) -> dict[str, Any]:
    out: dict[str, Any] = {}
    url = f"http://{host}/config"
    for ns in QUERIES:
        await asyncio.sleep(1.0)
        try:
            async with session.post(url, json=device_packet(key, ns, url)) as r:
                out[ns] = await r.json(content_type=None) if r.ok else {"error": f"HTTP {r.status}"}
        except (aiohttp.ClientError, TimeoutError, ValueError) as exc:
            out[ns] = {"error": type(exc).__name__}
            break  # prise injoignable en local : inutile d'insister
    return out


def query_mqtt(sess: dict[str, Any], uuids: list[str]) -> dict[str, dict[str, Any]]:
    """Interroge les prises via le broker Meross (paho-mqtt requis). Bloquant : lancé dans un thread."""
    try:
        import paho.mqtt.client as mqtt
    except ImportError as exc:
        raise Stop("paho-mqtt absent : relancer avec `uv run --with paho-mqtt ...`") from exc

    user_id, key = sess["userId"], sess["key"]
    app_id = md5(secrets.token_hex(8))
    reply_topic = f"/app/{user_id}-{app_id}/subscribe"
    pending: dict[str, tuple[str, str]] = {}  # messageId -> (uuid, namespace)
    results: dict[str, dict[str, Any]] = {u: {} for u in uuids}
    connected, lock = threading.Event(), threading.Lock()

    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"app:{app_id}")
    client.username_pw_set(user_id, md5(f"{user_id}{key}"))
    client.tls_set_context(ssl.create_default_context())

    def on_connect(c, _u, _f, rc, _p):
        if getattr(rc, "is_failure", rc != 0):
            return
        c.subscribe([(f"/app/{user_id}/subscribe", 0), (reply_topic, 0)])
        connected.set()

    def on_message(_c, _u, msg):
        try:
            packet = json.loads(msg.payload)
            mid = packet["header"]["messageId"]
        except (ValueError, KeyError, TypeError):
            return
        with lock:
            target = pending.pop(mid, None)
        if target:
            results[target[0]][target[1]] = packet

    client.on_connect, client.on_message = on_connect, on_message
    host, port = sess["mqtt"], 443
    client.connect(host, port, keepalive=30)
    client.loop_start()
    try:
        if not connected.wait(15):
            raise Stop("connexion MQTT refusée ou expirée")
        for uuid in uuids:
            for ns in QUERIES:
                packet = device_packet(key, ns, reply_topic)
                with lock:
                    pending[packet["header"]["messageId"]] = (uuid, ns)
                client.publish(f"/appliance/{uuid}/subscribe", json.dumps(packet))
                time.sleep(1.0)
        deadline = time.time() + 10
        while pending and time.time() < deadline:
            time.sleep(0.2)
    finally:
        client.loop_stop()
        client.disconnect()
    return results


# --- orchestration --------------------------------------------------------------------------------------------


async def discover(use_mqtt: bool) -> int:
    secret = os.environ.get("MEROSS_APP_SECRET") or DEFAULT_APP_SECRET
    region = (os.environ.get("MEROSS_REGION") or "eu").lower()
    hosts = [h.strip() for h in (os.environ.get("MEROSS_DEVICE_HOSTS") or "").split(",") if h.strip()]
    if region not in API_DOMAINS:
        print(f"MEROSS_REGION doit valoir {', '.join(API_DOMAINS)}", file=sys.stderr)
        return 2

    out: dict[str, Any] = {"generated_at": int(time.time())}
    exit_code = 0
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=20)) as session:
        try:
            if SESSION_FILE.exists():
                sess = json.loads(SESSION_FILE.read_text())
                print("Session enregistrée réutilisée (pas de nouveau login).")
            else:
                email, password = os.environ.get("MEROSS_EMAIL"), os.environ.get("MEROSS_PASSWORD")
                if not email or not password:
                    print("MEROSS_EMAIL / MEROSS_PASSWORD requis", file=sys.stderr)
                    return 2
                sess = await login(session, secret, email, password, region)
                save_session(sess)
            out["cloud"] = {"api": sess["api"], "mqtt": sess["mqtt"]}

            devices = await list_devices(session, secret, sess)
            out["devices"] = devices
            print(f"{len(devices)} appareil(s) dans le compte.")

            responses: dict[str, dict[str, Any]] = {d["uuid"]: {} for d in devices if d.get("uuid")}
            for host in hosts:
                # Local : la prise ne se désigne que par son IP ; la première à répondre à System.All donne son uuid.
                local = await query_local(session, host, sess["key"])
                all_reply = local.get("Appliance.System.All") or {}
                system = ((all_reply.get("payload") or {}).get("all") or {}).get("system") or {}
                uuid = (system.get("hardware") or {}).get("uuid")
                if uuid in responses:
                    responses[uuid].update({f"local:{ns}": v for ns, v in local.items()})
                else:
                    print(f"{host} : pas de réponse exploitable en local.", file=sys.stderr)
            if use_mqtt:
                online = [d["uuid"] for d in devices if d.get("uuid") and d.get("onlineStatus") == 1]
                mqtt_results = await asyncio.to_thread(query_mqtt, sess, online or list(responses))
                for uuid, per_ns in mqtt_results.items():
                    responses[uuid].update({f"mqtt:{ns}": v for ns, v in per_ns.items()})
            out["responses"] = responses
        except Stop as exc:
            out["stopped"] = str(exc)
            print(f"Arrêt, pas de nouvelle tentative : {exc}", file=sys.stderr)
            exit_code = 3

    RAW_OUTPUT.write_text(json.dumps(out, indent=2, ensure_ascii=False))
    os.chmod(RAW_OUTPUT, 0o600)
    if out.get("devices") is not None:
        write_fixture(out)
    _print_summary(out)
    print(f"\nBrut : {RAW_OUTPUT} (hors git)\nFixture anonymisée : {FIXTURE_OUTPUT} (à relire avant commit)")
    return exit_code


def _print_summary(out: dict[str, Any]) -> None:
    print("\n=== Appareils du compte ===")
    for d in out.get("devices") or []:
        print(
            f"type={d.get('deviceType')} en_ligne={d.get('onlineStatus')} firmware={d.get('fmwareVersion')} "
            f"matériel={d.get('hdwareVersion')} sous-type={d.get('subType')}"
        )
    print("\n=== Réponses par prise (unités supposées : mW, 0,1 V, mA ; Wh/jour — À CONFIRMER) ===")
    for uuid, per_ns in (out.get("responses") or {}).items():
        print(f"{uuid[:6]}… :")
        if not per_ns:
            print("  aucune réponse (hors ligne, ou ni IP locale ni --mqtt fournis)")
        for ns, packet in per_ns.items():
            payload = (packet or {}).get("payload") or {}
            if ns.endswith("Electricity"):
                print(f"  {ns} : {payload.get('electricity') or payload or packet}")
            elif ns.endswith("ConsumptionX"):
                days = payload.get("consumptionx") or []
                print(f"  {ns} : {len(days)} jour(s), derniers {days[-3:]}")
            elif ns.endswith("System.Ability"):
                abilities = sorted((payload.get("ability") or {}))
                keep = [a for a in abilities if "Electricity" in a or "Consumption" in a or "ToggleX" in a]
                print(f"  {ns} : {len(abilities)} capacités ; utiles : {', '.join(keep) or 'aucune'}")
            else:
                print(f"  {ns} : {'ok' if payload else (packet or {}).get('error', 'vide')}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--mqtt", action="store_true", help="interroge aussi les prises via le broker cloud (paho-mqtt)")
    parser.add_argument("--refixture", action="store_true", help="régénère la fixture depuis le dump, sans réseau")
    args = parser.parse_args()
    if args.refixture:
        write_fixture(json.loads(RAW_OUTPUT.read_text()))
        return 0
    return asyncio.run(discover(args.mqtt))


if __name__ == "__main__":
    sys.exit(main())
