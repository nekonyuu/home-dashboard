"""Composition root (PLAN.md §3.6) : seul endroit qui assemble adaptateurs et cas d'usage."""

from __future__ import annotations

import asyncio
import logging
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path

import aiohttp
from fastapi import FastAPI

from app.adapters.inbound.http import HttpApi, mount_spa, router
from app.adapters.inbound.scheduler import Scheduler
from app.adapters.outbound.geo.client import GeoClient
from app.adapters.outbound.magellan.client import MagellanClient
from app.adapters.outbound.magellan.gateway import MagellanGateway, MagellanHistorySource
from app.adapters.outbound.magellan.mapping import Semantics
from app.adapters.outbound.meross.broker import MqttBroker
from app.adapters.outbound.meross.client import MerossClient
from app.adapters.outbound.meross.gateway import MerossGateway, MerossHistorySource
from app.adapters.outbound.meross.mapping import Semantics as MerossSemantics
from app.adapters.outbound.meteofrance.client import MeteoFranceClient
from app.adapters.outbound.meteofrance.source import MeteoFranceSource
from app.adapters.outbound.netatmo.client import NetatmoClient
from app.adapters.outbound.netatmo.gateway import NetatmoGateway, NetatmoHistorySource
from app.adapters.outbound.netatmo.mapping import Semantics as NetatmoSemantics
from app.adapters.outbound.sqlite import (
    Database,
    SqliteAssignmentRepository,
    SqliteBackupService,
    SqliteCatalogueStore,
    SqliteEnergyRepository,
    SqliteEquipmentRepository,
    SqliteGapRepository,
    SqliteMeasurementRepository,
    SqlitePollLogRepository,
    SqliteSettingsRepository,
    SqliteStorageStats,
    SqliteTokenStore,
    StorageNotWritable,
)
from app.adapters.outbound.system import SystemClock
from app.adapters.outbound.thinq.client import ThinQClient
from app.adapters.outbound.thinq.gateway import ThinQGateway
from app.adapters.outbound.thinq.mapping import Semantics as ThinQSemantics
from app.application.composite import CompositeGateway, CompositeHistory
from app.application.usecases.assignments import GetAssignments, SetAssignment
from app.application.usecases.backfill import BackfillMeasurements
from app.application.usecases.backup import RunBackup
from app.application.usecases.catch_up import CatchUp
from app.application.usecases.collect import CollectSamples
from app.application.usecases.forecast import GetForecast
from app.application.usecases.home_place import FindPlaces, GetHomePlace, SetHomePlace
from app.application.usecases.plug_energy import GetPlugEnergy
from app.application.usecases.prices import GetTariffPrices, SetTariffPrices
from app.application.usecases.purge import PurgeRaw
from app.application.usecases.queries import (
    CycleSources,
    GetCycles,
    GetEnergy,
    GetEquipment,
    GetGaps,
    GetHealth,
    GetLatest,
    GetMetrics,
    GetPower,
    GetSchedule,
    GetSeries,
    GetTariffSplit,
    PowerSource,
)
from app.config import ConfigError, Settings
from app.domain import events
from app.domain.services import GapDetector, TimeWindow
from app.domain.values import EquipmentId, MetricKey

log = logging.getLogger("app")


def log_event(event: events.DomainEvent) -> None:
    """Événements de domaine -> logs (uniquement des identifiants sûrs)."""
    match event:
        case events.GapDetected(gap):
            log.warning("Trou de collecte : %s s (%s)", gap.duration, gap.cause)
        case events.PollFailed(_, kind, _):
            log.warning("Échec de collecte (%s)", kind)
        case events.CredentialsRejected():
            log.error("Identifiants refusés par le fournisseur")
        case events.MeasurementRecorded(m):
            log.debug("Mesure %s/%s", m.equipment_id, m.metric_key)


@dataclass
class Container:
    settings: Settings
    db: Database
    session: aiohttp.ClientSession
    gateway: MagellanGateway
    collect: CollectSamples
    catch_up: CatchUp
    backfill: BackfillMeasurements | None
    backup: RunBackup
    purge: PurgeRaw
    get_equipment: GetEquipment
    get_assignments: GetAssignments
    set_assignment: SetAssignment
    get_prices: GetTariffPrices
    set_prices: SetTariffPrices
    get_plug_energy: GetPlugEnergy
    get_forecast: GetForecast | None
    get_home_place: GetHomePlace | None
    set_home_place: SetHomePlace | None
    find_places: FindPlaces | None
    get_latest: GetLatest
    get_series: GetSeries
    get_gaps: GetGaps
    get_energy: GetEnergy
    get_cycles: GetCycles
    get_tariff_split: GetTariffSplit
    get_power: GetPower
    get_schedule: GetSchedule
    get_health: GetHealth
    get_metrics: GetMetrics
    clock: SystemClock
    scheduler: Scheduler
    semantics: Semantics

    async def close(self) -> None:
        await self.scheduler.stop()
        await self.session.close()
        await self.db.close()


