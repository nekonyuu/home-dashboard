import { useMemo } from "react";

import { useCycles, useEnergy, useLatest, useLiveRefresh, useSeries } from "../api/hooks";
import { ChartCard } from "../components/charts";
import { CyclesCard } from "../components/CyclesCard";
import { IconClock, IconDrop, IconThermo } from "../components/icons";
import { ErrorState, PageHeader, Segmented, TechDetails } from "../components/ui";
import { Figure, Status, TopicHero } from "../ds";
import { cycleBands, shiftDay } from "../lib/bands";
import { celsius, DHW_TOLERANCE, dhwState, kwhOrDash, numeric, reached } from "../lib/comfort";
import { summarizeCycles } from "../lib/cycles";
import { dailyTotals, formatMonth, monthComparison } from "../lib/energy";
import { formatClock, formatDuration, formatLatest, formatNumberOnly } from "../lib/format";
import { dhwSentence } from "../lib/heatingSummary";
import { findMetric, indexLatest } from "../lib/latest";
import { isoDay } from "../lib/range";
import { usePreset } from "../lib/usePreset";
import "./Topics.css";

const CURVE = [
  { equipment: "dhw", metric: "dhw_temperature" },
  { equipment: "dhw", metric: "dhw_setpoint" },
];
const WEEK = 7;
const DAY = 86_400;

export function Dhw() {
  useLiveRefresh();
  const latest = useLatest();
  const index = indexLatest(latest.data);
  const period = usePreset("24h");
  const curve = useSeries(CURVE, period.range);
  const now = Date.now();
  const to = Math.floor(now / 60_000) * 60;
  const week = useCycles(to - WEEK * DAY, to);
  const shown = useCycles(period.range.from, period.range.to);
  const today = isoDay(now);
  const energy = useEnergy(shiftDay(today, -62), today);
  const pending = latest.isPending;

  const temp = numeric(findMetric(index, "dhw_temperature"));
  const setpoint = numeric(findMetric(index, "dhw_setpoint"));
  const onValue = findMetric(index, "dhw_on")?.value;
  const on = typeof onValue === "boolean" ? onValue : null;
  const weekCycles = week.data ?? [];
  const last = weekCycles.length ? weekCycles[weekCycles.length - 1] : undefined;
  const state = dhwState(on, last?.ongoing ?? false, temp, setpoint);
  const summary = summarizeCycles(weekCycles, WEEK);
  const ok = reached(temp, setpoint, DHW_TOLERANCE);

  const month = useMemo(() => (energy.data ? monthComparison(dailyTotals(energy.data)) : null), [energy.data]);
  const bands = useMemo(() => cycleBands(shown.data ?? [], Date.now() / 1000), [shown.data]);
  const periods = period.options.filter((o) => o.id !== "1an");

  const cur = month?.current;
  const dhwKwh = cur && cur.days > 0 ? cur.dhw : null;
  const counter = findMetric(index, "energy_dhw_cumulative");
  const counterRaw = numeric(counter);
  const counterKwh = counterRaw === null ? null : counter?.unit === "Wh" ? counterRaw / 1000 : counterRaw;

  const sentence = pending
    ? "Lecture des dernières mesures…"
    : dhwSentence({
        temp,
        setpoint,
        state,
        heatingSince: last?.ongoing ? formatClock(last.start) : null,
        weekCount: week.isPending ? null : summary.count,
      });
  const status =
    state === "off" ? (
      <Status tone="critical">Désactivée</Status>
    ) : state === "heating" ? (
      <Status tone="info">En chauffe</Status>
    ) : state === "ready" ? (
      <Status tone="good">Prête</Status>
    ) : state === "below" ? (
      <Status tone="info">Sous la consigne</Status>
    ) : null;

  const techRows: [string, string][] = [];
  const add = (label: string, key: string) => {
    const l = findMetric(index, key);
    if (l) techRows.push([label, formatLatest(l)]);
  };
  add("Charge cible (V40)", "dhw_charge_setpoint");
  add("Boost", "dhw_boost");
  add("Eau chaude activée", "dhw_on");
  add("Vanne 3 voies", "dhw_status");
  if (counterKwh !== null) techRows.push(["Compteur ECS cumulé", `${formatNumberOnly(counterKwh, "kWh")} kWh`]);

  return (
    <>
      <PageHeader
        title="Eau chaude"
        subtitle="Ballon de la pompe à chaleur : est-il chaud, quand chauffe-t-il, combien ça coûte"
        actions={<Segmented label="Période" options={periods} value={period.id} onChange={period.setId} />}
      />
      {(latest.isError || curve.error || week.error) && <ErrorState error={latest.error ?? curve.error ?? week.error} />}
      <div className="stack topic-page">
        <TopicHero tone="dhw" sentence={sentence} status={status}>
          <Figure
            label="Température du ballon"
            icon={<IconThermo size={15} />}
            value={temp === null ? "—" : formatNumberOnly(temp, "°C")}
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
            label="Dernière chauffe"
            icon={<IconClock size={15} />}
            value={last ? formatClock(last.start) : "—"}
            loading={week.isPending}
            meta={
              last
                ? last.ongoing
                  ? "en cours"
                  : [
                      last.duration_seconds === null ? null : formatDuration(last.duration_seconds),
                      last.start_temperature !== null && last.end_temperature !== null
                        ? `${formatNumberOnly(last.start_temperature, "°C")} → ${formatNumberOnly(last.end_temperature, "°C")} °C`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                : "Aucune chauffe sur 7 jours"
            }
          />
          <Figure
            label="Chauffes sur 7 jours"
            value={String(summary.count)}
            loading={week.isPending}
            meta={summary.meanDuration === null ? undefined : `durée moyenne ${formatDuration(summary.meanDuration)}`}
          />
          <Figure
            label="Électricité eau chaude"
            icon={<IconDrop size={15} />}
            value={kwhOrDash(dhwKwh)}
            unit="kWh"
            loading={energy.isPending}
            meta={
              cur && dhwKwh !== null
                ? `${formatMonth(cur.to.slice(0, 7), true)} · ${kwhOrDash(dhwKwh / cur.days)} kWh/jour${
                    cur.kwh > 0 ? ` · ${Math.round((dhwKwh / cur.kwh) * 100)} % du total` : ""
                  }`
                : undefined
            }
          />
        </TopicHero>

        <ChartCard
          title="Température du ballon"
          subtitle="Consigne en pointillé · chauffes en fond"
          series={curve.series}
          loading={curve.loading}
          height={280}
          bands={bands}
          bandColor="--series-2"
          bandLabel="Chauffe"
        />
        <CyclesCard />
        <TechDetails hint="charge V40, boost, vanne…" rows={techRows}>
          <p className="note" style={{ margin: "0 0 16px" }}>
            Le volume d'eau chaude restant n'est pas fourni par ce ballon.
          </p>
        </TechDetails>
      </div>
    </>
  );
}
