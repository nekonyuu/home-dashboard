import { useMemo } from "react";

import { Link } from "react-router-dom";

import { useEquipment, useForecast, useLatest, useSeries } from "../api/hooks";
import { DaysCard, RainCard } from "../components/ForecastCards";
import { ChartCard } from "../components/charts";
import { IconGauge, IconOutdoor, IconThermo, IconWeather } from "../components/icons";
import { ErrorState, PageHeader, Segmented, TechDetails } from "../components/ui";
import { useNow } from "../components/useNow";
import { BigValue, Figure, Status, Surface, SurfaceHead, TopicHero } from "../ds";
import { formatAge, formatNumberOnly } from "../lib/format";
import { indexLatest } from "../lib/latest";
import type { ColoredSeries } from "../lib/palette";
import { usePreset } from "../lib/usePreset";
import {
  AIR_LABEL,
  AIR_TONE,
  airLevel,
  HUMIDITY_LABEL,
  humidityLevel,
  type ModuleReading,
  moduleColors,
  readModule,
  splitModules,
  STALE_AFTER,
  weatherModules,
  weatherSentence,
  worstAir,
} from "../lib/weather";
import "./Pages.css";
import "./Topics.css";

const LOW_BATTERY = 20;

const deg = (v: number | null) => (v === null ? "—" : formatNumberOnly(v, "°C"));

/** Une ligne « libellé · valeur » d'une carte de module. */
function Row({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="wx-row">
      <dt>{label}</dt>
      <dd>
        {value}
        {note && <span className="wx-note">{note}</span>}
      </dd>
    </div>
  );
}

function ModuleCard({ m, color }: { m: ModuleReading; color: string }) {
  const level = m.outdoor ? null : airLevel(m.co2);
  const humidity = m.outdoor ? null : humidityLevel(m.humidity);
  const stale = m.age !== null && m.age > STALE_AFTER;
  return (
    <Surface as="div" className={`wx-card${m.offline ? " pg-offline" : ""}`}>
      <SurfaceHead
        icon={m.outdoor ? <IconOutdoor size={18} style={{ color: `var(${color})` }} /> : <IconThermo size={18} style={{ color: `var(${color})` }} />}
        title={<span className="wx-name">{m.label}</span>}
        aside={
          m.offline ? (
            <Status tone="neutral">Hors ligne</Status>
          ) : level ? (
            <Status tone={AIR_TONE[level]}>{AIR_LABEL[level]}</Status>
          ) : (
            <span className="meta">{m.outdoor ? "Extérieur" : "Intérieur"}</span>
          )
        }
      />
      <BigValue value={deg(m.temperature)} unit="°C" />
      <dl className="wx-rows">
        {m.humidity !== null && <Row label="Humidité" value={`${formatNumberOnly(m.humidity, "%")} %`} note={humidity && humidity !== "ok" ? HUMIDITY_LABEL[humidity].toLowerCase() : undefined} />}
        {m.co2 !== null && <Row label="CO₂" value={`${formatNumberOnly(m.co2, "ppm")} ppm`} />}
        {m.noise !== null && <Row label="Bruit" value={`${formatNumberOnly(m.noise, "dB")} dB`} />}
        {m.pressure !== null && <Row label="Pression" value={`${formatNumberOnly(m.pressure, "hPa")} hPa`} />}
      </dl>
      <p className="meta wx-foot">
        {m.offline || stale
          ? m.age === null
            ? "Aucune mesure"
            : `Dernière mesure ${formatAge(m.age)}`
          : m.age === null
            ? "Aucune mesure"
            : `Mesuré ${formatAge(m.age)}`}
        {m.battery !== null && (
          <>
            {" · "}
            {m.battery <= LOW_BATTERY ? <Status tone="warning">Batterie faible ({m.battery} %)</Status> : `batterie ${formatNumberOnly(m.battery, "%")} %`}
          </>
        )}
      </p>
    </Surface>
  );
}

