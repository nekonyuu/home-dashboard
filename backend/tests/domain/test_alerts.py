"""Règles d'alerte : fonctions pures, horloge passée en paramètre."""

import pytest

from app.domain import alerts as a
from app.domain.alerts import NotificationSettings, Rule
from app.domain.values import Instant

NOW = Instant(1_000_000)


def at(seconds_ago: int) -> Instant:
    return Instant(NOW.epoch - seconds_ago)


def by_key(alerts):
    return {x.key: x for x in alerts}


# -- réglages -------------------------------------------------------------------------------------------------------


def test_settings_are_off_by_default_with_every_rule():
    s = NotificationSettings()
    assert not s.enabled and s.topic == "" and s.rules == frozenset(Rule)


def test_settings_normalise_url_and_topic():
    s = NotificationSettings(enabled=True, url=" http://nas:8081/ ", topic=" maison-1 ")
    assert (s.url, s.topic) == ("http://nas:8081", "maison-1")
    assert (s.target.url, s.target.topic) == ("http://nas:8081", "maison-1")


@pytest.mark.parametrize(
    "kwargs",
    [
        {"url": "nas:8081"},
        {"url": "ftp://nas"},
        {"url": "http://"},
        {"url": "http://nas/?x=1"},
        {"url": "http://u:secret@nas"},
        {"topic": "un sujet"},
        {"topic": "é"},
        {"topic": "x" * 65},
        {"enabled": True, "topic": ""},
    ],
)
def test_settings_refuse_invalid_values(kwargs):
    with pytest.raises(ValueError):
        NotificationSettings(**kwargs)


# -- outils ---------------------------------------------------------------------------------------------------------


def test_trailing_run_returns_where_the_current_streak_began():
    pts = [(Instant(10), 50.0), (Instant(20), 30.0), (Instant(30), 20.0)]
    assert a.trailing_run(pts, lambda v: v < 40) == Instant(20)
    assert a.trailing_run(pts, lambda v: v < 25) == Instant(30)
    assert a.trailing_run(pts, lambda v: v > 100) is None
    assert a.trailing_run([], lambda v: True) is None
    assert a.trailing_run(pts, lambda v: True) == Instant(10)


def test_french_formats():
    assert a.duration_fr(45 * 60) == "45 min"
    assert a.duration_fr(2 * 3600 + 5 * 60) == "2 h 05"
    assert a.duration_fr(3 * 3600) == "3 h"
    assert a.duration_fr(48 * 3600) == "2 j"
    assert a.number_fr(0.7, 2) == "0,70"


# -- collecte -------------------------------------------------------------------------------------------------------


def test_collection_is_fine_when_recent():
    alerts = by_key(a.collection_alerts(NOW, at(10 * 60), False))
    assert alerts["collection_down"].active is False and alerts["credentials"].active is False


def test_collection_down_after_thirty_minutes_and_says_for_how_long():
    down = by_key(a.collection_alerts(NOW, at(45 * 60), False))["collection_down"]
    assert down.active is True and "45 min" in down.raised.message and down.raised.priority == 4


def test_collection_down_boundary_is_thirty_minutes():
    assert by_key(a.collection_alerts(NOW, at(29 * 60), False))["collection_down"].active is False
    assert by_key(a.collection_alerts(NOW, at(30 * 60), False))["collection_down"].active is True


def test_never_collected_is_unknown_not_down():
    assert by_key(a.collection_alerts(NOW, None, False))["collection_down"].active is None


def test_rejected_credentials_are_critical_and_replace_the_stale_alert():
    alerts = by_key(a.collection_alerts(NOW, at(3 * 3600), True))
    assert alerts["credentials"].active is True and alerts["credentials"].raised.priority == 5
    assert alerts["collection_down"].active is None  # déjà expliquée : pas de seconde alerte


# -- eau chaude -----------------------------------------------------------------------------------------------------


def test_dhw_cold_needs_an_hour_below_forty():
    temps = [(at(7200), 52.0), (at(5400), 39.0), (at(600), 38.0)]
    assert a.dhw_cold_alert(NOW, temps, was_active=False).active is True
    recent = [(at(7200), 52.0), (at(1800), 39.0), (at(600), 38.0)]
    assert a.dhw_cold_alert(NOW, recent, was_active=False).active is False


