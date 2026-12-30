"""Routes REST : lecture seule, sauf ``POST /api/refresh`` et les ``PUT`` d'association de prise et de prix du kWh."""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query

from app.adapters.inbound.http.deps import HttpApi, api
from app.adapters.inbound.http.schemas import (
    AddressSearchIn,
    AssignmentIn,
    AssignmentOut,
    CycleOut,
    DayForecastOut,
    EnergyOut,
    EquipmentOut,
    ErrorsOut,
    ForecastOut,
    FoundPlaceOut,
    GapOut,
    HealthOut,
    HomePlaceIn,
    HomePlaceOut,
    HourForecastOut,
    LastErrorOut,
    LatestOut,
    MetricMetaOut,
    NextTransitionOut,
    OutdoorOut,
    OverrideOut,
    PlugEnergyDayOut,
    PlugEnergyHoursOut,
    PointOut,
    PollerOut,
    PowerIntervalOut,
    PowerOut,
    PowerSeriesOut,
    PricesIn,
    PricesOut,
    RainOut,
    RainStepOut,
    RefreshOut,
    ScheduleDayOut,
    ScheduleOut,
    SeriesOut,
    TariffDayOut,
    TariffHourOut,
    TariffSplitOut,
    TransitionOut,
)
from app.application.ports import MetricInfo
from app.domain.errors import InvalidAssignment, InvalidSetting, ProviderError
from app.domain.forecast import FoundPlace, Place
from app.domain.model import Gap, PlugAssignment
from app.domain.services import PARIS
from app.domain.values import BucketSize, EquipmentId, Instant, MeasurementValue, MetricKey, ValueType

router = APIRouter(prefix="/api")

DAY = 86400
# durée maximale demandable par taille de bucket (jours)
MAX_RANGE_DAYS = {BucketSize.FIVE_MINUTES: 7, BucketSize.HOUR: 400, BucketSize.DAY: 3660}
MAX_ENERGY_DAYS = 3660
MAX_CYCLE_DAYS = 400
MAX_TARIFF_DAYS = 400
# une page qui s'ouvre ne déclenche pas de relève si la dernière date de moins de 60 s
REFRESH_MIN_AGE = 60

Api = Annotated[HttpApi, Depends(api)]


def bad_request(message: str) -> HTTPException:
    return HTTPException(status_code=400, detail=message)


def gap_out(gap: Gap) -> GapOut:
    return GapOut(
        start=gap.start.epoch,
        end=gap.end.epoch,
        duration_seconds=gap.duration,
        cause=str(gap.cause),
        recovered=gap.recovered,
        ongoing=gap.id is None,
    )


def parse_epoch(raw: str | None, name: str, default: int) -> int:
    if raw is None or raw == "":
        return default
    try:
        return int(raw)
    except ValueError:
        raise bad_request(f"paramètre « {name} » invalide : entier (secondes epoch) attendu") from None


def parse_day(raw: str | None, name: str, default: date) -> date:
    if raw is None or raw == "":
        return default
    try:
        return date.fromisoformat(raw)
    except ValueError:
        raise bad_request(f"paramètre « {name} » invalide : format YYYY-MM-DD attendu") from None


def parse_id(raw: str, name: str, factory: type[EquipmentId] | type[MetricKey]) -> Any:
    try:
        return factory(raw)
    except ValueError as exc:
        raise bad_request(str(exc)) from None


def json_value(value: MeasurementValue) -> Any:
    match value.type:
        case ValueType.INTEGER:
            return int(value.number or 0)
        case ValueType.FLOAT | ValueType.DATE:
            return value.number
        case ValueType.BOOLEAN:
            return bool(value.number)
        case ValueType.STRING:
            return value.text
        case ValueType.JSON:
            return json.loads(value.text or "null")
        case _:
            return None


def enum_label(info: MetricInfo | None, value: MeasurementValue) -> str | None:
    if info is None or not info.enum or value.number is None or value.type not in (ValueType.INTEGER, ValueType.FLOAT):
        return None
    if not float(value.number).is_integer():
        return None
    return info.enum.get(int(value.number))


