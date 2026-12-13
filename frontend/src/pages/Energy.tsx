import { useMemo, useState } from "react";

import { useEnergy, useSeries } from "../api/hooks";
import type { EnergyDay } from "../api/types";
import { type Column, ColumnChart } from "../components/ColumnChart";
import { DjuScatter } from "../components/DjuScatter";
import { IconArrowDown, IconArrowUp, IconChart, IconTable } from "../components/icons";
import { MonthBars } from "../components/MonthBars";
import { AllEnergy, PlugsEnergy } from "../components/PlugEnergy";
import { PowerCard } from "../components/PowerCard";
import { TariffSplitCard } from "../components/TariffSplitCard";
import { ErrorState, PageHeader, Segmented } from "../components/ui";
import { Figure, LegendItem, Surface, SurfaceHead, TopicHero } from "../ds";
import "./Energy.css";
import { dailyTotals, degreeDays, formatMonth, heatingEfficiency, monthComparison, monthlyTotals } from "../lib/energy";
import {
  capitalize,
  formatDayRange,
  formatSignedPercent,
  linearFit,
  monthBarRows,
  type Period,
  periodBounds,
  previousPeriod,
  relativeChange,
  scatterPoints,
} from "../lib/energyView";
import { energySummary } from "../lib/energySummary";
import { formatDay, formatKwh, formatNumber } from "../lib/format";
import { ENERGY_CATEGORY } from "../lib/palette";
import { isoDay } from "../lib/range";

const PERIODS: { id: Period; label: string }[] = [
  { id: "month", label: "Mois en cours" },
  { id: "31", label: "31 jours" },
  { id: "365", label: "1 an" },
];
const VIEWS = [
  { id: "overview", label: "Vue d'ensemble" },
  { id: "analysis", label: "Analyse" },
];
type View = "overview" | "analysis";
const VIEW_KEY = "pac-energy-view";
const DAY_MS = 86_400_000;
const SCATTER_DAYS = 90;
const METEO_HINT = "kWh de chauffage par degré-jour (base 18 °C) : compare l'efficacité indépendamment de la météo";
const SPLITS = [
  { id: "usage", label: "Par usage" },
  { id: "tariff", label: "Par tarif" },
];
type Split = "usage" | "tariff";
const SPLIT_KEY = "pac-energy-split";

interface Group {
  key: string;
  label: string;
  color: string; // variable CSS
  match: (d: EnergyDay) => boolean;
}

// Couleurs distinctes de celles des usages (bleu/orange), paire adjacente validée de la palette.
const TARIFF_GROUPS: Group[] = [
  { key: "off_peak", label: "Heures creuses", color: "--series-3", match: (d) => d.tariff === "off_peak" },
  { key: "peak", label: "Heures pleines", color: "--series-4", match: (d) => d.tariff === "peak" },
  { key: "unknown", label: "Tarif inconnu", color: "--series-7", match: (d) => d.tariff === "unknown" },
];

function usageGroups(days: EnergyDay[]): Group[] {
  return [...new Set(days.map((d) => d.category))].sort().map((c) => ({
    key: `c${c}`,
    label: ENERGY_CATEGORY[c]?.label ?? `Catégorie ${c}`,
    color: ENERGY_CATEGORY[c]?.color ?? "--series-5",
    match: (d: EnergyDay) => d.category === c,
  }));
}

function readSplit(): Split {
  try {
    return localStorage.getItem(SPLIT_KEY) === "tariff" ? "tariff" : "usage";
  } catch {
    return "usage";
  }
}

function readView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === "analysis" ? "analysis" : "overview";
  } catch {
    return "overview";
  }
}

function sum(days: EnergyDay[], pick: (d: EnergyDay) => number | null): number {
  return days.reduce((a, d) => a + (pick(d) ?? 0), 0);
}

const SCOPES = [
  { id: "pac", label: "Pompe à chaleur" },
  { id: "plugs", label: "Prises" },
  { id: "all", label: "Tout" },
];
type Scope = "pac" | "plugs" | "all";
const SCOPE_KEY = "pac-energy-scope";
const SCOPE_SUBTITLE: Record<Scope, string> = {
  pac: "Électricité de la pompe à chaleur, déclarée par Atlantic",
  plugs: "Appareils sur prises connectées, mesurés par les prises",
  all: "Pompe à chaleur et appareils sur prise, côte à côte",
};

function readScope(): Scope {
  try {
    const v = localStorage.getItem(SCOPE_KEY);
    return v === "plugs" || v === "all" ? v : "pac";
  } catch {
    return "pac";
  }
}

export function Energy() {
  const [scope, setScopeState] = useState<Scope>(readScope);
  const setScope = (v: Scope) => {
    setScopeState(v);
    try {
      localStorage.setItem(SCOPE_KEY, v);
    } catch {
      /* préférence non mémorisée : sans conséquence */
    }
  };
  return (
    <>
      <PageHeader
        title="Énergie"
        subtitle={SCOPE_SUBTITLE[scope]}
        actions={<Segmented label="Périmètre" options={SCOPES} value={scope} onChange={(v) => setScope(v as Scope)} />}
      />
      {scope === "pac" ? <PacEnergy /> : scope === "plugs" ? <PlugsEnergy /> : <AllEnergy />}
    </>
  );
}

