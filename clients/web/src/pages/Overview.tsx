import { useMemo } from "react";
import { Link } from "react-router-dom";

import { useCycles, useEnergy, useEquipment, useForecast, useLatest, useLiveRefresh } from "../api/hooks";
import type { Equipment, ForecastRain, Latest } from "../api/types";
import { useNow } from "../components/useNow";
import { ApplianceIcon, metricsOf, summaryOf } from "../components/home";
import { IconWeather } from "../components/icons";
import { useSystemState } from "../components/StatusBanner";
import { ErrorState, PageHeader } from "../components/ui";
import { useDayConsumption } from "../components/useDayConsumption";
import { type DayTimelineData, useDayTimeline } from "../components/useDayTimeline";
import {
  BigValue,
  DayBars,
  DayTimeline,
  greeting,
  HouseScene,
  isNight,
  MetricTile,
  ProgressRing,
  Status,
  Surface,
  SurfaceHead,
} from "../ds";
import { dhwState, reached } from "../lib/comfort";
import { formatSmallKwh } from "../lib/consumption";
import { dailyTotals, formatMonth, monthComparison } from "../lib/energy";
import { formatAge, formatChange, formatClock, formatKwh, formatNumberOnly } from "../lib/format";
import { APPLIANCE_NAME, houseSummary } from "../lib/house";
import { cyclePhase, formatEndTime, homeAppliances, isNoteworthy, num } from "../lib/home";
import { findMetric, indexLatest } from "../lib/latest";
import { parisHour } from "../lib/meteo";
import { isoDay } from "../lib/range";
import { rainTile } from "../lib/forecast";
import { parisDay } from "../lib/timeline";
import { AIR_LABEL, AIR_TONE, airLevel, type ModuleReading, readModule, splitModules, weatherModules, worstAir } from "../lib/weather";

const WEEK = 7 * 86_400;
const DAY_MS = 86_400_000;
const today = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long" });

/** « 20,4° » : nombre seul suivi du degré, pour la scène et les tuiles. */
function degrees(l: Latest | undefined): string | undefined {
  const v = num(l);
  return v === null ? undefined : `${formatNumberOnly(v, "°C")}°`;
}

const DHW_LABEL = { off: "désactivée", heating: "en chauffe", ready: "prête", below: "sous la consigne" } as const;

/** Pastille d'état sur la scène : discrète si tout va bien, sinon lien vers la page Système. */
function SystemPill({ errors }: { errors: number }) {
  const { loading, problem } = useSystemState();
  if (loading) return null;
  if (errors > 0)
    return (
      <Link to="/chauffage">
        <Status tone="critical" onDark>
          {errors > 1 ? `${errors} erreurs` : "1 erreur"} sur la pompe à chaleur
        </Status>
      </Link>
    );
  if (!problem)
    return (
      <Status tone="good" onDark>
        Tout fonctionne
      </Status>
    );
  return (
    <Link to="/systeme">
      <Status tone={problem.tone} onDark>
        À vérifier : voir le système
      </Status>
    </Link>
  );
}

interface ApplianceState {
  equipment: Equipment;
  running: boolean;
  progress: number | null;
  end: string | null;
}