def test_dhw_cold_streak_is_broken_by_a_warm_reading():
    temps = [(at(7200), 39.0), (at(3000), 47.0), (at(1200), 39.0)]
    assert a.dhw_cold_alert(NOW, temps, was_active=False).active is False


def test_dhw_cold_hysteresis_clears_only_above_forty_five():
    assert a.dhw_cold_alert(NOW, [(at(60), 42.0)], was_active=True).active is True
    assert a.dhw_cold_alert(NOW, [(at(60), 45.0)], was_active=True).active is False


def test_dhw_cold_ignores_what_happened_before_a_collection_gap():
    temps = [(at(7200), 39.0), (at(600), 38.0)]
    assert a.dhw_cold_alert(NOW, temps, was_active=False, floor=at(1800)).active is False
    assert a.dhw_cold_alert(NOW, temps, was_active=False, floor=at(5000)).active is True


def test_dhw_cold_is_silent_without_data_or_when_dhw_is_turned_off():
    assert a.dhw_cold_alert(NOW, [], was_active=False).active is None
    assert a.dhw_cold_alert(NOW, [(at(7200), 20.0)], was_active=False, enabled=False).active is None


def test_dhw_idle():
    covered = {"window_covered": True}
    assert a.dhw_idle_alert([(at(50 * 3600), 0)], heating_now=False, **covered).active is True
    assert (
        a.dhw_idle_alert(
            [(at(50 * 3600), 0), (at(5 * 3600), 1), (at(4 * 3600), 0)], heating_now=False, **covered
        ).active
        is False
    )
    assert a.dhw_idle_alert([(at(60), 1)], heating_now=True, **covered).active is False


def test_dhw_idle_needs_covered_data():
    assert a.dhw_idle_alert([], heating_now=None, window_covered=True).active is None
    assert a.dhw_idle_alert([(at(60), 0)], heating_now=False, window_covered=False).active is None
    assert a.dhw_idle_alert([(at(60), 0)], heating_now=False, window_covered=True, enabled=False).active is None


# -- pression -------------------------------------------------------------------------------------------------------


def test_pressure_hysteresis():
    assert a.pressure_alert(1.36, was_active=False).active is False
    assert a.pressure_alert(0.79, was_active=False).active is True
    assert a.pressure_alert(0.9, was_active=False).active is False  # entre les deux : pas d'alerte neuve
    assert a.pressure_alert(0.9, was_active=True).active is True  # ... mais pas de rétablissement non plus
    assert a.pressure_alert(1.0, was_active=True).active is False
    assert a.pressure_alert(None, was_active=True).active is None


def test_pressure_message_uses_french_decimals():
    assert "0,70 bar" in a.pressure_alert(0.7, was_active=False).raised.message


# -- CO2 ------------------------------------------------------------------------------------------------------------


def test_co2_needs_fifteen_minutes_above_threshold():
    assert a.co2_alert("w", "Séjour", NOW, [(at(1200), 1600.0)], was_active=False).active is True
    assert a.co2_alert("w", "Séjour", NOW, [(at(600), 1600.0)], was_active=False).active is False
    assert a.co2_alert("w", "Séjour", NOW, [(at(1200), 1500.0)], was_active=False).active is False  # > strict


def test_co2_clears_below_one_thousand_and_names_the_room():
    alert = a.co2_alert("w", "Chambre", NOW, [(at(60), 1200.0)], was_active=True)
    assert alert.active is True and alert.key == "co2:w" and "Chambre" in alert.raised.title
    assert a.co2_alert("w", "Chambre", NOW, [(at(60), 900.0)], was_active=True).active is False


def test_co2_without_values_is_unknown():
    assert a.co2_alert("w", "Séjour", NOW, [], was_active=True).active is None


def test_appliance_done_message_depends_on_the_appliance():
    assert a.appliance_done("Lave-linge", "washer").message == "Le linge peut être sorti."
    assert a.appliance_done("Lave-vaisselle", "dishwasher").message == "La vaisselle peut être rangée."
    assert a.appliance_done("Séchoir", "dryer").title == "Séchoir : cycle terminé"
