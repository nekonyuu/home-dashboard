"""Sonde Météo-France (pluie dans l'heure et prévisions), lecture seule, deux appels.

Voir docs/meteofrance-discovery.md. Service non documenté, celui de l'appli mobile : le jeton est la constante d'appli
publiée par le wrapper communautaire `meteofrance-api` (``const.py``), pas un compte personnel.

Usage (depuis backend/, variables dans ../.env, jamais en ligne de commande) :
    set -a && source ../.env && set +a && uv run python scripts/discover_meteofrance.py

Variables : METEOFRANCE_TOKEN, METEOFRANCE_LAT, METEOFRANCE_LON.

Sorties : discover_meteofrance_output.json (BRUT, hors git, 600 : contient le lieu exact) et
tests/fixtures/meteofrance_anonymized.json (lieu remplacé, prévisions horaires retirées ; à relire avant commit).
`--refixture` régénère la fixture depuis le dump, sans réseau.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

import aiohttp

BACKEND = Path(__file__).resolve().parents[1]
DUMP = BACKEND / "discover_meteofrance_output.json"
FIXTURE = BACKEND / "tests" / "fixtures" / "meteofrance_anonymized.json"

sys.path.insert(0, str(BACKEND))

from app.adapters.outbound.meteofrance.client import MeteoFranceClient  # noqa: E402


def anonymize(dump: dict) -> dict:
    """Le lieu (coordonnées, commune, code INSEE) disparaît ; les horaires, intensités et libellés restent tels quels."""
    place = {
        "lat": 0.0,
        "lon": 0.0,
        "alti": 0,
        "name": "Lieu",
        "country": "FR - France",
        "dept": "00",
        "insee": "00000",
    }

    def position(raw: dict) -> dict:
        kept = {k: raw[k] for k in ("rain_product_available", "timezone") if k in raw}
        return {**place, **kept}

    forecast = dump["forecast"]
    # Toute clé « rain… » du dump est gardée : « rain_wet » = relevé fait à la main pendant une vraie pluie.
    rains = {k: {**v, "position": position(v.get("position", {}))} for k, v in dump.items() if k.startswith("rain")}
    return {
        **rains,
        "forecast": {
            "position": position(forecast.get("position", {})),
            "updated_on": forecast["updated_on"],
            "daily_forecast": forecast["daily_forecast"],
            "forecast": [],  # horaire : non utilisé par l'adaptateur
            "probability_forecast": [],
        },
    }


async def fetch() -> dict:
    token = os.environ.get("METEOFRANCE_TOKEN", "").strip()
    try:
        lat, lon = float(os.environ["METEOFRANCE_LAT"]), float(os.environ["METEOFRANCE_LON"])
    except (KeyError, ValueError):
        sys.exit("METEOFRANCE_LAT et METEOFRANCE_LON sont requis (nombres décimaux)")
    if not token:
        sys.exit("METEOFRANCE_TOKEN est requis")
    async with aiohttp.ClientSession() as session:
        client = MeteoFranceClient(session, token)
        rain = await client.rain(lat, lon)
        await asyncio.sleep(1)
        forecast = await client.forecast(lat, lon)
    return {"rain": rain, "forecast": forecast}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--refixture", action="store_true", help="régénère la fixture depuis le dump, sans réseau")
    args = parser.parse_args()
    if args.refixture:
        dump = json.loads(DUMP.read_text(encoding="utf-8"))
    else:
        dump = asyncio.run(fetch())
        DUMP.write_text(json.dumps(dump, ensure_ascii=False, indent=2), encoding="utf-8")
        DUMP.chmod(0o600)
        print(f"dump brut : {DUMP.name} (hors git)")
    FIXTURE.write_text(json.dumps(anonymize(dump), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"fixture anonymisée : {FIXTURE.relative_to(BACKEND)} (à relire avant commit)")


if __name__ == "__main__":
    main()
