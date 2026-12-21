"""Résumé de la pluie dans l'heure (pur, sans mock)."""

from app.domain.forecast import RainLevel, RainOutlook, RainState, RainStep, summarize_rain
from app.domain.values import Instant

T0 = 1_000_000  # début de la première tranche
NOW = Instant(T0 + 60)


def outlook(*levels: int, start: int = T0, gap_after: int | None = None) -> RainOutlook:
    """Une tranche de 5 min par niveau ; ``gap_after`` retire la tranche suivant celle d'indice donné."""
    steps = []
    for i, level in enumerate(levels):
        offset = i + (1 if gap_after is not None and i > gap_after else 0)
        steps.append(RainStep(Instant(start + 300 * offset), RainLevel(level)))
    return RainOutlook(Instant(start - 60), tuple(steps))


def test_dry_on_the_whole_window():
    s = summarize_rain(outlook(1, 1, 1), NOW)
    assert s is not None and s.state is RainState.DRY and s.starts_at is None and s.ends_at is None
    assert s.covered_until == Instant(T0 + 900) and s.peak is RainLevel.DRY


def test_rain_coming_gives_its_start_and_the_peak():
    s = summarize_rain(outlook(1, 1, 2, 3, 1), NOW)
    assert s.state is RainState.COMING and s.starts_at == Instant(T0 + 600) and s.peak is RainLevel.MODERATE


def test_raining_now_gives_the_end_of_the_episode():
    s = summarize_rain(outlook(2, 3, 1, 1), NOW)
    assert s.state is RainState.RAINING and s.ends_at == Instant(T0 + 600) and s.starts_at is None


def test_rain_lasting_beyond_the_window_has_no_end():
    s = summarize_rain(outlook(2, 2, 3), NOW)
    assert s.state is RainState.RAINING and s.ends_at is None


def test_a_missing_step_hides_the_end_instead_of_guessing_it():
    # tranches 0, 1 pluvieuses, la tranche 2 manque, la 3 est sèche : on ne sait pas quand la pluie s'arrête
    s = summarize_rain(outlook(2, 2, 1, gap_after=1), NOW)
    assert s.state is RainState.RAINING and s.ends_at is None


def test_finished_steps_are_dropped_and_a_stale_outlook_is_unusable():
    s = summarize_rain(outlook(3, 1, 1), Instant(T0 + 400))  # la 1re tranche est passée
    assert s.state is RainState.DRY and len(s.steps) == 2 and s.peak is RainLevel.DRY
    assert summarize_rain(outlook(3, 1, 1), Instant(T0 + 900)) is None
    assert summarize_rain(RainOutlook(Instant(0), ()), NOW) is None


def test_temperature_now_is_the_hour_that_contains_now_or_nothing():
    from app.domain.forecast import HourTemperature, temperature_now

    hours = (
        HourTemperature(Instant(3600), 4.0),
        HourTemperature(Instant(7200), 5.0),
        HourTemperature(Instant(14400), 7.0),
    )
    assert temperature_now(hours, Instant(3600)) == hours[0]  # début d'heure inclus
    assert temperature_now(hours, Instant(7199)).temperature == 4.0
    assert temperature_now(hours, Instant(7200)).temperature == 5.0
    assert temperature_now(hours, Instant(10800 + 100)) is None  # trou entre 10800 et 14400 : jamais l'heure voisine
    assert temperature_now(hours, Instant(100)) is None and temperature_now((), Instant(100)) is None