async def build(settings: Settings) -> Container:
    """Construit tout ; à appeler dans une boucle asyncio (jamais à l'import)."""
    db = await Database.open(settings.db_path)
    session = aiohttp.ClientSession()
    clock = SystemClock()
    lock = asyncio.Lock()
    semantics = Semantics.load()
    cumulative = semantics.cumulative_metrics()
    thinq_semantics = ThinQSemantics.load()
    gap_detector = GapDetector(settings.poll_interval)

    equipment = SqliteEquipmentRepository(db)
    measurements = SqliteMeasurementRepository(db)
    gaps = SqliteGapRepository(db)
    poll_log = SqlitePollLogRepository(db)
    energy = SqliteEnergyRepository(db)
    assignments = SqliteAssignmentRepository(db)
    user_settings = SqliteSettingsRepository(db)

    client = MagellanClient(session, settings.username, settings.password)
    gateway = MagellanGateway(client, semantics, clock, SqliteCatalogueStore(db))
    history = MagellanHistorySource(client, gateway)

    # LG ThinQ est optionnel et secondaire : sa panne ne bloque jamais la collecte Atlantic.
    secondaries, catalogs = [], [gateway]
    if settings.thinq_enabled:
        thinq = ThinQGateway(
            ThinQClient(
                session,
                settings.thinq_pat or "",
                settings.thinq_country,
                settings.thinq_client_id,
                region=settings.thinq_region,
            ),
            thinq_semantics,
            clock,
        )
        secondaries.append(thinq)
        catalogs.append(thinq)
    # Netatmo (station météo) : optionnel, secondaire ; modules détectés à chaque lecture, historique par trous.
    histories = []
    if settings.netatmo_enabled:
        netatmo_client = NetatmoClient(
            session,
            settings.netatmo_client_id,
            settings.netatmo_client_secret,
            SqliteTokenStore(db),
            settings.netatmo_refresh_token,
        )
        netatmo = NetatmoGateway(netatmo_client, NetatmoSemantics.load(), clock)
        secondaries.append(netatmo)
        catalogs.append(netatmo)
        histories.append(NetatmoHistorySource(netatmo_client, netatmo, clock, max_days=settings.netatmo_history_days))
    # Meross (prises MSS315, mesure d'énergie) : optionnel, secondaire ; prises détectées à chaque lecture. Les jours
    # passés viennent de la même lecture (ConsumptionX) : aucun appel de rattrapage en plus.
    if settings.meross_enabled:
        meross_semantics = MerossSemantics.load()
        meross = MerossGateway(
            MerossClient(
                session,
                settings.meross_email,
                settings.meross_password,
                settings.meross_region,
                SqliteTokenStore(db),
                MqttBroker(),
            ),
            meross_semantics,
            clock,
        )
        secondaries.append(meross)
        catalogs.append(meross)
        histories.append(MerossHistorySource(meross, meross_semantics, clock))
    # Météo-France (pluie dans l'heure, jours à venir) : optionnel, sans base ni collecte, appelé à la demande.
    # Le lieu de la maison est un réglage (Réglages > Lieu de la maison), stocké en base ; sans lui, rien à prévoir.
    get_home_place = GetHomePlace(user_settings) if settings.meteofrance_enabled else None
    get_forecast = (
        GetForecast(
            MeteoFranceSource(MeteoFranceClient(session, settings.meteofrance_token), clock),
            clock,
            get_home_place.place,
        )
        if get_home_place is not None
        else None
    )
    backfill = (
        BackfillMeasurements(
            history=CompositeHistory(histories),
            equipment=equipment,
            measurements=measurements,
            clock=clock,
            writer_lock=lock,
            retention_days=settings.retention_days_raw,
        )
        if histories
        else None
    )
    sources = CompositeGateway(gateway, secondaries, catalogs)

    collect = CollectSamples(
        gateway=sources,
        equipment=equipment,
        measurements=measurements,
        poll_log=poll_log,
        gaps=gaps,
        clock=clock,
        gap_detector=gap_detector,
        writer_lock=lock,
        publish=log_event,
    )
    catch_up = CatchUp(history=history, energy=energy, gaps=gaps, clock=clock, writer_lock=lock)
    backup = RunBackup(SqliteBackupService(db, settings.backup_dir, settings.backup_keep), clock, lock)
    purge = PurgeRaw(
        measurements=measurements,
        gaps=gaps,
        clock=clock,
        writer_lock=lock,
        retention_days=settings.retention_days_raw,
        cumulative_metrics=cumulative,
    )
    scheduler = Scheduler(
        collect=collect,
        catch_up=catch_up,
        backup=backup,
        purge=purge,
        interval=settings.poll_interval,
        backfill=backfill,
    )
    return Container(
        settings=settings,
        db=db,
        session=session,
        gateway=gateway,
        collect=collect,
        catch_up=catch_up,
        backfill=backfill,
        backup=backup,
        purge=purge,
        scheduler=scheduler,
        semantics=semantics,
        get_equipment=GetEquipment(equipment),
        get_assignments=GetAssignments(assignments),
        set_assignment=SetAssignment(equipment, assignments, lock),
        get_prices=GetTariffPrices(user_settings),
        set_prices=SetTariffPrices(user_settings, lock),
        get_forecast=get_forecast,
        get_home_place=get_home_place,
        set_home_place=SetHomePlace(user_settings, lock) if get_home_place is not None else None,
        find_places=FindPlaces(GeoClient(session)) if get_home_place is not None else None,
        get_plug_energy=GetPlugEnergy(
            equipment=equipment,
            measurements=measurements,
            off_peak=[TimeWindow(a, b) for a, b in settings.off_peak_hours],
            clock=clock,
        ),
        get_latest=GetLatest(measurements, clock),
        get_series=GetSeries(
            measurements=measurements,
            gaps=gaps,
            poll_log=poll_log,
            clock=clock,
            gap_detector=gap_detector,
            cumulative_metrics=cumulative,
        ),
        get_gaps=GetGaps(gaps, poll_log, clock, gap_detector),
        get_energy=GetEnergy(energy),
        get_cycles=GetCycles(
            sources=CycleSources(
                status=(EquipmentId("dhw"), MetricKey("dhw_status")),
                temperature=(EquipmentId("dhw"), MetricKey("dhw_temperature")),
                energy=(EquipmentId("heat_pump"), MetricKey("energy_dhw_cumulative")),
            ),
            measurements=measurements,
            gaps=gaps,
            poll_log=poll_log,
            clock=clock,
            gap_detector=gap_detector,
        ),
        get_tariff_split=GetTariffSplit(
            source=(EquipmentId("heat_pump"), MetricKey("energy_heating_cumulative")),
            off_peak=[TimeWindow(a, b) for a, b in settings.off_peak_hours],
            measurements=measurements,
            clock=clock,
        ),
        get_power=GetPower(
            sources=[
                PowerSource("heating", "Chauffage", EquipmentId("heat_pump"), MetricKey("energy_heating_cumulative")),
                PowerSource("dhw", "Eau chaude", EquipmentId("heat_pump"), MetricKey("energy_dhw_cumulative")),
            ],
            measurements=measurements,
            clock=clock,
        ),
        get_metrics=GetMetrics(sources),
        get_schedule=GetSchedule(measurements, clock, EquipmentId("room_1")),
        clock=clock,
        get_health=GetHealth(
            poll_log=poll_log,
            gaps=gaps,
            equipment=equipment,
            storage=SqliteStorageStats(settings.db_path),
            clock=clock,
            gap_detector=gap_detector,
            poll_interval=settings.poll_interval,
        ),
    )