interface Chart {
  key: string;
  metric: string;
  title: string;
  subtitle: string;
  /** Seulement les modules intérieurs (le CO₂ n'a pas de sens dehors) ; sinon tous ceux qui mesurent. */
  indoorOnly?: boolean;
  yFromZero?: boolean;
}

const CHARTS: Chart[] = [
  { key: "t", metric: "temperature", title: "Température", subtitle: "Chaque module garde sa couleur" },
  { key: "h", metric: "humidity", title: "Humidité", subtitle: "Confort entre 40 et 60 %" },
  { key: "c", metric: "co2", title: "CO₂", subtitle: "Au-dessus de 800 ppm, pensez à aérer", indoorOnly: true },
  { key: "n", metric: "noise", title: "Bruit", subtitle: "Niveau sonore de la station", indoorOnly: true },
  { key: "p", metric: "pressure", title: "Pression atmosphérique", subtitle: "Niveau de la mer", indoorOnly: true },
];

export function Weather() {
  const equipment = useEquipment();
  const latest = useLatest();
  const forecast = useForecast();
  const now = useNow();
  const period = usePreset("24h");
  const modules = useMemo(() => weatherModules(equipment.data), [equipment.data]);
  const colors = useMemo(() => moduleColors(modules), [modules]);
  const index = indexLatest(latest.data);
  const readings = modules.map((m) => readModule(m, index));
  const { indoor, outdoor } = splitModules(modules);

  // Un module n'a de courbe que pour les mesures qu'il expose (déduit des dernières valeurs).
  const wanted = CHARTS.flatMap((c) =>
    (c.indoorOnly ? indoor : modules)
      .filter((m) => index.has(`${m.id}/${c.metric}`))
      .map((m) => ({ equipment: m.id, metric: c.metric })),
  );
  const curves = useSeries(wanted, period.range);
  const labels = new Map(modules.map((m) => [m.id, m.label]));
  const byChart = (metric: string): ColoredSeries[] =>
    curves.series
      .filter((s) => s.metric === metric)
      .map((s) => ({ ...s, label: labels.get(s.equipment) ?? s.label, color: colors.get(s.equipment) }))
      .sort((a, b) => modules.findIndex((m) => m.id === a.equipment) - modules.findIndex((m) => m.id === b.equipment));

  const pending = equipment.isPending || latest.isPending;
  const fc = forecast.data ?? null; // nul tant que METEOFRANCE_* n'est pas configuré
  const showStation = pending || modules.length > 0;
  const empty = !showStation && !forecast.isPending && !fc;
  const rooms = readings.filter((r) => !r.outdoor && !r.offline);
  const out = readings.find((r) => r.outdoor && !r.offline && r.temperature !== null);
  const temps = rooms.map((r) => r.temperature).filter((t): t is number => t !== null);
  const worst = worstAir(rooms.map((r) => airLevel(r.co2)));
  const highest = rooms.filter((r) => r.co2 !== null).sort((a, b) => (b.co2 as number) - (a.co2 as number))[0];
  const base = readings.find((r) => r.pressure !== null);
  const periods = period.options.filter((o) => o.id !== "1an");

  const techRows: [string, string][] = readings.flatMap((r) => [
    [`${r.label} · dernière mesure`, r.age === null ? "—" : formatAge(r.age)] as [string, string],
    ...(r.battery !== null ? ([[`${r.label} · batterie`, `${formatNumberOnly(r.battery, "%")} %`]] as [string, string][]) : []),
  ]);

  return (
    <>
      <PageHeader
        title="Air & météo"
        subtitle={
          modules.length === 0 && fc
            ? "Prévisions Météo-France : pluie dans l'heure et prochains jours"
            : fc
              ? "Station Netatmo et prévisions Météo-France"
              : "Station Netatmo : dehors et dans chaque pièce"
        }
        actions={modules.length > 0 ? <Segmented label="Période" options={periods} value={period.id} onChange={period.setId} /> : undefined}
      />
      {(equipment.isError || latest.isError || forecast.isError || curves.error) && (
        <ErrorState error={equipment.error ?? latest.error ?? forecast.error ?? curves.error} />
      )}
      <div className="stack topic-page">
        {empty ? (
          <div className="card empty-state">
            <IconWeather size={28} />
            <strong style={{ color: "var(--text-2)" }}>Aucune station météo connectée</strong>
            <span>
              Renseignez NETATMO_CLIENT_ID, NETATMO_CLIENT_SECRET et NETATMO_REFRESH_TOKEN (station), et/ou METEOFRANCE_TOKEN
              (prévisions) dans le fichier .env puis redémarrez ; le lieu se choisit ensuite dans les Réglages.
            </span>
          </div>
        ) : (
          <>
            {showStation && (
            <TopicHero
              tone="weather"
              sentence={pending ? "Lecture des mesures de la station…" : weatherSentence(readings)}
              status={worst ? <Status tone={AIR_TONE[worst]}>{AIR_LABEL[worst]}</Status> : undefined}
            >
              <Figure
                label="Dehors"
                icon={<IconOutdoor size={15} />}
                value={out ? deg(out.temperature) : "—"}
                unit="°C"
                loading={pending}
                meta={out?.humidity != null ? `humidité ${formatNumberOnly(out.humidity, "%")} %` : outdoor.length === 0 ? "pas de sonde extérieure" : undefined}
              />
              <Figure
                label="Dedans"
                icon={<IconThermo size={15} />}
                value={temps.length ? deg(temps.reduce((a, b) => a + b, 0) / temps.length) : "—"}
                unit="°C"
                loading={pending}
                meta={temps.length > 1 ? `moyenne · de ${deg(Math.min(...temps))} à ${deg(Math.max(...temps))} °C` : undefined}
              />
              <Figure
                label="CO₂ le plus haut"
                icon={<IconWeather size={15} />}
                value={highest ? formatNumberOnly(highest.co2 as number, "ppm") : "—"}
                unit="ppm"
                loading={pending}
                meta={highest?.label}
              />
              <Figure
                label="Pression"
                icon={<IconGauge size={15} />}
                value={base ? formatNumberOnly(base.pressure as number, "hPa") : "—"}
                unit="hPa"
                loading={pending}
                meta={base?.noise != null ? `bruit ${formatNumberOnly(base.noise, "dB")} dB` : undefined}
              />
            </TopicHero>
            )}

            {fc && !fc.place_known && (
              <div className="card empty-state">
                <IconWeather size={28} />
                <strong style={{ color: "var(--text-2)" }}>Aucun lieu choisi pour les prévisions</strong>
                <span>
                  Choisissez le lieu de la maison par sa position ou son code postal dans les{" "}
                  <Link to="/reglages">Réglages</Link>.
                </span>
              </div>
            )}

            {fc && fc.place_known && (
              <div className="wx-forecast">
                <RainCard rain={fc.rain} now={now} />
                <DaysCard forecast={fc} now={now} />
              </div>
            )}

            {showStation && (
              <>
            <div className="wx-grid">
              {pending
                ? [0, 1, 2].map((i) => <div key={i} className="card skeleton" style={{ minHeight: 190 }} />)
                : [...indoor, ...outdoor].map((m) => (
                    <ModuleCard key={m.id} m={readings.find((r) => r.id === m.id) as ModuleReading} color={colors.get(m.id) ?? "--series-1"} />
                  ))}
            </div>

            {CHARTS.map((c) => {
              const series = byChart(c.metric);
              if (!curves.loading && series.length === 0) return null;
              return <ChartCard key={c.key} title={c.title} subtitle={c.subtitle} series={series} loading={curves.loading} height={240} />;
            })}

            <TechDetails hint="dernières mesures, batteries" rows={techRows} />
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
