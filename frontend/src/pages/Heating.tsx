import { useMemo } from "react";

import { useLatest, useLiveRefresh, usePower, useSchedule, useSeries, useTariffSplit } from "../api/hooks";
import { ChartCard } from "../components/charts";
import { HeatingPowerCard } from "../components/HeatingPowerCard";
import { IconGauge, IconOutdoor, IconThermo } from "../components/icons";
import { ScheduleCard } from "../components/ScheduleCard";
import { ErrorState, PageHeader, Segmented, TechDetails } from "../components/ui";
import { WhenOpen } from "../components/WhenOpen";
import { Figure, Status, TopicHero } from "../ds";
import { celsius, kwhOrDash, nextChange, numeric, reached, seriesMin } from "../lib/comfort";
import { formatLatest, formatNumberOnly } from "../lib/format";
import { heatingSentence } from "../lib/heatingSummary";
import { findMetric, indexLatest } from "../lib/latest";
import { dayEnergy } from "../lib/power";
import { isoDay } from "../lib/range";
import { tariffTotals } from "../lib/tariff";
import { usePreset } from "../lib/usePreset";
import { useTrends } from "../lib/useTrends";
import "./Topics.css";

const HOUSE = [
  { equipment: "room_1", metric: "room_temperature" },
  { equipment: "room_1", metric: "room_setpoint" },
  { equipment: "heat_pump", metric: "outdoor_temperature" },
];
const WATER = [
  { equipment: "generator", metric: "flow_temperature" },
  { equipment: "generator", metric: "return_temperature" },
  { equipment: "circuit_1", metric: "flow_setpoint" },
];
const PRESSURE = [{ equipment: "generator", metric: "water_pressure" }];

// Détails techniques : seules les mesures présentes sont affichées.
const TECH: [string, string][] = [
  ["Départ d'eau", "flow_temperature"],
  ["Retour d'eau", "return_temperature"],
  ["Consigne de départ", "flow_setpoint"],
  ["Pression du circuit", "water_pressure"],
  ["Modulation", "modulation"],
  ["Service de la PAC", "generator_status"],
  ["Mode du thermostat", "thermostat_mode"],
  ["Programmation", "setpoint_mode"],
  ["Chauffe en cours", "heating_ongoing"],
  ["Mode secours", "emergency_mode"],
  ["Erreurs actives", "active_errors"],
  ["Code erreur", "error_code"],
  ["Signal Wi-Fi", "wifi_rssi"],
];

/** Graphiques de l'eau du circuit : montés (donc chargés) seulement quand le bloc est ouvert. */
function WaterCharts({ period }: { period: ReturnType<typeof usePreset> }) {
  const water = useSeries(WATER, period.range);
  const pressure = useSeries(PRESSURE, period.range);
  return (
    <div className="grid-2 tech-charts">
      <ChartCard
        title="Eau du circuit"
        subtitle="Départ, retour et consigne de départ"
        series={water.series}
        loading={water.loading}
        height={220}
      />
      <ChartCard title="Pression du circuit" series={pressure.series} loading={pressure.loading} height={220} />
    </div>
  );
}