def configure_logging(level: str) -> None:
    logging.basicConfig(level=level, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    # aiohttp journalise des URL qui peuvent contenir un identifiant de setup
    logging.getLogger("aiohttp").setLevel(max(logging.getLevelName(level), logging.WARNING))


def create_app(settings: Settings | None = None, *, start_scheduler: bool = True) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        try:
            resolved = settings or Settings.from_env()
        except ConfigError as exc:
            configure_logging("INFO")
            log.error("Configuration invalide : %s", exc)
            raise
        configure_logging(resolved.log_level)
        try:
            container = await build(resolved)
        except StorageNotWritable as exc:
            log.error("Stockage inaccessible : %s", exc)
            raise
        app.state.container = container
        app.state.api = HttpApi(
            get_health=container.get_health,
            get_equipment=container.get_equipment,
            get_assignments=container.get_assignments,
            set_assignment=container.set_assignment,
            get_prices=container.get_prices,
            set_prices=container.set_prices,
            get_plug_energy=container.get_plug_energy,
            get_forecast=container.get_forecast,
            get_home_place=container.get_home_place,
            set_home_place=container.set_home_place,
            find_places=container.find_places,
            get_latest=container.get_latest,
            get_series=container.get_series,
            get_gaps=container.get_gaps,
            get_energy=container.get_energy,
            get_cycles=container.get_cycles,
            get_tariff_split=container.get_tariff_split,
            get_power=container.get_power,
            get_metrics=container.get_metrics,
            get_schedule=container.get_schedule,
            scheduler_state=lambda: container.scheduler.state,
            clock=container.clock,
            refresh=container.scheduler.refresh,
        )
        if start_scheduler:
            container.scheduler.start()
        log.info("Démarrage : poll toutes les %d s", resolved.poll_interval)
        try:
            yield
        finally:
            await container.close()
            log.info("Arrêt propre")

    app = FastAPI(title="PAC dashboard", lifespan=lifespan)
    app.include_router(router)
    static_dir = settings.static_dir if settings else Path(os.environ.get("STATIC_DIR", "/app/static"))
    mount_spa(app, static_dir)
    return app


app = create_app()