@router.get("/health", response_model=HealthOut)
async def health(a: Api) -> HealthOut:
    h = await a.get_health.run()
    state = a.scheduler_state()
    return HealthOut(
        status="ok",
        poller=PollerOut(
            running=bool(state.running),
            stale=h.poller_stale,
            stopped_reason=state.stopped_reason,
            last_success=h.last_success.epoch if h.last_success else None,
            consecutive_failures=state.consecutive_failures,
            next_poll_in_seconds=state.next_delay_seconds,
        ),
        errors=ErrorsOut(
            counts={str(k): v for k, v in h.error_counts.items()},
            last={str(k): LastErrorOut(at=o.at.epoch, message=o.error) for k, o in h.last_errors.items()},
        ),
        equipment=[{"id": str(i), "available": av} for i, av in sorted(h.availability.items())],
        db_size_bytes=h.db_size_bytes,
        recent_gaps=[gap_out(g) for g in h.recent_gaps],
    )


@router.post("/refresh", response_model=RefreshOut)
async def refresh(a: Api) -> RefreshOut:
    """Relève immédiate du cloud (ouverture de la Maison ou du Chauffage), limitée à une par minute."""
    if a.refresh is None:
        return RefreshOut(status="unavailable")
    return RefreshOut(status=await a.refresh(REFRESH_MIN_AGE))


@router.get("/equipment", response_model=list[EquipmentOut])
async def equipment(a: Api) -> list[EquipmentOut]:
    infos = await a.get_metrics.run()
    out = []
    for e in await a.get_equipment.run():
        metrics = [
            MetricMetaOut(
                key=str(i.metric_key),
                label=i.label,
                unit=i.unit,
                cumulative=i.cumulative,
                enum={str(k): v for k, v in i.enum.items()},
            )
            for i in infos
            if i.equipment_id == e.id
        ]
        out.append(
            EquipmentOut(
                id=str(e.id),
                label=e.label,
                kind=e.kind,
                available=e.available,
                first_seen=e.first_seen.epoch if e.first_seen else None,
                last_seen=e.last_seen.epoch if e.last_seen else None,
                metrics=metrics,
            )
        )
    return out


@router.get("/latest", response_model=list[LatestOut])
async def latest(a: Api, equipment: str | None = None) -> list[LatestOut]:
    eq = parse_id(equipment, "equipment", EquipmentId) if equipment else None
    infos = {(i.equipment_id, i.metric_key): i for i in await a.get_metrics.run()}
    out = []
    for item in await a.get_latest.run(eq):
        m = item.measurement
        info = infos.get(m.series_key)
        out.append(
            LatestOut(
                equipment=str(m.equipment_id),
                metric=str(m.metric_key),
                label=info.label if info else str(m.metric_key),
                unit=info.unit if info and info.unit else m.value.unit,
                value=json_value(m.value),
                value_type=str(m.value.type),
                display=enum_label(info, m.value),
                at=m.instant.epoch,
                age_seconds=item.age_seconds,
                polled_at=m.polled_at.epoch,
            )
        )
    return out


def default_bucket(span: int) -> BucketSize:
    if span <= 2 * DAY:
        return BucketSize.FIVE_MINUTES
    if span <= 62 * DAY:
        return BucketSize.HOUR
    return BucketSize.DAY


@router.get("/series", response_model=SeriesOut, response_model_by_alias=True)
async def series(
    a: Api,
    equipment: str,
    metric: str,
    from_: Annotated[str | None, Query(alias="from")] = None,
    to: str | None = None,
    bucket: str | None = None,
) -> SeriesOut:
    eq = parse_id(equipment, "equipment", EquipmentId)
    key = parse_id(metric, "metric", MetricKey)
    end = parse_epoch(to, "to", a.clock.now().epoch)
    start = parse_epoch(from_, "from", end - DAY)
    if start >= end:
        raise bad_request("« from » doit être strictement antérieur à « to »")
    if bucket is None or bucket == "":
        size = default_bucket(end - start)
    else:
        try:
            size = BucketSize(bucket)
        except ValueError:
            raise bad_request(f"bucket inconnu : {bucket!r} (5m, 1h ou 1d)") from None
    max_days = MAX_RANGE_DAYS[size]
    if end - start > max_days * DAY:
        raise bad_request(f"période trop longue pour le bucket {size} (maximum {max_days} jours)")

    result = await a.get_series.run(eq, key, Instant(start), Instant(end), size)
    info = next((i for i in await a.get_metrics.run() if i.equipment_id == eq and i.metric_key == key), None)
    return SeriesOut(
        equipment=str(eq),
        metric=str(key),
        label=info.label if info else str(key),
        unit=info.unit if info else None,
        cumulative=info.cumulative if info else False,
        bucket=str(size),
        **{"from": start},
        to=end,
        points=[
            PointOut(
                start=b.start.epoch,
                end=b.end.epoch,
                avg=b.avg,
                min=b.min,
                max=b.max,
                last=b.last,
                samples=b.samples,
                covered_seconds=b.covered_seconds,
                delta=b.delta,
                delta_spans_gap=b.delta_spans_gap,
            )
            for b in result.series.buckets
        ],
        gaps=[gap_out(g) for g in result.gaps],
    )