export function Heating() {
  useLiveRefresh();
  const latest = useLatest();
  const index = indexLatest(latest.data);
  const period = usePreset("24h");
  const house = useSeries(HOUSE, period.range);
  const trends = useTrends([HOUSE[2]]);
  const schedule = useSchedule();
  const today = isoDay(Date.now());
  const power = usePower(today);
  const split = useTariffSplit(today, today);
  const pending = latest.isPending;

  const room = numeric(findMetric(index, "room_temperature"));
  const setpoint = numeric(findMetric(index, "room_setpoint"));
  const ok = reached(room, setpoint);
  const outdoor = numeric(findMetric(index, "outdoor_temperature"));
  const outdoorMin = seriesMin(trends.get("heat_pump/outdoor_temperature"));
  const next = nextChange(schedule.data);
  const energy = useMemo(() => dayEnergy(power.data), [power.data]);
  const offPeakShare = useMemo(() => {
    if (!split.data) return null; // 404 : plages non configurées
    const t = tariffTotals(split.data);
    const total = t.offPeak + t.peak;
    return total > 0 ? Math.round((t.offPeak / total) * 100) : null;
  }, [split.data]);
  const heatingOn = findMetric(index, "heating_ongoing")?.value === true;
  const errors = numeric(findMetric(index, "active_errors")) ?? 0;
  const sentence = pending ? "Lecture des dernières mesures…" : heatingSentence({ room, setpoint, reached: ok, heatingOn, next });
  const status =
    errors > 0 ? (
      <Status tone="critical">{errors > 1 ? `${errors} erreurs PAC` : "1 erreur PAC"}</Status>
    ) : heatingOn ? (
      <Status tone="info">Chauffe en cours</Status>
    ) : ok === true ? (
      <Status tone="good">Consigne atteinte</Status>
    ) : ok === false ? (
      <Status tone="info">Sous la consigne</Status>
    ) : null;
  const error = latest.error ?? house.error ?? power.error;
  const periods = period.options.filter((o) => o.id !== "1an");

  const rows = TECH.flatMap(([label, key]) => {
    const l = findMetric(index, key);
    return l ? [[label, formatLatest(l)] as [string, string]] : [];
  });

  return (
    <>
      <PageHeader
        title="Chauffage"
        subtitle="Confort de la maison et ce qu'il coûte"
        actions={<Segmented label="Période" options={periods} value={period.id} onChange={period.setId} />}
      />
      {error && <ErrorState error={error} />}
      <div className="stack topic-page">
        <TopicHero tone="heat" sentence={sentence} status={status}>
          <Figure
            label="Ambiance"
            icon={<IconThermo size={15} />}
            value={room === null ? "—" : formatNumberOnly(room, "°C")}
            unit="°C"
            loading={pending}
            meta={
              setpoint === null ? undefined : (
                <>
                  Consigne {celsius(setpoint)}
                  {ok !== null && (
                    <>
                      {" · "}
                      <span className={ok ? "tone-good" : "tone-info"}>{ok ? "atteinte" : "en dessous"}</span>
                    </>
                  )}
                </>
              )
            }
          />
          <Figure
            label="Prochain changement"
            value={next ? formatNumberOnly(next.setpoint, "°C") : "—"}
            unit="°C"
            loading={schedule.isPending}
            meta={next ? `${next.dayLabel ? `${next.dayLabel} ` : ""}${next.at}, ${next.in}` : "Pas de programme suivi"}
          />
          <Figure
            label="Extérieur"
            icon={<IconOutdoor size={15} />}
            value={outdoor === null ? "—" : formatNumberOnly(outdoor, "°C")}
            unit="°C"
            loading={pending}
            meta={outdoorMin === null ? undefined : `minimum 24 h ${celsius(outdoorMin)}`}
          />
          <Figure
            label="Électricité aujourd'hui"
            icon={<IconGauge size={15} />}
            value={kwhOrDash(energy.kwh)}
            unit="kWh"
            loading={power.isPending}
            meta={
              <>
                {offPeakShare !== null ? `${offPeakShare} % en heures creuses` : "Chauffage seul"}
                {energy.skipped > 0 && (
                  <>
                    {" · "}
                    {energy.skipped} intervalle{energy.skipped > 1 ? "s" : ""} non réparti{energy.skipped > 1 ? "s" : ""}
                  </>
                )}
              </>
            }
          />
        </TopicHero>

        <ChartCard
          title="Températures"
          subtitle="Ambiance et consigne (pointillé), avec l'extérieur pour contexte"
          series={house.series}
          loading={house.loading}
        />
        <HeatingPowerCard />
        <ScheduleCard />
        <TechDetails hint="eau du circuit, pression, modulation…" rows={rows}>
          <WhenOpen>{() => <WaterCharts period={period} />}</WhenOpen>
        </TechDetails>
      </div>
    </>
  );
}
