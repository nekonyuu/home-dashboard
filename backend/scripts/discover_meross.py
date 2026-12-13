"""Découverte des prises connectées Meross (MSS315 : mesure d'énergie), lecture seule.

Voir docs/meross-discovery.md. L'API Meross n'est pas documentée : le protocole ci-dessous (signature, routes,
espaces de noms) vient de mémoire des projets communautaires et est À CONFIRMER par cette sonde, rien n'est supposé.

Usage (depuis backend/, identifiants dans ../.env, jamais en ligne de commande) :
    set -a && source ../.env && set +a && uv run --with paho-mqtt python scripts/discover_meross.py
(paho-mqtt n'est pas une dépendance du projet : `--with` l'ajoute pour cette seule exécution.)

Variables :
- MEROSS_EMAIL, MEROSS_PASSWORD   compte Meross (l'appli mobile)
- MEROSS_REGION                   eu (défaut), us ou ap : domaine d'API ; une redirection de région est suivie une fois
- MEROSS_APP_SECRET               optionnel : constante de signature de l'appli, si celle du script est refusée

Prudence : le cloud Meross limite les connexions et peut verrouiller un compte. La sonde ne fait qu'UN login, enregistre
le jeton dans backend/.meross_session (600, hors git) et le réutilise aux essais suivants. Toute erreur d'API arrête la
sonde immédiatement, sans nouvelle tentative : ne pas relancer en boucle.

Appels, espacés :
- POST /v1/Auth/signIn (une fois, sauf session enregistrée), POST /v1/Device/devList
- par prise, via le broker MQTT du cloud (pas d'accès local) : Appliance.System.All, Appliance.System.Ability,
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
SAMPLE_OUTPUT = BACKEND_DIR / "discover_meross_sample.json"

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
    "bindId",
    "userDevIcon",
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
    """Paquet adressé à une prise (via MQTT) : signature = md5(messageId + clé + timestamp)."""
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
            k: (
                "MASKED"
                if (k in _SENSITIVE_KEYS or (k == "id" and isinstance(v, str))) and v not in (None, "")
                else anonymize(v, pseudo)
            )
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
    params = {"email": email, "password": md5(password), "encryption": 1, "accountCountryCode": "--"}
    for attempt in range(2):
        reply = await _post(session, f"{_base(domain)}/v1/Auth/signIn", secret, "", params)
        status, data = reply.get("apiStatus"), reply.get("data") or {}
        if status == 0 and data.get("token"):
            # Réponse brute enregistrée AVANT toute analyse : une erreur de format ne coûte pas un second login.
            save_session({"api": domain, "raw": data})
            return parse_session({"api": domain, "raw": data})
        redirect = data.get("apiDomain") or data.get("domain")
        if status == 1030 and redirect and attempt == 0:
            domain = redirect.removeprefix("https://")
            continue
        raise Stop(f"connexion refusée (apiStatus {status}, {reply.get('info')})")
    raise Stop("redirection de région en boucle")


def parse_session(stored: dict[str, Any]) -> dict[str, Any]:
    """Extrait jeton, clé, identifiant et broker de la réponse de login ; n'affiche que les NOMS de champs si l'un manque."""
    raw = stored["raw"]
    user_id = raw.get("userId", raw.get("userid", raw.get("uid")))
    mqtt = raw.get("mqttDomain") or raw.get("mqtt") or raw.get("domain")
    if not (raw.get("token") and raw.get("key") and user_id is not None and mqtt):
        raise Stop(f"réponse de login inattendue, champs reçus : {sorted(raw)} (session conservée dans {SESSION_FILE.name})")
    return {"token": raw["token"], "key": raw["key"], "userId": str(user_id), "api": stored["api"], "mqtt": mqtt}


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


def query_mqtt(
    sess: dict[str, Any],
    uuids: list[str],
    plan: list[tuple[str, str, float]] | None = None,
    log: list[dict[str, Any]] | None = None,
) -> dict[str, dict[str, Any]]:
    """Interroge les prises via le broker Meross (paho-mqtt requis). Bloquant : lancé dans un thread.

    `plan` = [(uuid, espace de noms, attente avant l'envoi en s)] ; par défaut QUERIES pour chaque prise.
    `log` reçoit une ligne par réponse {uuid, ns, sent, received} (latence), pour `--sample`."""
    try:
        import paho.mqtt.client as mqtt
    except ImportError as exc:
        raise Stop("paho-mqtt absent : relancer avec `uv run --with paho-mqtt ...`") from exc

    user_id, key = sess["userId"], sess["key"]
    app_id = md5(secrets.token_hex(8))
    reply_topic = f"/app/{user_id}-{app_id}/subscribe"
    pending: dict[str, tuple[str, str, float]] = {}  # messageId -> (uuid, namespace, instant d'envoi)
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
            if log is not None:
                log.append({"uuid": target[0], "ns": target[1], "sent": target[2], "received": time.time(), "packet": packet})

    client.on_connect, client.on_message = on_connect, on_message
    host, port = sess["mqtt"], 443
    client.connect(host, port, keepalive=30)
    client.loop_start()
    try:
        if not connected.wait(15):
            raise Stop("connexion MQTT refusée ou expirée")
        for uuid, ns, wait in plan or [(u, n, 1.0) for u in uuids for n in QUERIES]:
            time.sleep(wait)
            packet = device_packet(key, ns, reply_topic)
            with lock:
                pending[packet["header"]["messageId"]] = (uuid, ns, time.time())
            client.publish(f"/appliance/{uuid}/subscribe", json.dumps(packet))
        deadline = time.time() + 10
        while pending and time.time() < deadline:
            time.sleep(0.2)
    finally:
        client.loop_stop()
        client.disconnect()
    return results


def sample(count: int = 20, interval: float = 15.0) -> int:
    """Mesure la fréquence de rafraîchissement et la tenue aux requêtes répétées (session enregistrée, aucun login).

    Pour chaque prise du dernier dump : ConsumptionH et ConsumptionX une fois, puis Electricity `count` fois toutes les
    `interval` s (prises décalées). Écrit discover_meross_sample.json (brut, hors git) et affiche un résumé."""
    if not SESSION_FILE.exists() or not RAW_OUTPUT.exists():
        print("Il faut une session et un dump récents : lancer d'abord la sonde sans --sample.", file=sys.stderr)
        return 2
    sess = parse_session(json.loads(SESSION_FILE.read_text()))
    devices = json.loads(RAW_OUTPUT.read_text()).get("devices") or []
    uuids = [d["uuid"] for d in devices if d.get("deviceType") == "mss315" and d.get("onlineStatus") == 1]
    plan: list[tuple[str, str, float]] = [
        (u, ns, 1.0) for u in uuids for ns in ("Appliance.Control.ConsumptionH", "Appliance.Control.ConsumptionX")
    ]
    for i in range(count):
        for j, u in enumerate(uuids):
            plan.append((u, "Appliance.Control.Electricity", interval - 1.0 * (len(uuids) - 1) if j == 0 and i else 1.0))
    log: list[dict[str, Any]] = []
    try:
        query_mqtt(sess, uuids, plan, log)
    except Stop as exc:
        print(f"Arrêt : {exc}", file=sys.stderr)
    sent = len(plan)
    print(f"{sent} requêtes envoyées, {len(log)} réponses ({len(uuids)} prises, {count} relevés chacune).")
    SAMPLE_OUTPUT.write_text(json.dumps(log, indent=2))
    os.chmod(SAMPLE_OUTPUT, 0o600)
    for u in uuids:
        rows = [r for r in log if r["uuid"] == u and r["ns"].endswith("Electricity")]
        vals = [(r["packet"]["payload"]["electricity"]["power"], r["packet"]["payload"]["electricity"]["voltage"]) for r in rows]
        lat = sorted(r["received"] - r["sent"] for r in rows)
        print(
            f"{u[:6]}… : {len(rows)} réponses Electricity, {len(set(vals))} valeurs distinctes, "
            f"latence médiane {lat[len(lat) // 2]:.2f}s max {lat[-1]:.2f}s" if lat else f"{u[:6]}… : aucune réponse"
        )
        for r in log:
            if r["uuid"] == u and r["ns"].endswith("ConsumptionH"):
                print(f"  ConsumptionH : {json.dumps(r['packet'].get('payload'))[:300]}")
    errors = [r for r in log if (r["packet"].get("header") or {}).get("method") == "ERROR"]
    print(f"{len(errors)} réponse(s) en erreur (limitation éventuelle)" + (f" : {errors[0]['packet'].get('payload')}" if errors else ""))
    return 0


# --- orchestration --------------------------------------------------------------------------------------------


async def discover() -> int:
    secret = os.environ.get("MEROSS_APP_SECRET") or DEFAULT_APP_SECRET
    region = (os.environ.get("MEROSS_REGION") or "eu").lower()
    if region not in API_DOMAINS:
        print(f"MEROSS_REGION doit valoir {', '.join(API_DOMAINS)}", file=sys.stderr)
        return 2

    out: dict[str, Any] = {"generated_at": int(time.time())}
    exit_code = 0
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=20)) as session:
        try:
            if SESSION_FILE.exists():
                sess = parse_session(json.loads(SESSION_FILE.read_text()))
                print("Session enregistrée réutilisée (pas de nouveau login).")
            else:
                email, password = os.environ.get("MEROSS_EMAIL"), os.environ.get("MEROSS_PASSWORD")
                if not email or not password:
                    print("MEROSS_EMAIL / MEROSS_PASSWORD requis", file=sys.stderr)
                    return 2
                sess = await login(session, secret, email, password, region)
            out["cloud"] = {"api": sess["api"], "mqtt": sess["mqtt"]}

            devices = await list_devices(session, secret, sess)
            out["devices"] = devices
            print(f"{len(devices)} appareil(s) dans le compte.")

            responses: dict[str, dict[str, Any]] = {d["uuid"]: {} for d in devices if d.get("uuid")}
            online = [d["uuid"] for d in devices if d.get("uuid") and d.get("onlineStatus") == 1]
            for uuid, per_ns in (await asyncio.to_thread(query_mqtt, sess, online)).items():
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
            print("  aucune réponse (prise hors ligne ou muette)")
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
    parser.add_argument("--sample", action="store_true", help="relevés répétés (~5 min) : fréquence, latence, limites")
    parser.add_argument("--refixture", action="store_true", help="régénère la fixture depuis le dump, sans réseau")
    args = parser.parse_args()
    if args.refixture:
        write_fixture(json.loads(RAW_OUTPUT.read_text()))
        return 0
    if args.sample:
        return sample()
    return asyncio.run(discover())


if __name__ == "__main__":
    sys.exit(main())