@router.get("/gaps", response_model=list[GapOut])
async def gaps(a: Api, from_: Annotated[str | None, Query(alias="from")] = None, to: str | None = None) -> list[GapOut]:
    end = parse_epoch(to, "to", a.clock.now().epoch)
    start = parse_epoch(from_, "from", end - 7 * DAY)
    if start >= end:
        raise bad_request("« from » doit être strictement antérieur à « to »")
    return [gap_out(g) for g in await a.get_gaps.run(Instant(start), Instant(end))]


@router.get("/energy", response_model=list[EnergyOut])
async def energy(
    a: Api, from_: Annotated[str | None, Query(alias="from")] = None, to: str | None = None
) -> list[EnergyOut]:
    today = datetime.fromtimestamp(a.clock.now().epoch, PARIS).date()
    until = parse_day(to, "to", today)
    since = parse_day(from_, "from", until - timedelta(days=30))
    if since > until:
        raise bad_request("« from » doit être antérieur ou égal à « to »")
    if (until - since).days + 1 > MAX_ENERGY_DAYS:
        raise bad_request(f"période trop longue (maximum {MAX_ENERGY_DAYS} jours)")
    return [
        EnergyOut(day=d.day.isoformat(), category=d.category, tariff=str(d.tariff), kwh=d.kwh, cost=d.cost)
        for d in await a.get_energy.run(since, until)
    ]


@router.get("/energy/tariff-split", response_model=TariffSplitOut)
async def tariff_split(
    a: Api, from_: Annotated[str | None, Query(alias="from")] = None, to: str | None = None
) -> TariffSplitOut:
    """Chauffage réparti heures creuses / pleines à partir du compteur cumulé (404 sans ``OFF_PEAK_HOURS``)."""
    today = datetime.fromtimestamp(a.clock.now().epoch, PARIS).date()
    until = parse_day(to, "to", today)
    since = parse_day(from_, "from", until - timedelta(days=30))
    if since > until:
        raise bad_request("« from » doit être antérieur ou égal à « to »")
    if (until - since).days + 1 > MAX_TARIFF_DAYS:
        raise bad_request(f"période trop longue (maximum {MAX_TARIFF_DAYS} jours)")
    split = await a.get_tariff_split.run(since, until)
    if split is None:
        raise HTTPException(status_code=404, detail="plages d'heures creuses non configurées (OFF_PEAK_HOURS)")
    kwh = lambda wh: round(wh / 1000, 3)  # noqa: E731
    return TariffSplitOut(
        off_peak_hours=[
            f"{w.start // 60:02d}:{w.start % 60:02d}-{w.end // 60:02d}:{w.end % 60:02d}"
            for w in a.get_tariff_split.windows
        ],
        days=[
            TariffDayOut(
                day=d.day.isoformat(),
                off_peak_kwh=kwh(d.off_peak_wh),
                peak_kwh=kwh(d.peak_wh),
                unassigned_kwh=kwh(d.unassigned_wh),
                covered_seconds=d.covered_seconds,
            )
            for d in split.days
        ],
        hourly=[
            TariffHourOut(hour=h, off_peak_kwh=kwh(split.hourly_off_peak_wh[h]), peak_kwh=kwh(split.hourly_peak_wh[h]))
            for h in range(24)
        ],
    )


@router.get("/energy/power", response_model=PowerOut, response_model_by_alias=True)
async def energy_power(a: Api, day: str | None = None) -> PowerOut:
    """Puissance moyenne entre deux relevés des compteurs cumulés, sur une journée (heure de Paris)."""
    today = datetime.fromtimestamp(a.clock.now().epoch, PARIS).date()
    wanted = parse_day(day, "day", today)
    if wanted > today:
        raise bad_request("« day » ne peut pas être dans le futur")
    start, end, series = await a.get_power.run(wanted)
    return PowerOut(
        day=wanted.isoformat(),
        **{"from": start.epoch},
        to=end.epoch,
        series=[
            PowerSeriesOut(
                key=s.source.key,
                label=s.source.label,
                intervals=[PowerIntervalOut(start=i.start, end=i.end, watts=i.watts) for i in s.intervals],
            )
            for s in series
        ],
    )


