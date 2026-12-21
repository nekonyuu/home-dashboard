"""Traduction des réponses Météo-France, sur une réponse réelle anonymisée."""

import json
from copy import deepcopy
from datetime import date
from pathlib import Path

import pytest

from app.adapters.outbound.meteofrance.mapping import classify_sky, parse_days, parse_rain
from app.domain.errors import ProviderUnavailable
from app.domain.forecast import RainLevel, Sky
from app.domain.values import Instant

FIXTURE = json.loads((Path(__file__).parents[1] / "fixtures" / "meteofrance_anonymized.json").read_text("utf-8"))
TODAY = date(2026, 12, 21)


def test_fixture_does_not_hold_the_location():
    text = json.dumps(FIXTURE)
    assert FIXTURE["rain"]["position"]["lat"] == 0.0 and "insee" in FIXTURE["forecast"]["position"]
    assert FIXTURE["forecast"]["position"]["insee"] == "00000" and "Vitry" not in text


def test_rain_slices_last_until_the_next_one_five_minutes_then_ten():
    out = parse_rain(deepcopy(FIXTURE["rain"]))
    assert out is not None and out.updated_at == Instant(FIXTURE["rain"]["updated_on"])
    assert len(out.steps) == 9 and all(s.level is RainLevel.DRY for s in out.steps)
    assert [s.duration for s in out.steps] == [300] * 5 + [600] * 4  # la dernière garde la durée de la précédente
    assert all(a.end == b.start for a, b in zip(out.steps, out.steps[1:], strict=False))  # sans trou : contiguës


def test_unreadable_or_out_of_scale_steps_are_gaps_not_dry_weather():
    payload = deepcopy(FIXTURE["rain"])
    payload["forecast"][2]["rain"] = 7
    payload["forecast"][3]["rain"] = None
    payload["forecast"][4] = "x"
    out = parse_rain(payload)
    assert len(out.steps) == 6
    assert out.steps[1].end != out.steps[2].start  # le trou reste visible entre les tranches restantes


def test_rain_not_available_for_the_place_is_none():
    payload = deepcopy(FIXTURE["rain"])
    payload["position"]["rain_product_available"] = 0
    assert parse_rain(payload) is None


@pytest.mark.parametrize("payload", [{}, {"updated_on": 1}, {"updated_on": 1, "forecast": "x"}, {"forecast": []}])
def test_unexpected_rain_payload_is_a_provider_error(payload):
    with pytest.raises(ProviderUnavailable):
        parse_rain(payload)


def test_days_start_today_and_are_limited():
    out = parse_days(deepcopy(FIXTURE["forecast"]), 3, TODAY)
    assert [d.day for d in out.days] == [date(2026, 12, 21), date(2026, 12, 22), date(2026, 12, 23)]
    first = out.days[0]
    assert (first.t_min, first.t_max, first.rain_mm) == (7.7, 9.1, 6.9)
    assert first.sky is Sky.RAIN and first.description == "Averses faibles"
    assert out.updated_at == Instant(FIXTURE["forecast"]["updated_on"])


def test_past_days_are_skipped():
    out = parse_days(deepcopy(FIXTURE["forecast"]), 3, date(2026, 12, 23))
    assert out.days[0].day == date(2026, 12, 23)


def test_missing_values_stay_missing():
    payload = deepcopy(FIXTURE["forecast"])
    payload["daily_forecast"][0] = {"dt": payload["daily_forecast"][0]["dt"], "T": {"min": None}}
    day = parse_days(payload, 3, TODAY).days[0]
    assert (day.t_min, day.t_max, day.rain_mm, day.description, day.sky) == (None, None, None, None, Sky.UNKNOWN)


@pytest.mark.parametrize("payload", [{}, {"updated_on": 1}, {"updated_on": 1, "daily_forecast": {}}])
def test_unexpected_forecast_payload_is_a_provider_error(payload):
    with pytest.raises(ProviderUnavailable):
        parse_days(payload, 3, TODAY)


@pytest.mark.parametrize(
    ("label", "sky"),
    [
        ("Ciel clair", Sky.CLEAR),
        ("Ensoleillé", Sky.CLEAR),
        ("Ciel voilé", Sky.PARTLY),
        ("Eclaircies", Sky.PARTLY),
        ("Peu nuageux", Sky.PARTLY),
        ("Très nuageux", Sky.CLOUDY),
        ("Couvert", Sky.CLOUDY),
        ("Averses faibles", Sky.RAIN),
        ("Pluie", Sky.RAIN),
        ("Orages", Sky.STORM),
        ("Pluie et neige mêlées", Sky.SNOW),
        ("Brouillard", Sky.FOG),
        ("Quelque chose d'inédit", Sky.UNKNOWN),
        (None, Sky.UNKNOWN),
    ],
)
def test_sky_is_read_from_the_french_label(label, sky):
    assert classify_sky(label) is sky


