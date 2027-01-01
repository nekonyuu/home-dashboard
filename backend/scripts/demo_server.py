"""Serveur de DÉMONSTRATION pour travailler le front sans le cloud Atlantic.

- Base SQLite temporaire (jamais /data, jamais la base réelle).
- Fournisseur remplacé par la fixture anonymisée (tests/fixtures) : libellés, enums
  et dernières valeurs réalistes.
- Station Netatmo SYNTHÉTIQUE (base, extérieur, deux pièces) : 30 jours rattrapés par le vrai chemin de
  rattrapage (`BackfillMeasurements`), avec un trou volontaire de l'extérieur.
- Prises Meross de démonstration (fixture de la sonde, renommées) : les deux premières sont associées au lave-linge et au
  lave-vaisselle, avec une puissance SYNTHÉTIQUE calée sur leurs cycles de lavage.
- 7 jours d'historique SYNTHÉTIQUE (courbes plausibles) et un trou volontaire, pour
  voir les graphiques et les zones hachurées ; température extérieure et consommations
  journalières sur ~75 jours (comparaison mois/mois, degrés-jours). Ces données n'ont rien de réel.

Usage (depuis backend/) :
    uv run python scripts/demo_server.py [--port 8000]
puis, dans clients/web/ : npm run dev
"""

from __future__ import annotations

import argparse
import math
import random
import sys
import tempfile
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import uvicorn

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

import app.main as main_module  # noqa: E402
from app.adapters.outbound.fake import FakePlaceFinder  # noqa: E402
from app.adapters.outbound.meross.mapping import equipment_id_of  # noqa: E402
from app.config import Settings  # noqa: E402
from app.domain.forecast import FoundPlace, Place  # noqa: E402
from app.domain.model import Gap, GapCause  # noqa: E402
from app.domain.values import (  # noqa: E402
    EnergyDay,
    EquipmentId,
    Instant,
    Measurement,
    MeasurementValue,
    MetricKey,
    PollOutcome,
    Tariff,
)
from app.main import create_app  # noqa: E402
from tests import magellan_fixture, meross_fixture, netatmo_fixture, thinq_fixture  # noqa: E402

DAY = 86400
PARIS = ZoneInfo("Europe/Paris")

HISTORY_DAYS = 75  # température extérieure et consommations : assez pour comparer deux mois

# (équipement, métrique, base, amplitude jour/nuit, bruit, unité)
CURVES = [
    ("room_1", "room_temperature", 20.4, 0.6, 0.1, "°C"),
    ("generator", "flow_temperature", 31.0, 4.0, 0.8, "°C"),
    ("generator", "return_temperature", 28.5, 3.0, 0.6, "°C"),
    ("generator", "water_pressure", 1.36, 0.02, 0.01, "bar"),
]