function applianceStates(appliances: Equipment[], index: Map<string, Latest>): ApplianceState[] {
  return appliances.map((a) => {
    const get = metricsOf(index, a.id);
    const running = a.available !== false && ["running", "paused"].includes(cyclePhase(get("run_state")?.value));
    const remaining = get("remaining_minutes");
    const end = running && remaining && (num(remaining) ?? 0) > 0 ? formatEndTime(remaining.polled_at, num(remaining) as number) : null;
    return { equipment: a, running, progress: summaryOf(a, get).progress, end };
  });
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Électricité du jour, heure par heure et par poste (pompe à chaleur et prises), sur le même axe que le fil de la journée ;
 * en pied, le mois de la pompe à chaleur publié par Atlantic et sa comparaison.
 */
function ConsumptionCard({ timeline }: { timeline: DayTimelineData }) {
  const now = Date.now();
  const c = useDayConsumption(parisDay(now));
  const energy = useEnergy(isoDay(now - 62 * DAY_MS), isoDay(now));
  const month = useMemo(() => monthComparison(dailyTotals(energy.data ?? [])), [energy.data]);
  return (
    <DayBars
      title="Consommation du jour"
      aside={
        c.lanes.length > 0 && (
          <div className="home-energy-figure">
            <BigValue value={formatKwh(c.kwh)} unit="kWh" />
            <span className="meta">{c.partial ? "au moins, mesurés depuis minuit" : "mesurés depuis minuit"}</span>
          </div>
        )
      }
      from={timeline.from}
      to={timeline.to}
      now={timeline.now}
      ticks={timeline.ticks}
      offPeak={timeline.offPeak}
      lanes={c.lanes.map((l) => ({
        ...l,
        bars: l.hours.map((h) => ({ start: h.start, end: h.end, value: h.kwh })),
        total: `${l.unknown.length > 0 ? "≥ " : ""}${formatSmallKwh(l.kwh)}`,
      }))}
      formatHour={(t) => `${parisHour(t)} h – ${parisHour(t) + 1} h`}
      formatValue={formatSmallKwh}
      empty={
        c.error ? <ErrorState error={c.error} /> : <p className="ds-text">{c.pending ? "Lecture des consommations…" : "Aucune consommation mesurée aujourd'hui."}</p>
      }
      footer={
        <div className="home-energy-foot">
          {month && (
            <span className="ds-text">
              Pompe à chaleur en {formatMonth(month.current.from.slice(0, 7))}, au {Number(month.current.to.slice(8, 10))} : <b>{formatKwh(month.current.kwh)} kWh</b>
              {month.change !== null && `, ${formatChange(month.change)} par rapport à ${formatMonth(month.previous!.from.slice(0, 7))} à la même date`}
            </span>
          )}
          <Link to="/energie" className="ds-link">
            Énergie →
          </Link>
        </div>
      }
    />
  );
}

/**
 * Station météo : dehors puis chaque pièce (température, CO₂), plus la pluie dans l'heure quand Météo-France est
 * configuré ; absente tant qu'il n'y a ni station ni prévision.
 */
function WeatherCard({
  equipment,
  index,
  rain,
  now,
}: {
  equipment: Equipment[] | undefined;
  index: Map<string, Latest>;
  rain: ForecastRain | null;
  now: number;
}) {
  const modules = weatherModules(equipment);
  if (modules.length === 0 && rain === null) return null;
  const { indoor, outdoor } = splitModules(modules);
  const readings = [...outdoor, ...indoor].map((m) => readModule(m, index));
  const worst = worstAir(readings.filter((r) => !r.outdoor && !r.offline).map((r) => airLevel(r.co2)));
  const meta = (r: ModuleReading) => {
    if (r.offline) return "hors ligne";
    const level = r.outdoor ? null : airLevel(r.co2);
    if (level) return `CO₂ ${formatNumberOnly(r.co2 as number, "ppm")} ppm · ${AIR_LABEL[level].toLowerCase()}`;
    return r.humidity === null ? undefined : `humidité ${formatNumberOnly(r.humidity, "%")} %`;
  };
  return (
    <Surface>
      <SurfaceHead
        icon={<IconWeather size={18} style={{ color: "var(--series-1)" }} />}
        title="Air & météo"
        aside={worst ? <Status tone={AIR_TONE[worst]}>{AIR_LABEL[worst]}</Status> : null}
      />
      <div className="home-weather ds-tiles-themed">
        {rain && (() => {
          const t = rainTile(rain, now);
          return <MetricTile label="Pluie · dans l'heure" value={t.value} meta={t.meta} tone={t.good ? "good" : undefined} />;
        })()}
        {readings.map((r) => (
          <MetricTile
            key={r.id}
            label={r.outdoor ? `${r.label} · dehors` : r.label}
            value={r.temperature === null ? "—" : `${formatNumberOnly(r.temperature, "°C")}°`}
            meta={meta(r)}
            tone={!r.outdoor && !r.offline && airLevel(r.co2) === "good" ? "good" : undefined}
          />
        ))}
      </div>
      <Link to="/meteo" className="ds-link">
        Météo →
      </Link>
      {modules.length > 0 && (
        <Link to="/air" className="ds-link">
          Air de la maison →
        </Link>
      )}
    </Surface>
  );
}

/** Appareils à signaler (cycle en cours, terminé, en erreur, porte ouverte…) ; les autres restent discrets. */
function NoteworthyAppliances({ index, appliances }: { index: Map<string, Latest>; appliances: Equipment[] }) {
  const shown = appliances.filter((a) => isNoteworthy(a, metricsOf(index, a.id)));
  if (shown.length === 0) return null;
  return (
    <div className="home-appliances">
      {shown.map((a) => {
        const s = summaryOf(a, metricsOf(index, a.id));
        return (
          <Surface key={a.id} to={`/appareils/${a.id}`} className="home-appliance" as="div">
            {s.progress !== null ? (
              <ProgressRing value={s.progress} label={`Progression du cycle, ${a.label}`} />
            ) : (
              <span className="appliance-icon">
                <ApplianceIcon kind={a.kind} size={22} />
              </span>
            )}
            <div className="home-appliance-text">
              <strong>{a.label}</strong>
              <span className="meta">
                {s.headline}
                {s.detail ? ` · ${s.detail}` : ""}
              </span>
            </div>
            <Status tone={s.tone}>{s.status}</Status>
          </Surface>
        );
      })}
    </div>
  );
}

export function Overview() {
  useLiveRefresh();
  const latest = useLatest();
  const equipment = useEquipment();
  const forecast = useForecast();
  const nowSeconds = useNow();
  const index = indexLatest(latest.data);
  const loading = latest.isPending;
  const now = new Date();
  const to = Math.floor(now.getTime() / 600_000) * 600;
  const cycles = useCycles(to - WEEK, to);
  const timeline = useDayTimeline(index, now.getTime());
  const appliances = homeAppliances(equipment.data);
  const states = applianceStates(appliances, index);

  const room = findMetric(index, "room_temperature");
  const setpoint = findMetric(index, "room_setpoint");
  const outdoor = findMetric(index, "outdoor_temperature");
  const flow = findMetric(index, "flow_temperature");
  const heatingOn = findMetric(index, "heating_ongoing")?.value === true;
  const dhwOn = findMetric(index, "dhw_on");
  const dhwTemp = findMetric(index, "dhw_temperature");
  const lastCycle = cycles.data?.at(-1);
  const dhwHeating = lastCycle?.ongoing === true;
  const heatingLane = timeline.lanes.find((l) => l.key === "heating")?.segments.at(-1);
  const heatingSince = heatingOn && heatingLane && heatingLane.end >= timeline.now - 600 ? formatClock(heatingLane.start) : null;
  const byKind = (kind: string) => states.find((s) => s.equipment.kind === kind);
  const fridge = appliances.find((a) => a.kind === "fridge");
  const fridgeSetpoint = fridge ? num(index.get(`${fridge.id}/fridge_setpoint`)) : null;

  const dhw = dhwState(typeof dhwOn?.value === "boolean" ? dhwOn.value : null, dhwHeating, num(dhwTemp), num(findMetric(index, "dhw_setpoint")));
  const summary = houseSummary({
    comfortReached: reached(num(room), num(setpoint)),
    heatingOn,
    heatingSince,
    dhw,
    running: states.filter((s) => s.running && APPLIANCE_NAME[s.equipment.kind]).map((s) => ({ name: APPLIANCE_NAME[s.equipment.kind], end: s.end })),
  });
  const pacActive = heatingOn || dhwHeating;
  const pacLabel = pacActive ? `en marche${degrees(flow) ? ` · départ ${degrees(flow)}` : ""}` : "à l'arrêt";
  const scene = (s: ApplianceState | undefined) =>
    s && { label: s.end ? `→ ${s.end}` : s.running ? "en cours" : "", active: s.running, progress: s.progress };

  const updated = latest.data?.length ? Math.min(...latest.data.map((l) => l.age_seconds)) : null;
  const date = today.format(now);

  return (
    <>
      <PageHeader
        title={greeting(now)}
        subtitle={`${capitalize(date)} · ${updated !== null ? `dernière mesure ${formatAge(updated)}` : "en attente des premières mesures"}`}
      />
      {latest.isError && <ErrorState error={latest.error} />}
      <div className="stack home">
        <HouseScene
          night={isNight(now)}
          summary={loading ? "Lecture des dernières mesures…" : summary}
          status={<SystemPill errors={num(findMetric(index, "active_errors")) ?? 0} />}
          label={`Coupe de la maison. ${summary}`}
          room={room && { value: degrees(room) ?? "—", setpoint: degrees(setpoint), heating: heatingOn }}
          outdoor={degrees(outdoor)}
          dhw={dhwTemp && { value: degrees(dhwTemp) ?? "—", heating: dhwHeating }}
          heatPump={{ active: pacActive, label: pacLabel }}
          washer={scene(byKind("washer"))}
          dishwasher={scene(byKind("dishwasher"))}
          fridge={fridge ? { label: fridgeSetpoint === null ? "" : `${fridgeSetpoint.toLocaleString("fr-FR")}°` } : undefined}
          tiles={
            <>
              <MetricTile label="Séjour" to="/chauffage" value={degrees(room) ?? "—"} meta={setpoint ? `consigne ${degrees(setpoint)}` : undefined} tone="good" />
              <MetricTile
                label="Eau chaude"
                to="/ecs"
                value={degrees(dhwTemp) ?? "—"}
                meta={dhw ? DHW_LABEL[dhw] : undefined}
                tone="dhw"
              />
              <MetricTile label="Dehors" value={degrees(outdoor) ?? "—"} />
              <MetricTile label="Pompe à chaleur" to="/chauffage" value={pacActive ? "En marche" : "À l'arrêt"} meta={degrees(flow) ? `départ ${degrees(flow)}` : undefined} tone="heat" />
            </>
          }
        />
        <NoteworthyAppliances index={index} appliances={appliances} />
        <DayTimeline title="Le fil de la journée" {...timeline} />
        <ConsumptionCard timeline={timeline} />
        <WeatherCard equipment={equipment.data} index={index} rain={forecast.data?.rain ?? null} now={nowSeconds} />
      </div>
    </>
  );
}