@router.get("/cycles", response_model=list[CycleOut])
async def cycles(
    a: Api, from_: Annotated[str | None, Query(alias="from")] = None, to: str | None = None
) -> list[CycleOut]:
    end = parse_epoch(to, "to", a.clock.now().epoch)
    start = parse_epoch(from_, "from", end - 30 * DAY)
    if start >= end:
        raise bad_request("« from » doit être strictement antérieur à « to »")
    if end - start > MAX_CYCLE_DAYS * DAY:
        raise bad_request(f"période trop longue (maximum {MAX_CYCLE_DAYS} jours)")
    return [
        CycleOut(
            start=c.start.epoch,
            end=c.end.epoch if c.end else None,
            duration_seconds=c.duration,
            ongoing=c.ongoing,
            start_temperature=c.start_temperature,
            end_temperature=c.end_temperature,
            energy_wh=c.energy_wh,
        )
        for c in await a.get_cycles.run(Instant(start), Instant(end))
    ]


@router.get("/schedule", response_model=ScheduleOut)
async def schedule(a: Api) -> ScheduleOut:
    view = await a.get_schedule.run()
    if view is None:
        raise HTTPException(status_code=404, detail="programme de chauffage pas encore reçu")
    ctx = view.context
    infos = {i.metric_key: i for i in await a.get_metrics.run() if i.equipment_id == view.equipment_id}
    mode = ctx.get("setpoint_mode")
    active = ctx.get("override_active")
    remaining = ctx.get("override_remaining")
    applied = ctx.get("room_setpoint")
    state = view.state
    return ScheduleOut(
        equipment=str(view.equipment_id),
        mode=int(mode.value.number) if mode and mode.value.number is not None else None,
        mode_display=enum_label(infos.get(mode.metric_key), mode.value) if mode else None,
        days=[
            ScheduleDayOut(weekday=i, transitions=[TransitionOut(minute=t.minute, setpoint=t.setpoint) for t in day])
            for i, day in enumerate(view.schedule.days)
        ],
        current_setpoint=state.setpoint,
        applied_setpoint=applied.value.number if applied else None,
        next=NextTransitionOut(at=state.next_at.epoch, setpoint=state.next_setpoint)
        if state.next_at is not None and state.next_setpoint is not None
        else None,
        override=OverrideOut(
            active=bool(active.value.number),
            remaining_minutes=int(remaining.value.number) if remaining and remaining.value.number is not None else None,
        )
        if active
        else None,
        updated_at=view.updated_at.epoch,
    )


@router.get("/forecast", response_model=ForecastOut)
async def forecast(
    a: Api,
    lat: Annotated[float | None, Query(ge=-90, le=90)] = None,
    lon: Annotated[float | None, Query(ge=-180, le=180)] = None,
) -> ForecastOut:
    """Pluie dans l'heure et prévisions des jours à venir (Météo-France). Toujours 200 : ``place_known`` faux
    tant que le lieu de la maison n'est pas choisi ; ``rain`` nul et ``days`` vide quand le fournisseur ne répond pas
    ou ne couvre pas le lieu. ``lat`` et ``lon`` (ensemble) : autre lieu que la maison, par exemple la position du
    téléphone ; arrondi à ~1 km."""
    if (lat is None) != (lon is None):
        raise HTTPException(status_code=400, detail="lat et lon vont ensemble")
    if a.get_forecast is None:
        raise HTTPException(status_code=404, detail="prévisions non branchées")
    view = await a.get_forecast.run(Place.of(lat, lon) if lat is not None and lon is not None else None)
    rain = view.rain
    return ForecastOut(
        place_known=view.place_known,
        rain=RainOut(
            state=rain.state.value,
            starts_at=rain.starts_at.epoch if rain.starts_at else None,
            ends_at=rain.ends_at.epoch if rain.ends_at else None,
            peak=int(rain.peak),
            covered_until=rain.covered_until.epoch,
            updated_at=view.rain_updated_at.epoch if view.rain_updated_at else rain.covered_until.epoch,
            steps=[RainStepOut(start=s.start.epoch, duration=s.duration, level=int(s.level)) for s in rain.steps],
        )
        if rain is not None
        else None,
        days=[
            DayForecastOut(
                day=d.day.isoformat(),
                t_min=d.t_min,
                t_max=d.t_max,
                rain_mm=d.rain_mm,
                sky=d.sky.value,
                description=d.description,
                sunrise=d.sunrise.epoch if d.sunrise else None,
                sunset=d.sunset.epoch if d.sunset else None,
                uv=d.uv,
            )
            for d in view.days
        ],
        hours=[
            HourForecastOut(
                at=h.at.epoch,
                temperature=h.temperature,
                feels_like=h.feels_like,
                humidity=h.humidity,
                wind_kmh=h.wind_kmh,
                wind_direction=h.wind_direction,
                rain_mm=h.rain_mm,
                span_hours=h.span_hours,
                sky=h.sky.value,
                description=h.description,
            )
            for h in view.hours
        ],
        at_home=view.at_home,
        days_updated_at=view.days_updated_at.epoch if view.days_updated_at else None,
        outdoor=OutdoorOut(temperature=view.outdoor.temperature, at=view.outdoor.at.epoch) if view.outdoor else None,
    )