def synthetic(now: int, gap: tuple[int, int]) -> list[Measurement]:
    rnd = random.Random(42)
    out: list[Measurement] = []
    start = now - 7 * DAY
    for eq, key, base, amp, noise, unit in CURVES:
        t = start
        while t < now - 3600:
            if not (gap[0] <= t < gap[1]):
                phase = math.sin((t % DAY) / DAY * 2 * math.pi - math.pi / 2)
                v = base + (-amp if key == "outdoor_temperature" else amp) * -phase + rnd.gauss(0, noise)
                out.append(_m(eq, key, t, round(v, 2), unit))
            t += rnd.randint(900, 2700)
    # extérieur sur HISTORY_DAYS : automne qui se refroidit (base plus douce dans le passé)
    t = now - HISTORY_DAYS * DAY
    while t < now - 3600:
        if not (gap[0] <= t < gap[1]):
            phase = math.sin((t % DAY) / DAY * 2 * math.pi - math.pi / 2)
            v = outdoor_base(now, t) - 4.5 * phase + rnd.gauss(0, 0.4)
            out.append(_m("heat_pump", "outdoor_temperature", t, round(v, 2), "°C"))
        t += rnd.randint(900, 2700)
    # ECS : chauffe nocturne (heures creuses) puis lente décroissance
    t = start
    temp = 50.0
    while t < now - 3600:
        hour = (t % DAY) / 3600
        if not (gap[0] <= t < gap[1]):
            temp = min(temp + 3.2, 55.5) if 1 <= hour < 4 else max(temp - rnd.uniform(0.15, 0.6), 41.0)
            out.append(_m("dhw", "dhw_temperature", t, round(temp, 2), "°C"))
        t += 1200
    # vanne 3 voies (1 = ECS) pendant la chauffe nocturne + compteur d'énergie ECS (Wh) qui monte pendant la chauffe
    counter = 150_000.0
    day = (start // DAY + 1) * DAY
    while day + 4 * 3600 < now - 3600:
        if not (gap[0] <= day + 3600 < gap[1]):
            out.append(_m("dhw", "dhw_status", day + 3600, 1, None))
            for k in range(1, 7):
                counter += rnd.uniform(250, 450)
                out.append(_m("heat_pump", "energy_dhw_cumulative", day + 3600 + k * 1800, round(counter), "Wh"))
            out.append(_m("dhw", "dhw_status", day + 4 * 3600, 0, None))
        day += DAY
    # compteur chauffage (Wh) SYNTHÉTIQUE : relevé toutes les 10 min, surtout pendant les heures creuses
    heat = 102_040.0  # suite de la valeur de la fixture
    t = start
    while t < now - 3600:
        local = (t + 3600) % DAY / 3600  # approximation de l'heure de Paris, suffisante pour une démo
        rate = 2600 if 1.6 <= local < 6.6 else 1500 if 14.1 <= local < 17.1 else 120
        heat += rate / 6 * rnd.uniform(0.6, 1.2)
        if not (gap[0] <= t < gap[1]):
            out.append(_m("heat_pump", "energy_heating_cumulative", t, round(heat), "Wh"))
        t += 600
    # chauffe en cours (room_1, booléen enregistré au changement) : heures creuses, après-midi, début de soirée
    day = (start // DAY) * DAY
    while day < now:
        for a, b in ((1.6, 6.6), (14.1, 17.1), (17.8 + rnd.uniform(0, 0.8), 19.6 + rnd.uniform(0, 1.0))):
            t_on, t_off = day + int((a - 1) * 3600), day + int((b - 1) * 3600)  # heure de Paris ≈ UTC+1
            for t, v in ((t_on, True), (t_off, False)):
                if t < now - 600 and not (gap[0] <= t < gap[1]):
                    out.append(_b("room_1", "heating_ongoing", t, v))
        day += DAY
    for eq, key, value in (
        ("dhw", "dhw_setpoint", 55.0),
        ("room_1", "room_setpoint", 19.0),
        ("circuit_1", "flow_setpoint", 20.0),
    ):
        out.append(_m(eq, key, start, value, "°C"))
    return out


NETATMO_NAMES = {"device-1": "Salon", "device-2": "Jardin", "device-3": "Chambre", "device-4": "Bureau"}


def netatmo_values(key: str, t: int, now: int) -> list[float]:
    """Mesures SYNTHÉTIQUES d'un module Netatmo à l'instant ``t``, dans l'ordre de ses types (voir la fixture)."""
    hour = (t % DAY) / 3600
    day_wave = math.sin((hour - 9) / 24 * 2 * math.pi)  # maximum en milieu d'après-midi
    noise = random.Random(t // 1800 * 7 + int(key[-1])).gauss
    if key == "device-2":  # extérieur : température et humidité
        temp = outdoor_base(now, t) + 4.0 * day_wave + noise(0, 0.3)
        return [round(temp, 1), round(min(max(88 - 3.2 * day_wave * 4 + noise(0, 2), 40), 99))]
    occupied = 1.0 if hour >= 18 or hour < 8 else 0.25
    if key == "device-3":  # chambre : le CO₂ monte la nuit
        co2 = 520 + (1250 if hour >= 22 or hour < 7 else 80) * (0.7 + 0.3 * math.sin(t / 5400)) + noise(0, 40)
        temp = 18.6 + 0.5 * day_wave + noise(0, 0.1)
    elif key == "device-4":  # bureau : le CO₂ monte la journée
        co2 = 480 + (700 if 9 <= hour < 18 else 40) * (0.8 + 0.2 * math.sin(t / 3600)) + noise(0, 35)
        temp = 20.2 + 0.7 * day_wave + noise(0, 0.1)
    else:  # salon (base)
        co2 = 450 + 520 * occupied * (0.6 + 0.4 * math.sin(t / 4800)) + noise(0, 30)
        temp = 20.4 + 0.6 * day_wave + noise(0, 0.1)
    humidity = round(min(max(54 + 8 * math.sin(t / 86400 * 2 * math.pi) + noise(0, 1.5), 30), 75))
    if key == "device-1":
        pressure = 1016.0 + 6 * math.sin(t / (3.2 * DAY) * 2 * math.pi) + noise(0, 0.1)
        return [round(temp, 1), round(co2), humidity, round(31 + 12 * occupied + noise(0, 2)), round(pressure, 1)]
    return [round(temp, 1), round(co2), humidity]


class DemoNetatmoClient(netatmo_fixture.FixtureClient):
    """Station Netatmo de démonstration : noms, mesures courantes et historique 30 jours synthétiques."""

    HOLE = (3 * DAY + 6 * 3600, 2 * DAY + 20 * 3600)  # l'extérieur n'a rien publié pendant ~10 h (il y a ~3 jours)

    def __init__(self, now: int) -> None:
        super().__init__()
        self.series = {}
        names = list(netatmo_fixture.fixture()["measures"])
        for key in names:
            rows = []
            for t in range(now - 31 * DAY, now - 600, 1800):
                if key == "device-2" and now - self.HOLE[0] <= t < now - self.HOLE[1]:
                    continue
                rows.append((t, netatmo_values(key, t, now)))
            self.series[key] = rows
        nodes = [self.station_list[0], *self.station_list[0]["modules"]]
        for node in nodes:
            key = node["_id"]
            node["module_name"] = NETATMO_NAMES[key]
            node["reachable"] = True
            types = node["data_type"]
            current = netatmo_values(key, now - 120, now)
            node["dashboard_data"] = {"time_utc": now - 120, **dict(zip(types, current, strict=False))}


# prises de démonstration (uuid de la fixture) associées aux appareils LG de la démo
DEMO_PLUGS = {"washer": "device-1", "dishwasher": "device-2"}
DEMO_PLUG_NAMES = {
    "device-1": "Prise lave-linge",
    "device-2": "Prise lave-vaisselle",
    "device-6": "Prise bureau",
    "device-7": "Prise télévision",
}


class DemoMerossClient(meross_fixture.FixtureClient):
    """Prises Meross de démonstration : la fixture de la sonde, noms de démo, horodatages ramenés à maintenant."""

    def __init__(self, now: int) -> None:
        super().__init__()
        self.now = now
        for device in self.device_list:
            device["devName"] = DEMO_PLUG_NAMES.get(device["uuid"], device["devName"])

    async def read(self, uuids, namespaces):
        out = await super().read(uuids, namespaces)
        shift = self.now - 30 - meross_fixture.NOW_EPOCH
        for replies in out.values():
            for reply in replies.values():
                reply["header"]["timestamp"] += shift
                for entry in reply["payload"].get("consumptionx", []):
                    entry["time"] += shift
        return out


class DemoMeteoFranceClient:
    """Météo-France synthétique, aux formats réels : pluie dans l'heure qui arrive à la maison, temps sec ailleurs."""

    HOME = (46.0, 2.0)  # lieu neutre de la démo, ni la vraie maison ni un vrai lieu

    def __init__(self, now: int) -> None:
        self._now = now

    async def rain(self, latitude: float, longitude: float) -> dict:
        start = (self._now // 300) * 300 + 600  # premier créneau ~10 à 15 min après le relevé, comme le vrai service
        at_home = (round(latitude, 2), round(longitude, 2)) == self.HOME
        levels = [1, 1, 1, 2, 3, 2, 1, 1, 1] if at_home else [1] * 9
        steps, t = [], start
        for i, level in enumerate(levels):
            steps.append(
                {
                    "dt": t,
                    "rain": level,
                    "desc": ["", "Temps sec", "Pluie faible", "Pluie modérée", "Pluie forte"][level],
                }
            )
            t += 300 if i < 5 else 600
        return {
            "position": {"rain_product_available": 1, "timezone": "Europe/Paris"},
            "updated_on": start - 900,
            "quality": 0,
            "forecast": steps,
        }

    async def forecast(self, latitude: float, longitude: float) -> dict:
        today = datetime.fromtimestamp(self._now, PARIS).date()
        kinds = [
            ("Averses faibles", 7.8, 10.1, 3.2),
            ("Éclaircies", 5.2, 11.0, 0.0),
            ("Très nuageux", 6.0, 9.4, 0.4),
            ("Pluie", 7.1, 9.0, 8.5),
            ("Couvert", 4.3, 8.0, 0.2),
            ("Ensoleillé", 1.0, 7.2, 0.0),
            ("Ciel voilé", 0.4, 6.1, 0.0),
            ("Éclaircies", 2.0, 8.3, 0.5),
        ]
        days = []
        for i, (desc, tmin, tmax, mm) in enumerate(kinds):
            day = today + timedelta(days=i)
            midnight = int(datetime(day.year, day.month, day.day, tzinfo=ZoneInfo("UTC")).timestamp())
            days.append(
                {
                    "dt": midnight,
                    "T": {"min": tmin, "max": tmax, "sea": None},
                    "precipitation": {"24h": mm},
                    "weather12H": {"icon": "p1", "desc": desc},
                    "sun": {"rise": midnight + 7 * 3600 + 2400, "set": midnight + 16 * 3600 + 300},
                    "uv": 1,
                }
            )
        # Heures SYNTHÉTIQUES ; ailleurs qu'à la maison, 3 °C de moins (pour voir la différence).
        at_home = (round(latitude, 2), round(longitude, 2)) == self.HOME
        first = (self._now // 3600) * 3600
        hours = []
        for h in range(48):
            local = datetime.fromtimestamp(first + h * 3600, PARIS)
            temp = round(8.0 + 2.5 * math.sin((local.hour - 9) / 24 * 2 * math.pi) - (0 if at_home else 3.0), 1)
            wet = 2 <= h <= 5 or 30 <= h <= 32
            desc = "Averses faibles" if wet else ["Éclaircies", "Couvert", "Très nuageux"][(h // 5) % 3]
            hours.append(
                {
                    "dt": first + h * 3600,
                    "T": {"value": temp, "windchill": round(temp - 2.4, 1)},
                    "humidity": 82 + (h % 5) * 2,
                    "wind": {"speed": 4 + h % 3, "direction": 225},
                    "rain": {"1h": [0.4, 1.1, 0.6, 0.2][h % 4] if wet else 0},
                    "weather": {"desc": desc},
                }
            )
        return {"updated_on": self._now - 600, "daily_forecast": days, "forecast": hours}


def plug_power(eq: str, minute: int, rnd: random.Random) -> float:
    """Puissance SYNTHÉTIQUE d'un lavage : chauffe de l'eau (pics), puis moteur ou pompe."""
    if eq == "washer":
        return 2050.0 + rnd.gauss(0, 40) if minute < 25 else 180.0 + rnd.gauss(0, 60) + (900 if minute % 30 < 4 else 0)
    return 1900.0 + rnd.gauss(0, 30) if 8 <= minute < 22 or 38 <= minute < 48 else 95.0 + rnd.gauss(0, 15)


def outdoor_base(now: int, t: int) -> float:
    """Température extérieure moyenne SYNTHÉTIQUE d'un instant : ~9 °C aujourd'hui, ~14 °C il y a 75 jours."""
    return 9.0 + (now - t) / DAY * 0.07 + 1.5 * math.sin((now - t) / DAY / 5)


def energy_synthetic(now: int) -> list[EnergyDay]:
    """Consommations journalières SYNTHÉTIQUES (catégorie 1 = chauffage, 2 = eau chaude), liées au froid.

    Le dernier jour publié est la veille, comme le cloud Atlantic."""
    rnd = random.Random(11)
    out: list[EnergyDay] = []
    for k in range(1, HISTORY_DAYS + 1):
        t = now - k * DAY
        day = datetime.fromtimestamp(t, PARIS).date()
        heating = max(0.0, (18 - outdoor_base(now, t)) * 1.6 + rnd.gauss(0, 0.8))
        dhw = max(0.5, rnd.gauss(2.1, 0.3))
        for category, kwh in ((1, heating), (2, dhw)):
            off_peak = kwh * rnd.uniform(0.82, 0.92)
            peak = kwh - off_peak
            out.append(EnergyDay(day, category, Tariff.OFF_PEAK, round(off_peak, 2), round(off_peak * 0.1696, 2)))
            out.append(EnergyDay(day, category, Tariff.PEAK, round(peak, 2), round(peak * 0.2146, 2)))
    return out


def home_synthetic(now: int) -> list[Measurement]:
    """Historique SYNTHÉTIQUE des appareils LG : cycles de lavage (temps restant) et consignes du frigo."""
    rnd = random.Random(7)
    out: list[Measurement] = []
    start = now - 7 * DAY
    for eq, total, hours in (("washer", 90, (9, 19)), ("dishwasher", 59, (13, 21))):
        day = (start // DAY + 1) * DAY
        while day + 22 * 3600 < now - 3 * 3600:
            if rnd.random() < 0.6:
                t0 = day + rnd.randint(*hours) * 3600
                for k in range(0, total, 10):
                    out.append(_m(eq, "remaining_minutes", t0 + k * 60, float(total - k), "min"))
                out.append(_m(eq, "remaining_minutes", t0 + total * 60, 0.0, "min"))
                plug = equipment_id_of(DEMO_PLUGS[eq]).value
                for k in range(0, total, 5):
                    out.append(_m(plug, "power", t0 + k * 60, round(max(plug_power(eq, k, rnd), 0.5), 1), "W"))
                out.append(_m(plug, "power", t0 + total * 60, 0.6, "W"))
                # code d'état (semantics.yaml ThinQ) : 2 = en cours, 4 = terminé, 0 = éteint
                for dt, code in ((0, 2), (total * 60, 4), (total * 60 + 1800, 0)):
                    out.append(_m(eq, "run_state", t0 + dt, code, None))
            day += DAY
    for key, value in (("fridge_setpoint", 4.0), ("freezer_setpoint", -18.0)):
        out.append(_m("fridge", key, start, value, "°C"))
        out.append(_m("fridge", key, now - 3 * DAY, value - 1 if key == "fridge_setpoint" else value, "°C"))
    return out


def plug_energy_synthetic(now: int) -> list[Measurement]:
    """Compteur « énergie du jour » SYNTHÉTIQUE des prises sur 40 jours : repart de zéro à minuit, un relevé toutes les
    10 minutes pendant un lavage (jamais de point inventé hors lavage, hors celui de 23:59)."""
    rnd = random.Random(23)
    out: list[Measurement] = []
    midnight_today = int(
        datetime.fromtimestamp(now, PARIS).replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
    )
    for k in range(40, 0, -1):  # pas aujourd'hui : le relevé du jour vient de la prise de démonstration
        day0 = midnight_today - k * DAY
        for eq, total, hours, chance in (("washer", 90, (8, 20), 0.55), ("dishwasher", 59, (13, 22), 0.7)):
            plug = equipment_id_of(DEMO_PLUGS[eq]).value
            if rnd.random() > chance:
                continue
            t0 = day0 + rnd.randint(*hours) * 3600
            wh = 0.0
            out.append(_m(plug, "energy_day", t0, 0.0, "Wh"))
            for step in range(10, total + 10, 10):
                wh += (
                    (rnd.uniform(1100, 1500) if eq == "washer" else rnd.uniform(900, 1300))
                    / 6
                    * min(1.0, (total - step + 10) / 10)
                )
                t = t0 + min(step, total) * 60
                if t < now:
                    out.append(_m(plug, "energy_day", t, round(wh, 1), "Wh"))
            out.append(_m(plug, "energy_day", day0 + DAY - 60, round(wh, 1), "Wh"))
    return out


def _b(eq: str, key: str, t: int, v: bool) -> Measurement:
    return Measurement(
        equipment_id=EquipmentId(eq),
        metric_key=MetricKey(key),
        instant=Instant(t),
        value=MeasurementValue.of_bool(v),
        source="demo",
        polled_at=Instant(t),
    )


def _m(eq: str, key: str, t: int, v: float, unit: str | None) -> Measurement:
    return Measurement(
        equipment_id=EquipmentId(eq),
        metric_key=MetricKey(key),
        instant=Instant(t),
        value=MeasurementValue.of_number(v, unit),
        source="demo",
        polled_at=Instant(t),
    )


async def seed(app) -> None:
    c = app.state.container
    await c.collect.run()  # un cycle sur la fixture : équipements, libellés, dernières valeurs
    await c.catch_up.run()  # consommations journalières de la fixture
    await c.backfill.run()  # historique Netatmo 30 jours (client de démonstration)
    now = c.clock.now().epoch
    gap = (now - 2 * DAY - 5 * 3600, now - 2 * DAY + 2 * 3600)
    repo = c.collect._measurements  # démo uniquement
    await repo.append(synthetic(now, gap))
    await repo.append(home_synthetic(now))
    await repo.append(plug_energy_synthetic(now))
    await c.set_home_place.run(*DemoMeteoFranceClient.HOME, "Ville-Démo (01234)")  # réglage de l'utilisateur
    await c.set_prices.run(0.1696, 0.2146)  # réglage de l'utilisateur : ceux de l'énergie synthétique ci-dessus
    for appliance, uuid in DEMO_PLUGS.items():  # réglage de l'utilisateur, comme depuis le panneau de la page Appareils
        await c.set_assignment.run(equipment_id_of(uuid), EquipmentId(appliance))
    await c.catch_up._energy.upsert(energy_synthetic(now))  # démo uniquement
    await c.collect._gaps.add(Gap(Instant(gap[0]), Instant(gap[1]), GapCause.PROVIDER_ERROR))
    await c.collect._poll_log.add(PollOutcome.success(Instant(now), 120, 0))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()

    tmp = Path(tempfile.mkdtemp(prefix="pac-demo-"))
    # le client Magellan est remplacé par la fixture : aucun appel réseau
    main_module.MagellanClient = lambda *a, **k: magellan_fixture.FixtureClient()  # type: ignore[assignment]
    # LG ThinQ aussi : fixture, avec le lave-vaisselle hors ligne pour voir l'état « éteint »
    thinq = thinq_fixture.FixtureClient()
    thinq.offline.add(thinq_fixture.device_id_of("DEVICE_DISH_WASHER"))
    main_module.ThinQClient = lambda *a, **k: thinq  # type: ignore[assignment]
    now = int(datetime.now(PARIS).timestamp())
    netatmo = DemoNetatmoClient(now)
    main_module.NetatmoClient = lambda *a, **k: netatmo  # type: ignore[assignment]
    meross = DemoMerossClient(now)
    main_module.MerossClient = lambda *a, **k: meross  # type: ignore[assignment]
    main_module.MeteoFranceClient = lambda *a, **k: DemoMeteoFranceClient(now)  # type: ignore[assignment]
    # annuaire des communes : deux communes pour le code 01234 (pour voir le choix), une pour 01235
    demo_places = {
        "01234": [
            FoundPlace("Ville-Démo", ("01234",), Place.of(46.0, 2.0)),
            FoundPlace("Bourg-Démo", ("01234",), Place.of(46.2, 2.3)),
        ],
        "01235": [FoundPlace("Port-Démo", ("01235",), Place.of(44.5, -1.0))],
    }
    demo_addresses = [
        FoundPlace("Ville-Démo", ("01234",), Place.of(46.0, 2.0), "1 Rue de la Démo 01234 Ville-Démo"),
        FoundPlace("Bourg-Démo", ("01234",), Place.of(46.2, 2.3), "1 Rue de la Démo 01234 Bourg-Démo"),
    ]
    main_module.GeoClient = lambda *a, **k: FakePlaceFinder(demo_places, demo_addresses)  # type: ignore[assignment]
    settings = Settings(
        username="demo",
        password="demo",
        db_path=tmp / "demo.db",
        backup_dir=tmp / "backup",
        static_dir=tmp / "static",
        thinq_pat="demo",
        thinq_client_id="11111111-2222-4333-8444-555555555555",
        netatmo_client_id="demo",
        netatmo_client_secret="demo",
        meross_email="demo",
        meross_password="demo",
        off_peak_hours=((98, 398), (848, 1028)),
    )
    app = create_app(settings, start_scheduler=False)
    original = app.router.lifespan_context

    @asynccontextmanager
    async def lifespan(a):
        async with original(a):
            await seed(a)
            print(f"Démo prête sur http://127.0.0.1:{args.port} (base temporaire {tmp / 'demo.db'})")
            yield

    app.router.lifespan_context = lifespan
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