def test_every_label_of_the_real_response_is_recognised():
    labels = {d["weather12H"]["desc"] for d in FIXTURE["forecast"]["daily_forecast"]}
    assert labels and all(classify_sky(label) is not Sky.UNKNOWN for label in labels)


# ---- pluie réelle (relevé du 21/12/2026 : pluie faible 17:45-17:55 puis 18:20-18:40, temps sec entre) ----


def _wet():
    from app.domain.forecast import summarize_rain

    return parse_rain(deepcopy(FIXTURE["rain_wet"])), summarize_rain


def _at(hour: int, minute: int) -> Instant:
    from tests.builders import paris

    return paris(2026, 12, 21, hour, minute)


def test_real_rain_levels_and_labels_follow_the_expected_scale():
    out, _ = _wet()
    assert [int(s.level) for s in out.steps] == [1, 1, 2, 2, 1, 1, 1, 2, 2]
    assert {c["desc"] for c in FIXTURE["rain_wet"]["forecast"] if c["rain"] == 2} == {"Pluie faible"}
    assert [s.duration for s in out.steps] == [300] * 5 + [600] * 4


def test_real_rain_summary_before_during_and_between_the_showers():
    from app.domain.forecast import RainState

    out, summarize = _wet()
    before = summarize(out, _at(17, 32))
    assert before.state is RainState.COMING and before.starts_at == _at(17, 45) and before.peak.name == "LIGHT"
    during = summarize(out, _at(17, 47))
    assert during.state is RainState.RAINING and during.ends_at == _at(17, 55)
    between = summarize(out, _at(18, 5))
    assert between.state is RainState.COMING and between.starts_at == _at(18, 20)
    last = summarize(out, _at(18, 25))
    assert last.state is RainState.RAINING and last.ends_at is None  # la pluie dépasse la fenêtre publiée


def test_hourly_temperatures_are_read_and_unreadable_entries_are_skipped():
    payload = deepcopy(FIXTURE["forecast"])
    payload["forecast"] = [
        {"dt": 7200, "T": {"value": 5.5, "windchill": 1.0}},
        {"dt": 3600, "T": {"value": 4}},  # entier accepté, trié avant
        {"dt": 10800, "T": {"value": None}},  # sans valeur : ignorée, jamais 0
        {"dt": 14400},  # sans température
        {"T": {"value": 9.0}},  # sans horaire
        "n'importe quoi",
    ]
    hours = parse_days(payload, 3, TODAY).hours
    assert [(h.at.epoch, h.temperature) for h in hours] == [(3600, 4.0), (7200, 5.5)]


@pytest.mark.parametrize("hourly", [None, {}, "x"])
def test_missing_hourly_forecast_gives_no_hours(hourly):
    payload = deepcopy(FIXTURE["forecast"])
    payload["forecast"] = hourly
    assert parse_days(payload, 3, TODAY).hours == ()


def test_hour_steps_read_wind_in_kmh_and_the_span_of_the_rain():
    def step(dt, **extra):
        return {"dt": dt, "T": {"value": 7.0, "windchill": 4.5}, **extra}

    raw = [
        step(3600, humidity=85, wind={"speed": 5, "direction": 195}, rain={"1h": 0.2}, weather={"desc": "Pluie"}),
        step(7200, wind={"speed": 2, "direction": -1}, rain={"3h": 1.5}),
        step(18000),
    ]
    hours = parse_days({"updated_on": 1, "daily_forecast": [], "forecast": raw}, 8, date(2026, 12, 21)).hours
    first, second, third = hours
    assert (first.feels_like, first.humidity, first.wind_kmh, first.wind_direction) == (4.5, 85.0, 18.0, 195)
    assert (first.rain_mm, first.span_hours, first.sky) == (0.2, 1, Sky.RAIN)
    assert (second.wind_direction, second.rain_mm, second.span_hours) == (None, 1.5, 3)  # vent variable
    assert (third.rain_mm, third.wind_kmh, third.sky) == (None, None, Sky.UNKNOWN)  # non publié : un trou


def test_days_read_sunrise_sunset_and_uv():
    today = date(2026, 12, 21)
    dt = 1797811200  # 2026-12-21 00:00 UTC
    raw = [{"dt": dt, "sun": {"rise": dt + 27000, "set": dt + 57000}, "uv": 1}, {"dt": dt + 86400}]
    days = parse_days({"updated_on": 1, "daily_forecast": raw}, 8, today).days
    assert (days[0].sunrise, days[0].sunset, days[0].uv) == (Instant(dt + 27000), Instant(dt + 57000), 1.0)
    assert (days[1].sunrise, days[1].sunset, days[1].uv) == (None, None, None)