@router.get("/plugs/energy", response_model=list[PlugEnergyDayOut])
async def plug_energy(
    a: Api, from_: Annotated[str | None, Query(alias="from")] = None, to: str | None = None
) -> list[PlugEnergyDayOut]:
    """Énergie de chaque prise par jour (kWh), répartie heures creuses / pleines quand les relevés le permettent."""
    today = datetime.fromtimestamp(a.clock.now().epoch, PARIS).date()
    until = parse_day(to, "to", today)
    since = parse_day(from_, "from", until - timedelta(days=30))
    if since > until:
        raise bad_request("« from » doit être antérieur ou égal à « to »")
    if (until - since).days + 1 > MAX_TARIFF_DAYS:
        raise bad_request(f"période trop longue (maximum {MAX_TARIFF_DAYS} jours)")
    kwh = lambda wh: None if wh is None else round(wh / 1000, 3)  # noqa: E731
    return [
        PlugEnergyDayOut(
            plug_id=str(d.plug_id),
            day=d.day.isoformat(),
            kwh=round(d.wh / 1000, 3),
            off_peak_kwh=kwh(d.off_peak_wh),
            peak_kwh=kwh(d.peak_wh),
            unassigned_kwh=round(d.unassigned_wh / 1000, 3),
        )
        for d in await a.get_plug_energy.run(since, until)
    ]


@router.get("/plugs/energy/hourly", response_model=list[PlugEnergyHoursOut])
async def plug_energy_hourly(a: Api, day: str | None = None) -> list[PlugEnergyHoursOut]:
    """Énergie de chaque prise heure par heure (kWh) sur une journée (heure de Paris)."""
    today = datetime.fromtimestamp(a.clock.now().epoch, PARIS).date()
    wanted = parse_day(day, "day", today)
    if wanted > today:
        raise bad_request("« day » ne peut pas être dans le futur")
    return [
        PlugEnergyHoursOut(
            plug_id=str(p.plug_id),
            hours_kwh=[round(wh / 1000, 4) for wh in p.wh],
            unassigned_kwh=round(p.unassigned_wh / 1000, 4),
        )
        for p in await a.get_plug_energy.hourly(wanted)
    ]


@router.get("/settings/prices", response_model=PricesOut)
async def prices(a: Api) -> PricesOut:
    """Prix du kWh en heures creuses et pleines (réglage de l'utilisateur)."""
    p = await a.get_prices.run()
    return PricesOut(off_peak=p.off_peak, peak=p.peak)


@router.put("/settings/prices", response_model=PricesOut)
async def set_prices(body: PricesIn, a: Api) -> PricesOut:
    """Enregistre les prix du kWh ; ``null`` efface un prix. 400 s'il est hors limites (0 à 10 €)."""
    try:
        p = await a.set_prices.run(body.off_peak, body.peak)
    except InvalidSetting as exc:
        raise bad_request(str(exc)) from None
    return PricesOut(off_peak=p.off_peak, peak=p.peak)


def assignment_out(a: PlugAssignment) -> AssignmentOut:
    return AssignmentOut(plug_id=str(a.plug_id), appliance_id=str(a.appliance_id))


@router.get("/assignments", response_model=list[AssignmentOut])
async def assignments(a: Api) -> list[AssignmentOut]:
    """Prises connectées associées aux appareils de la maison (réglage de l'utilisateur)."""
    return [assignment_out(x) for x in await a.get_assignments.run()]


