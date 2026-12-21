"""Cas d'usage ``GetForecast`` : copie courte en mémoire, pannes, périmés (doublure, horloge contrôlée)."""

from datetime import date

import pytest

from app.adapters.outbound.fake import FakeForecastSource
from app.adapters.outbound.system import FixedClock
from app.application.usecases.forecast import DAYS_MAX_AGE, DAYS_TTL, FAILURE_PAUSE, RAIN_TTL, GetForecast
from app.domain.errors import CredentialsRejected, ProviderThrottled, ProviderUnavailable
from app.domain.forecast import DayForecast, DaysOutlook, Place, RainLevel, RainOutlook, RainState, RainStep, Sky
from tests.builders import paris

NOW = paris(2026, 12, 21, 17, 20)
HOME = Place.of(46.0, 2.0)


def at_home(place: Place | None = HOME):
    """Le lieu de la maison, tel que le réglage le donne (None : pas encore choisi)."""

    async def provider() -> Place | None:
        return place

    return provider


def rain_outlook(*levels: int, start=None) -> RainOutlook:
    first = start or NOW + 600
    return RainOutlook(NOW + -300, tuple(RainStep(first + 300 * i, RainLevel(v)) for i, v in enumerate(levels)))


def day(d: int, sky=Sky.RAIN) -> DayForecast:
    return DayForecast(date(2026, 12, d), 4.0, 9.0, 1.0, sky, "Pluie")


def days_outlook(updated=None) -> DaysOutlook:
    return DaysOutlook(updated or NOW + -1200, tuple(day(d) for d in range(21, 31)))


@pytest.fixture
def env():
    clock = FixedClock(NOW)
    source = FakeForecastSource(rain_outlook(1, 1, 2, 3), days_outlook())
    return clock, source, GetForecast(source, clock, at_home())


async def test_view_combines_rain_summary_today_and_the_next_seven_days(env):
    _, _, uc = env
    view = await uc.run()
    assert view.rain.state is RainState.COMING and view.rain.starts_at == NOW + 1200
    assert [d.day.day for d in view.days] == list(range(21, 29))  # le fournisseur en a dix : aujourd'hui + 7
    assert view.days_updated_at == NOW + -1200 and view.rain_updated_at == NOW + -300


async def test_provider_is_not_called_again_within_the_ttl(env):
    clock, source, uc = env
    await uc.run()
    clock.advance(RAIN_TTL - 1)
    await uc.run()
    assert source.calls == {"rain": 1, "days": 1}
    clock.advance(2)  # la pluie est périmée, pas les jours
    await uc.run()
    assert source.calls == {"rain": 2, "days": 1}
    clock.advance(DAYS_TTL)
    await uc.run()
    assert source.calls == {"rain": 3, "days": 2}


async def test_rain_not_covered_for_the_place_is_none(env):
    _, source, uc = env
    source.rain_outlook = None
    view = await uc.run()
    assert view.rain is None and view.rain_updated_at is None and len(view.days) == 8


async def test_a_failure_keeps_what_is_still_valid_and_pauses_the_retries(env):
    clock, source, uc = env
    await uc.run()
    clock.advance(RAIN_TTL + 1)
    source.fail_with = ProviderUnavailable("rain : HTTP 503")
    view = await uc.run()
    assert view.rain is not None and len(view.days) == 8  # la dernière pluie connue couvre encore l'heure à venir
    calls = dict(source.calls)
    clock.advance(FAILURE_PAUSE - 1)
    await uc.run()
    assert source.calls == calls  # pause : pas de nouvel appel
    clock.advance(2)
    await uc.run()
    assert source.calls["rain"] == calls["rain"] + 1


async def test_rain_whose_slices_are_all_past_is_not_shown_and_old_days_neither(env):
    clock, source, uc = env
    await uc.run()
    source.fail_with = ProviderUnavailable("panne")
    clock.advance(DAYS_MAX_AGE + 3600)  # plus aucune tranche à venir, jours trop anciens
    view = await uc.run()
    assert view.rain is None and view.days == () and view.days_updated_at is None


async def test_first_failure_with_nothing_cached_gives_an_empty_view():
    clock = FixedClock(NOW)
    source = FakeForecastSource()
    source.fail_with = ProviderUnavailable("panne")
    view = await GetForecast(source, clock, at_home()).run()
    assert view.rain is None and view.days == ()


async def test_throttling_waits_for_retry_after(env):
    clock, source, uc = env
    source.fail_with = ProviderThrottled("limite", retry_after=600)
    await uc.run()
    source.fail_with = None
    clock.advance(599)
    await uc.run()
    assert source.calls == {"rain": 1, "days": 1}
    clock.advance(2)
    assert (await uc.run()).rain is not None


async def test_refused_credentials_stop_further_attempts(env):
    clock, source, uc = env
    source.fail_with = CredentialsRejected("jeton refusé")
    await uc.run()
    source.fail_with = None
    clock.advance(86400)
    view = await uc.run()
    assert source.calls == {"rain": 1, "days": 1} and view.rain is None and view.days == ()