function PacEnergy() {
  const [view, setViewState] = useState<View>(readView);
  const setView = (v: View) => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* préférence non mémorisée : sans conséquence */
    }
  };
  const [period, setPeriod] = useState<Period>("month");
  const [asTable, setAsTable] = useState(false);
  const [split, setSplitState] = useState<Split>(readSplit);
  const setSplit = (v: Split) => {
    setSplitState(v);
    try {
      localStorage.setItem(SPLIT_KEY, v);
    } catch {
      /* préférence non mémorisée : sans conséquence */
    }
  };

  // un an de consommations chargé une fois ; la période du graphique en est un sous-ensemble
  const now = useMemo(() => Math.floor(Date.now() / 60_000) * 60_000, []);
  const today = isoDay(now);
  const { from, to } = periodBounds(period, now);
  const { data, isPending, error } = useEnergy(isoDay(now - 364 * DAY_MS), today);
  const all = useMemo(() => data ?? [], [data]);
  const days = useMemo(() => all.filter((d) => d.day >= from && d.day <= to), [all, from, to]);

  const { series: temps, loading: tempLoading } = useSeries(
    [{ equipment: "heat_pump", metric: "outdoor_temperature" }],
    { from: Math.floor((now - SCATTER_DAYS * DAY_MS) / 1000), to: Math.floor(now / 1000), bucket: "1d" },
  );
  const totals = useMemo(() => dailyTotals(all), [all]);
  const dju = useMemo(() => degreeDays(temps[0]?.points ?? []), [temps]);
  const comparison = useMemo(() => monthComparison(totals), [totals]);
  const monthRows = useMemo(() => monthBarRows(monthlyTotals(totals)), [totals]);
  const points = useMemo(
    () => scatterPoints(totals, dju, isoDay(now - (SCATTER_DAYS - 1) * DAY_MS), today),
    [totals, dju, now, today],
  );
  const fit = useMemo(() => linearFit(points), [points]);

  const { groups, others } = useMemo(() => {
    const usage = usageGroups(days);
    const tariff = TARIFF_GROUPS.filter((g) => days.some(g.match));
    return split === "usage" ? { groups: usage, others: tariff } : { groups: tariff, others: usage };
  }, [days, split]);

  const columns: Column[] = useMemo(() => {
    const byDay = new Map<string, EnergyDay[]>();
    for (const d of days) byDay.set(d.day, [...(byDay.get(d.day) ?? []), d]);
    return [...byDay.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, rows]) => ({
        key: day,
        label: day.slice(8, 10) + "/" + day.slice(5, 7),
        title: formatDay(day),
        segments: groups.map((g) => ({
          key: g.key,
          label: g.label,
          color: g.color,
          value: sum(rows.filter(g.match), (r) => r.kwh),
        })),
        // l'autre ventilation, en complément dans l'infobulle
        detail: others
          .map((g) => [g.label, sum(rows.filter(g.match), (r) => r.kwh)] as const)
          .filter(([, v]) => v > 0)
          .map(([label, v]) => `${label} : ${formatNumber(v, "kWh")}`),
      }));
  }, [days, groups, others]);

  const empty = !isPending && !error && all.length === 0;

  // ----- chiffres clés (mois en cours) -----
  const cur = comparison?.current;
  const prev = comparison?.previous ?? null;
  const curMonth = cur ? cur.from.slice(0, 7) : "";
  const prevBounds = cur ? previousPeriod(cur.from, cur.to) : null;
  const prevMonth = prevBounds ? prevBounds.from.slice(0, 7) : "";
  const eff = cur ? heatingEfficiency(totals, dju, cur.from, cur.to) : null;
  const prevEff = prevBounds ? heatingEfficiency(totals, dju, prevBounds.from, prevBounds.to) : null;
  const effChange = eff && prevEff ? relativeChange(eff.kwhPerDju, prevEff.kwhPerDju) : null;
  const change = comparison?.change ?? null;
  const dayCount = cur ? Number(cur.to.slice(8, 10)) : 0;
  const summary = energySummary({
    month: cur ? curMonth : null,
    kwh: cur?.kwh ?? 0,
    change,
    previousMonth: prev ? prevMonth : null,
    // météo comparée sur les seuls jours couverts des deux côtés (DJU moyens par jour)
    djuPerDay: eff ? eff.dju / eff.days : null,
    previousDjuPerDay: prevEff ? prevEff.dju / prevEff.days : null,
  });

  return (
    <>
      {error && <ErrorState error={error} />}
      {empty ? (
        <div className="card empty-state">
          <strong>Aucune consommation reçue pour le moment</strong>
          <span>
            Atlantic publie les consommations avec un jour de décalage. Elles apparaîtront ici dès que la collecte en aura reçu.
          </span>
        </div>
      ) : (
        <div className="stack">
          <div className="energy-toolbar">
            <Segmented label="Vue" options={VIEWS} value={view} onChange={(v) => setView(v as View)} />
          </div>
          <TopicHero tone="energy" sentence={isPending ? "Lecture des consommations…" : summary}>
            <Figure
              label={cur ? `${capitalize(formatMonth(curMonth, true))} (1–${dayCount})` : "Mois en cours"}
              value={cur ? formatKwh(cur.kwh) : "—"}
              unit="kWh"
              meta={
                cur && (
                  <>
                    {cur.cost !== null && `${formatNumber(cur.cost, null)} € estimés · `}
                    {formatKwh(cur.kwh / Math.max(cur.days, 1))} kWh/jour
                  </>
                )
              }
              loading={isPending}
            />
            <Figure
              label={prevMonth ? `Vs ${formatMonth(prevMonth, true)}, même période` : "Vs mois précédent"}
              value={
                change === null ? (
                  "—"
                ) : (
                  <>
                    {change >= 0 ? <IconArrowUp size={22} /> : <IconArrowDown size={22} />}
                    {formatSignedPercent(change)}
                  </>
                )
              }
              unit="%"
              meta={
                prev && prevBounds
                  ? `${formatKwh(prev.kwh)} kWh ${formatDayRange(prevBounds.from, prevBounds.to)}`
                  : "mois précédent incomplet"
              }
              loading={isPending}
            />
            <Figure
              label={
                <span className="kpi-hint" title={METEO_HINT}>
                  Corrigé de la météo <span className="badge">DJU</span>
                </span>
              }
              value={eff ? formatNumber(eff.kwhPerDju, null) : "—"}
              unit="kWh/DJU"
              meta={
                !eff
                  ? "pas assez de froid ou de relevés"
                  : effChange !== null && prevEff
                    ? `${formatSignedPercent(effChange)} % vs ${formatMonth(prevMonth, true)} (${formatNumber(prevEff.kwhPerDju, null)})`
                    : "pas de comparaison avec le mois précédent"
              }
              loading={isPending || tempLoading}
            />
            <Figure
              label="Heures creuses"
              value={cur && cur.kwh > 0 ? String(Math.round((cur.offPeak / cur.kwh) * 100)) : "—"}
              unit="%"
              meta="de la consommation du mois"
              loading={isPending}
            />
          </TopicHero>
          <p className="note energy-note">Corrigé de la météo : {METEO_HINT}.</p>
          {view === "overview" ? (
            <>

          <Surface className="energy-daily">
            <SurfaceHead
              title={
                <span className="energy-title">
                  Consommation journalière
                  <small>{split === "usage" ? "Chauffage et eau chaude, empilés" : "Heures creuses et heures pleines, empilées"}</small>
                </span>
              }
              aside={
                <button
                  type="button"
                  className="btn icon"
                  onClick={() => setAsTable((v) => !v)}
                  aria-label={asTable ? "Afficher le graphique" : "Afficher le tableau"}
                >
                  {asTable ? <IconChart /> : <IconTable />}
                </button>
              }
            />
            <div className="energy-toolbar">
              <Segmented label="Période" options={PERIODS} value={period} onChange={setPeriod} />
              <Segmented label="Ventilation" options={SPLITS} value={split} onChange={(v) => setSplit(v as Split)} />
            </div>
            {isPending ? (
              <div className="skeleton" style={{ height: 240 }} />
            ) : columns.length === 0 ? (
              <div className="chart-empty">Aucune consommation sur la période</div>
            ) : asTable ? (
              <div className="table-wrap" style={{ maxHeight: 340, overflowY: "auto" }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Jour</th>
                      {groups.map((g) => (
                        <th key={g.key} className="num">
                          {g.label} (kWh)
                        </th>
                      ))}
                      <th className="num">Total (kWh)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...columns].reverse().map((col) => (
                      <tr key={col.key}>
                        <td>{col.title}</td>
                        {col.segments.map((s) => (
                          <td key={s.key} className="num">
                            {formatNumber(s.value, null)}
                          </td>
                        ))}
                        <td className="num">{formatNumber(col.segments.reduce((a, s) => a + s.value, 0), null)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <ColumnChart columns={columns} unit="kWh" />
            )}
            <div className="ds-legend">
              {groups.map((g) => (
                <LegendItem key={g.key} color={g.color}>
                  {g.label}
                </LegendItem>
              ))}
            </div>
          </Surface>

          {isPending ? <div className="card skeleton" style={{ height: 200 }} /> : <MonthBars rows={monthRows} />}

          <p className="note">Atlantic fournit environ 32 jours glissants ; le dashboard les conserve au-delà.</p>
            </>
          ) : (
            <>
              <PowerCard />
              <div className="energy-period-note">
                <span className="muted">Période des heures creuses et pleines</span>
                <Segmented label="Période" options={PERIODS} value={period} onChange={setPeriod} />
              </div>
              <TariffSplitCard from={from} to={to} />
              <DjuScatter points={points} fit={fit} days={SCATTER_DAYS} />
            </>
          )}
        </div>
      )}
    </>
  );
}