@router.put("/assignments/{plug_id}", response_model=list[AssignmentOut])
async def assign(plug_id: str, body: AssignmentIn, a: Api) -> list[AssignmentOut]:
    """Associe la prise à un lave-linge ou un lave-vaisselle, ou la dissocie (``appliance_id`` nul)."""
    try:
        updated = await a.set_assignment.run(
            EquipmentId(plug_id), EquipmentId(body.appliance_id) if body.appliance_id else None
        )
    except InvalidAssignment as exc:
        raise bad_request(str(exc)) from None
    return [assignment_out(x) for x in updated]


def found_out(f: FoundPlace) -> FoundPlaceOut:
    return FoundPlaceOut(
        name=f.name,
        postal_codes=list(f.postal_codes),
        latitude=f.place.latitude,
        longitude=f.place.longitude,
        address=f.address,
    )


@router.get("/settings/home-place", response_model=HomePlaceOut)
async def home_place(a: Api) -> HomePlaceOut:
    """Lieu de la maison pour les prévisions : son nom et d'où il vient (jamais les coordonnées)."""
    if a.get_home_place is None:
        raise HTTPException(status_code=404, detail="prévisions non branchées")
    home = await a.get_home_place.run()
    return HomePlaceOut(label=home.label if home else None)


@router.put("/settings/home-place", response_model=HomePlaceOut)
async def set_home_place(body: HomePlaceIn, a: Api) -> HomePlaceOut:
    """Choisit le lieu de la maison (arrondi à ~1 km). 400 si les coordonnées ou le nom sont invalides."""
    if a.set_home_place is None:
        raise HTTPException(status_code=404, detail="prévisions non branchées")
    try:
        home = await a.set_home_place.run(body.latitude, body.longitude, body.label)
    except InvalidSetting as exc:
        raise bad_request(str(exc)) from None
    return HomePlaceOut(label=home.label)


@router.delete("/settings/home-place", response_model=HomePlaceOut)
async def reset_home_place(a: Api) -> HomePlaceOut:
    """Oublie le lieu choisi : les prévisions attendent qu'on en choisisse un autre."""
    if a.set_home_place is None or a.get_home_place is None:
        raise HTTPException(status_code=404, detail="prévisions non branchées")
    await a.set_home_place.reset()
    return await home_place(a)


@router.get("/places/search", response_model=list[FoundPlaceOut])
async def search_places(a: Api, postal_code: Annotated[str, Query(min_length=1, max_length=10)]) -> list[FoundPlaceOut]:
    """Communes d'un code postal (geo.api.gouv.fr). 400 si pas 5 chiffres, 502 si l'annuaire est injoignable."""
    if a.find_places is None:
        raise HTTPException(status_code=404, detail="prévisions non branchées")
    try:
        return [found_out(f) for f in await a.find_places.by_postal_code(postal_code)]
    except InvalidSetting as exc:
        raise bad_request(str(exc)) from None
    except ProviderError:
        raise HTTPException(status_code=502, detail="annuaire des communes injoignable") from None


@router.post("/places/address", response_model=list[FoundPlaceOut])
async def search_address(body: AddressSearchIn, a: Api) -> list[FoundPlaceOut]:
    """Adresses proches de la saisie (Géoplateforme). En POST : l'adresse reste hors des journaux d'accès.

    N'écrit rien. 400 si la saisie est trop courte ou trop longue, 502 si l'annuaire est injoignable.
    """
    if a.find_places is None:
        raise HTTPException(status_code=404, detail="prévisions non branchées")
    try:
        return [found_out(f) for f in await a.find_places.by_address(body.query)]
    except InvalidSetting as exc:
        raise bad_request(str(exc)) from None
    except ProviderError:
        raise HTTPException(status_code=502, detail="annuaire des adresses injoignable") from None


@router.get("/places/locate", response_model=FoundPlaceOut)
async def locate_place(
    a: Api,
    lat: Annotated[float, Query(ge=-90, le=90)],
    lon: Annotated[float, Query(ge=-180, le=180)],
) -> FoundPlaceOut:
    """Commune qui contient la position donnée. 404 hors de France, 502 si l'annuaire est injoignable."""
    if a.find_places is None:
        raise HTTPException(status_code=404, detail="prévisions non branchées")
    try:
        found = await a.find_places.at(lat, lon)
    except InvalidSetting as exc:
        raise bad_request(str(exc)) from None
    except ProviderError:
        raise HTTPException(status_code=502, detail="annuaire des communes injoignable") from None
    if found is None:
        raise HTTPException(status_code=404, detail="aucune commune à cet endroit")
    return found_out(found)