async def test_a_day_that_has_passed_since_the_last_fetch_is_dropped():
    clock = FixedClock(paris(2026, 12, 21, 23, 50))
    source = FakeForecastSource(None, DaysOutlook(paris(2026, 12, 21, 23, 0), tuple(day(d) for d in (21, 22, 23))))
    uc = GetForecast(source, clock, at_home())
    assert [d.day.day for d in (await uc.run()).days] == [21, 22, 23]
    source.fail_with = ProviderUnavailable("panne")
    clock.advance(1200)  # il est maintenant 0 h 10 le 22
    assert [d.day.day for d in (await uc.run()).days] == [22, 23]


async def test_each_place_has_its_own_cache_and_the_home_is_the_default(env):
    from app.application.usecases.forecast import MAX_PLACES

    _, source, uc = env
    here = Place.of(48.85, 2.35)
    await uc.run()
    await uc.run(here)
    await uc.run(here)  # même lieu, dans le TTL : pas de nouvel appel
    assert source.places == [HOME, HOME, here, here]  # pluie et jours de la maison, puis du lieu
    assert source.calls == {"rain": 2, "days": 2}
    for i in range(MAX_PLACES):  # la maison est la plus ancienne : elle finit par être oubliée
        await uc.run(Place.of(40 + i, 3))
    await uc.run()
    assert source.calls["rain"] == 2 + MAX_PLACES + 1


async def test_without_any_place_there_is_nothing_to_forecast_and_no_call(env):
    clock, source, _ = env
    view = await GetForecast(source, clock, at_home(None)).run()
    assert (view.place_known, view.rain, view.days) == (False, None, ())
    assert source.calls == {"rain": 0, "days": 0}


async def test_changing_the_home_place_switches_to_its_forecast_at_once(env):
    clock, source, _ = env
    current = {"place": HOME}

    async def home() -> Place | None:
        return current["place"]

    uc = GetForecast(source, clock, home)
    await uc.run()
    current["place"] = Place.of(45.0, 4.0)  # l'utilisateur change le lieu dans les Réglages
    await uc.run()
    assert source.places == [HOME, HOME, Place.of(45.0, 4.0), Place.of(45.0, 4.0)]


def test_place_is_rounded_to_about_a_kilometre_and_checked():
    from app.domain.forecast import Place

    assert Place.of(48.85341, 2.34881) == Place.of(48.8509, 2.3461)  # même case de 0,01°
    with pytest.raises(ValueError):
        Place.of(91, 0)


async def test_outdoor_is_the_forecast_hour_that_contains_now_and_follows_the_time():
    from app.domain.forecast import HourForecast

    clock = FixedClock(NOW)  # 17:20
    hours = tuple(HourForecast(paris(2026, 12, 21, h, 0), float(h)) for h in (16, 17, 18))
    source = FakeForecastSource(None, DaysOutlook(NOW + -600, tuple(day(d) for d in (21, 22, 23)), hours))
    uc = GetForecast(source, clock, at_home())
    assert (await uc.run()).outdoor == hours[1]
    clock.advance(1800)  # 17:50 : toujours l'heure de 17 h
    assert (await uc.run()).outdoor == hours[1]
    clock.advance(1200)  # 18:10
    assert (await uc.run()).outdoor == hours[2]
    clock.advance(3600)  # 19:10 : plus d'heure prévue qui le couvre (et le fournisseur est tombé) : rien
    source.fail_with = ProviderUnavailable("panne")
    assert (await uc.run()).outdoor is None


async def test_outdoor_is_dropped_with_stale_days():
    from app.domain.forecast import HourForecast

    clock = FixedClock(NOW)
    hours = (HourForecast(paris(2026, 12, 21, 17, 0), 6.0),)
    source = FakeForecastSource(None, DaysOutlook(NOW + (-DAYS_MAX_AGE - 60), (day(21),), hours))
    assert (await GetForecast(source, clock, at_home()).run()).outdoor is None


async def test_at_home_is_the_house_itself_or_within_two_kilometres():
    source = FakeForecastSource(None, days_outlook())
    uc = GetForecast(source, FixedClock(NOW), at_home())
    assert (await uc.run()).at_home is True  # la maison par défaut
    assert (await uc.run(Place.of(46.01, 2.0))).at_home is True  # ~1,1 km
    assert (await uc.run(Place.of(46.03, 2.0))).at_home is False  # ~3,3 km
    nowhere = GetForecast(source, FixedClock(NOW), at_home(None))
    assert (await nowhere.run(HOME)).at_home is False  # pas de maison connue : jamais « chez vous »


async def test_hours_start_with_the_step_that_contains_now():
    from app.domain.forecast import HourForecast

    hours = (
        HourForecast(paris(2026, 12, 21, 16, 0), 1.0),
        HourForecast(paris(2026, 12, 21, 17, 0), 2.0),
        HourForecast(paris(2026, 12, 21, 18, 0), 3.0, span_hours=3),
    )
    source = FakeForecastSource(None, DaysOutlook(NOW + -600, (day(21),), hours))
    view = await GetForecast(source, FixedClock(NOW), at_home()).run()
    assert view.hours == hours[1:]
