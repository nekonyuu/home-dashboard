"""Lieu de la maison (réglage) et recherche de commune (doublures)."""

import asyncio

import pytest

from app.adapters.outbound.fake import FakePlaceFinder, InMemorySettingsRepository
from app.application.usecases.home_place import FindPlaces, GetHomePlace, SetHomePlace
from app.domain.errors import InvalidSetting, ProviderUnavailable
from app.domain.forecast import FoundPlace, Place

VILLE = FoundPlace("Ville-Test", ("12345",), Place.of(48.8017, 2.44))


@pytest.fixture
def env():
    settings = InMemorySettingsRepository()
    return settings, GetHomePlace(settings), SetHomePlace(settings, asyncio.Lock())


async def test_no_place_until_one_is_chosen_then_forgotten_again(env):
    _, get, put = env
    assert await get.run() is None and await get.place() is None
    chosen = await put.run(48.80171, 2.44, "  Ville-Test   (12345) ")
    assert (chosen.place, chosen.label) == (Place(48.8, 2.44), "Ville-Test (12345)")
    assert (await get.run()) == chosen and await get.place() == Place(48.8, 2.44)
    await put.reset()
    assert await get.run() is None


@pytest.mark.parametrize("args", [(91.0, 0.0, "x"), (0.0, 181.0, "x"), (48.0, 2.0, "   "), (48.0, 2.0, "x" * 81)])
async def test_invalid_place_is_refused_and_changes_nothing(env, args):
    _, get, put = env
    with pytest.raises(InvalidSetting):
        await put.run(*args)
    assert await get.run() is None


async def test_an_unreadable_stored_value_counts_as_not_set(env):
    settings, get, _ = env
    await settings.put("home_lat", "abc")
    await settings.put("home_lon", "2.0")
    assert await get.run() is None


async def test_find_by_postal_code_checks_the_format_before_calling_the_directory():
    finder = FakePlaceFinder({"12345": [VILLE]})
    uc = FindPlaces(finder)
    assert await uc.by_postal_code(" 12345 ") == [VILLE]
    assert await uc.by_postal_code("99999") == []
    for bad in ("1234", "abcde", "123456", ""):
        with pytest.raises(InvalidSetting):
            await uc.by_postal_code(bad)


async def test_find_by_address_normalizes_and_bounds_the_query():
    home = FoundPlace("Ville-Test", ("12345",), Place.of(48.81, 2.45), "1 Rue du Test 12345 Ville-Test")
    uc = FindPlaces(FakePlaceFinder(addresses=[home]))
    assert await uc.by_address("  1   rue du test ") == [home]
    assert await uc.by_address("nulle part") == []
    for bad in ("", "ab", "  a  ", "-rue", "x" * 201):
        with pytest.raises(InvalidSetting):
            await uc.by_address(bad)


async def test_find_at_a_position_and_directory_failures_propagate():
    finder = FakePlaceFinder({"12345": [VILLE]})
    uc = FindPlaces(finder)
    assert await uc.at(48.8, 2.44) == VILLE
    assert await uc.at(10.0, 10.0) is None
    with pytest.raises(InvalidSetting):
        await uc.at(95.0, 0.0)
    finder.fail_with = ProviderUnavailable("panne")
    with pytest.raises(ProviderUnavailable):
        await uc.by_postal_code("12345")
