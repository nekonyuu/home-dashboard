import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { useAssignments, useEnergy, useEquipment, useLatest, usePlugEnergy, usePlugHours, usePrices } from "../api/hooks";
import type { EnergyDay, Equipment, PlugEnergyDay, Prices } from "../api/types";
import { type Column, ColumnChart } from "./ColumnChart";
import { DayPicker } from "./DayPicker";
import { IconArrowDown, IconArrowUp, IconChart, IconTable } from "./icons";
import { ErrorState, Segmented } from "./ui";
import { Figure, LegendItem, Surface, SurfaceHead, SplitBar, TopicHero } from "../ds";
import { dailyTotals } from "../lib/energy";
import {
  capitalize,
  formatDayRange,
  formatSignedPercent,
  periodBounds,
  previousPeriod,
  relativeChange,
  type Period,
} from "../lib/energyView";
import { formatDay, formatKwh, formatNumber } from "../lib/format";
import { indexLatest } from "../lib/latest";
import { ENERGY_CATEGORY, plugColor } from "../lib/palette";
import { plugName, plugRows, plugTotals } from "../lib/plugEnergy";
import { formatPower, plugReadings, plugsOf } from "../lib/plugs";
import { isoDay } from "../lib/range";
import { metricsOf } from "./home";

const DAY_MS = 86_400_000;
const PLUG_PERIODS: { id: Period; label: string }[] = [
  { id: "month", label: "Mois en cours" },
  { id: "31", label: "31 jours" },
];
/** Deux mois de relevés : le mois en cours et la même période du mois précédent. */
const FETCH_DAYS = 70;

interface PlugInfo {
  id: string;
  name: string;
  color: string;
  equipment: Equipment;
}

/** Prises, leurs jours d'énergie et les prix de l'utilisateur ; les prises sans aucun relevé sont écartées. */
function usePlugData(now: number) {
  const equipment = useEquipment();
  const assignments = useAssignments();
  const prices = usePrices();
  const energy = usePlugEnergy(isoDay(now - (FETCH_DAYS - 1) * DAY_MS), isoDay(now));
  const rows = useMemo(() => energy.data ?? [], [energy.data]);
  const plugs: PlugInfo[] = useMemo(
    () =>
      plugsOf(equipment.data)
        .filter((p) => rows.some((r) => r.plug_id === p.id))
        .map((p, rank) => ({ id: p.id, name: plugName(p, equipment.data, assignments.data), color: plugColor(rank), equipment: p })),
    [equipment.data, assignments.data, rows],
  );
  return {
    rows,
    plugs,
    prices: prices.data,
    pending: equipment.isPending || energy.isPending,
    error: equipment.error ?? energy.error,
    hasPlugs: plugsOf(equipment.data).length > 0,
  };
}

const euros = (v: number) => `${formatNumber(v, null)} €`;

function costMeta(cost: number | null, uncosted: number, prices: Prices | undefined) {
  if (cost === null) {
    return prices?.off_peak == null && prices?.peak == null ? (
      <Link to="/reglages">Renseigner le prix du kWh</Link>
    ) : (
      "coût non chiffrable"
    );
  }
  return (
    <>
      {euros(cost)} estimés
      {uncosted > 0.005 && ` · ${formatKwh(uncosted)} kWh non chiffrés`}
    </>
  );
}

function dayColumn(day: string, segments: { key: string; label: string; color: string; value: number }[]): Column {
  return { key: day, label: day.slice(8, 10) + "/" + day.slice(5, 7), title: formatDay(day), segments };
}

function DailyTable({ columns, unit, head = "Jour" }: { columns: Column[]; unit: string; head?: string }) {
  const heads = columns[0]?.segments ?? [];
  return (
    <div className="table-wrap" style={{ maxHeight: 340, overflowY: "auto" }}>
      <table className="table">
        <thead>
          <tr>
            <th>{head}</th>
            {heads.map((s) => (
              <th key={s.key} className="num">
                {s.label} ({unit})
              </th>
            ))}
            <th className="num">Total ({unit})</th>
          </tr>
        </thead>
        <tbody>
          {(head === "Jour" ? [...columns].reverse() : columns).map((col) => (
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
  );
}

function DailyChart({
  title,
  subtitle,
  columns,
  legend,
  loading,
  period,
  onPeriod,
}: {
  title: string;
  subtitle: string;
  columns: Column[];
  legend: { key: string; label: string; color: string }[];
  loading: boolean;
  period: Period;
  onPeriod: (p: Period) => void;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Surface className="energy-daily">
      <SurfaceHead
        title={
          <span className="energy-title">
            {title}
            <small>{subtitle}</small>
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
        <Segmented label="Période" options={PLUG_PERIODS} value={period} onChange={onPeriod} />
      </div>
      {loading ? (
        <div className="skeleton" style={{ height: 240 }} />
      ) : columns.length === 0 ? (
        <div className="chart-empty">Aucune consommation sur la période</div>
      ) : asTable ? (
        <DailyTable columns={columns} unit="kWh" />
      ) : (
        <ColumnChart columns={columns} unit="kWh" />
      )}
      <div className="ds-legend">
        {legend.map((g) => (
          <LegendItem key={g.key} color={g.color}>
            {g.label}
          </LegendItem>
        ))}
      </div>
    </Surface>
  );
}

/** Énergie heure par heure d'une journée, en Wh, un appareil par couleur. */
function HourlyCard({ plugs, today }: { plugs: PlugInfo[]; today: string }) {
  const [day, setDay] = useState(today);
  const [asTable, setAsTable] = useState(false);
  const { data, isPending, error } = usePlugHours(day);
  const columns: Column[] = Array.from({ length: 24 }, (_, h) => ({
    key: String(h),
    label: `${h} h`,
    title: `De ${h} h à ${h + 1} h`,
    segments: plugs.map((p) => ({
      key: p.id,
      label: p.name,
      color: p.color,
      value: (data?.find((d) => d.plug_id === p.id)?.hours_kwh[h] ?? 0) * 1000,
    })),
  }));
  const empty = columns.every((c) => c.segments.every((s) => s.value === 0));
  const unassigned = (data ?? []).reduce((a, d) => a + d.unassigned_kwh, 0);
  return (
    <Surface className="energy-daily">
      <SurfaceHead
        title={
          <span className="energy-title">
            Consommation par heure
            <small>Un appareil par couleur, empilés</small>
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
        <DayPicker day={day} onChange={setDay} />
      </div>
      {error ? (
        <ErrorState error={error} />
      ) : isPending ? (
        <div className="skeleton" style={{ height: 240 }} />
      ) : empty ? (
        <div className="chart-empty">{unassigned > 0 ? "Consommation impossible à placer dans les heures" : "Aucune consommation ce jour-là"}</div>
      ) : asTable ? (
        <DailyTable columns={columns} unit="Wh" head="Heure" />
      ) : (
        <ColumnChart columns={columns} unit="Wh" label="Consommation par heure" />
      )}
      <div className="ds-legend">
        {plugs.map((p) => (
          <LegendItem key={p.id} color={p.color}>
            {p.name}
          </LegendItem>
        ))}
      </div>
      {unassigned >= 0.001 && (
        <p className="note">
          {formatNumber(unassigned * 1000, "Wh")} non placés dans une heure (relevés trop espacés).
        </p>
      )}
    </Surface>
  );
}

function NoPlugs({ hasPlugs }: { hasPlugs: boolean }) {
  return (
    <div className="card empty-state">
      <strong>{hasPlugs ? "Aucune consommation de prise reçue pour le moment" : "Aucune prise connectée détectée"}</strong>
      <span>
        {hasPlugs
          ? "Les prises Meross publient leur énergie du jour : elle apparaîtra ici après quelques relevés."
          : "Renseignez MEROSS_EMAIL et MEROSS_PASSWORD dans le fichier .env, puis redémarrez le serveur."}{" "}
        <Link to="/reglages">Réglages</Link>
      </span>
    </div>
  );
}

/** Période d'après `lib/energyView` ; la comparaison au mois précédent n'est donnée que si chaque jour est connu. */
function previousComplete(rows: PlugEnergyDay[], from: string, to: string): boolean {
  const days = new Set(rows.filter((r) => r.day >= from && r.day <= to).map((r) => r.day));
  const count = Number(to.slice(8, 10)) - Number(from.slice(8, 10)) + 1;
  return days.size === count;
}

/** Énergie des prises : total, coût aux prix de l'utilisateur, détail par appareil. */
export function PlugsEnergy() {
  const now = useMemo(() => Math.floor(Date.now() / 60_000) * 60_000, []);
  const { rows, plugs, prices, pending, error, hasPlugs } = usePlugData(now);
  const latest = useLatest();
  const [period, setPeriod] = useState<Period>("month");
  const today = isoDay(now);
  const { from, to } = periodBounds(period, now);

  if (error) return <ErrorState error={error} />;
  if (!pending && plugs.length === 0) return <NoPlugs hasPlugs={hasPlugs} />;

  const index = indexLatest(latest.data);
  const inPeriod = plugRows(rows, from, to);
  const total = plugTotals(inPeriod, prices);
  const per = plugs.map((p) => ({ plug: p, totals: plugTotals(plugRows(rows, from, to, p.id), prices) }));
  const top = [...per].sort((a, b) => b.totals.kwh - a.totals.kwh)[0];

  const prev = period === "month" ? previousPeriod(from, to) : null;
  const prevRows = prev ? plugRows(rows, prev.from, prev.to) : [];
  const prevTotal = prev && previousComplete(rows, prev.from, prev.to) ? plugTotals(prevRows, prices) : null;
  const change = prevTotal && prevTotal.kwh > 0 ? relativeChange(total.kwh, prevTotal.kwh) : null;

  const days = [...new Set(inPeriod.map((r) => r.day))].sort();
  const columns = days.map((day) =>
    dayColumn(
      day,
      plugs.map((p) => ({
        key: p.id,
        label: p.name,
        color: p.color,
        value: plugRows(rows, day, day, p.id).reduce((a, r) => a + r.kwh, 0),
      })),
    ),
  );

  const month = period === "month" ? capitalize(new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" }).format(new Date(`${from}T12:00:00Z`))) : "31 derniers jours";
  const sentence =
    total.kwh > 0 && top
      ? `Vos appareils sur prise ont consommé ${formatKwh(total.kwh)} kWh, dont ${formatKwh(top.totals.kwh)} pour ${top.plug.name.toLowerCase()}.`
      : "Aucune consommation de prise sur la période.";

  return (
    <div className="stack">
      <TopicHero tone="energy" sentence={pending ? "Lecture des consommations…" : sentence}>
        <Figure
          label={period === "month" ? `${month} (1–${Number(today.slice(8, 10))})` : month}
          value={formatKwh(total.kwh)}
          unit="kWh"
          meta={costMeta(total.cost, total.uncostedKwh, prices)}
          loading={pending}
        />
        <Figure
          label={prev ? `Vs ${new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" }).format(new Date(`${prev.from}T12:00:00Z`))}, même période` : "Vs mois précédent"}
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
            prev && prevTotal
              ? `${formatKwh(prevTotal.kwh)} kWh ${formatDayRange(prev.from, prev.to)}`
              : period === "month"
                ? "mois précédent incomplet"
                : "choisir « Mois en cours »"
          }
          loading={pending}
        />
        <Figure
          label="Plus gros consommateur"
          value={top && top.totals.kwh > 0 ? top.plug.name : "—"}
          meta={top && top.totals.kwh > 0 ? `${formatKwh(top.totals.kwh)} kWh · ${Math.round((top.totals.kwh / total.kwh) * 100)} % des prises` : undefined}
          loading={pending}
        />
      </TopicHero>

      <HourlyCard plugs={plugs} today={today} />

      <DailyChart
        title="Consommation journalière des prises"
        subtitle="Un appareil par couleur, empilés"
        columns={columns}
        legend={plugs.map((p) => ({ key: p.id, label: p.name, color: p.color }))}
        loading={pending}
        period={period}
        onPeriod={setPeriod}
      />

      <Surface>
        <SurfaceHead title="Par appareil" />
        <ul className="plug-energy-list">
          {per.map(({ plug, totals }) => {
            const power = plugReadings(plug.equipment, (m) => metricsOf(index, plug.id)(m)).power;
            return (
              <li key={plug.id}>
                <span className="plug-energy-name">
                  <i style={{ background: `var(${plug.color})` }} aria-hidden />
                  {plug.name}
                </span>
                <span className="meta">{power === null ? "" : `${formatPower(power)} W en ce moment`}</span>
                <span className="plug-energy-values">
                  <strong>{formatKwh(totals.kwh)} kWh</strong>
                  <span className="meta">{totals.cost === null ? "—" : euros(totals.cost)}</span>
                </span>
              </li>
            );
          })}
        </ul>
        {total.uncostedKwh > 0.005 && total.cost !== null && (
          <p className="note">
            {formatKwh(total.uncostedKwh)} kWh n'ont pas pu être placés en heures creuses ou pleines (relevés trop espacés) :
            ils sont comptés dans l'énergie, pas dans le coût.
          </p>
        )}
      </Surface>
      <p className="note">
        Seule l'énergie des appareils branchés sur une prise est mesurée. Les prix viennent des <Link to="/reglages">Réglages</Link>.
      </p>
    </div>
  );
}

/** Pompe à chaleur et prises côte à côte, sur les mêmes jours (ceux publiés par Atlantic). */
export function AllEnergy() {
  const now = useMemo(() => Math.floor(Date.now() / 60_000) * 60_000, []);
  const { rows, plugs, prices, pending: plugPending, error: plugError, hasPlugs } = usePlugData(now);
  const atlantic = useEnergy(isoDay(now - 364 * DAY_MS), isoDay(now));
  const [period, setPeriod] = useState<Period>("month");
  const all: EnergyDay[] = useMemo(() => atlantic.data ?? [], [atlantic.data]);
  const totals = useMemo(() => dailyTotals(all), [all]);
  const pending = plugPending || atlantic.isPending;
  const error = plugError ?? atlantic.error;

  if (error) return <ErrorState error={error} />;
  if (!pending && totals.length === 0 && plugs.length === 0) return <NoPlugs hasPlugs={hasPlugs} />;

  // le dernier jour publié par Atlantic borne les deux sources : les prises, plus fraîches, ne gonflent pas le total
  const last = totals.length ? totals[totals.length - 1].day : isoDay(now);
  const lastMs = new Date(`${last}T12:00:00Z`).getTime();
  const { from, to } = period === "month" ? { from: `${last.slice(0, 7)}-01`, to: last } : { from: isoDay(lastMs - 30 * DAY_MS), to: last };

  const pac = totals.filter((t) => t.day >= from && t.day <= to);
  const heating = pac.reduce((a, t) => a + t.heating, 0);
  const dhw = pac.reduce((a, t) => a + t.dhw, 0);
  const pacKwh = heating + dhw;
  const pacCosts = pac.filter((t) => t.cost !== null);
  const pacCost = pacCosts.length ? pacCosts.reduce((a, t) => a + (t.cost as number), 0) : null;
  const plugsTotal = plugTotals(plugRows(rows, from, to), prices);
  const sum = pacKwh + plugsTotal.kwh;
  const pct = (v: number) => (sum > 0 ? Math.round((v / sum) * 100) : 0);
  const totalCost = pacCost !== null && plugsTotal.cost !== null ? pacCost + plugsTotal.cost : null;

  const dayList = [...new Set([...pac.map((t) => t.day), ...plugRows(rows, from, to).map((r) => r.day)])].sort();
  const columns = dayList.map((day) => {
    const t = pac.find((x) => x.day === day);
    return dayColumn(day, [
      { key: "c1", label: ENERGY_CATEGORY[1].label, color: ENERGY_CATEGORY[1].color, value: t?.heating ?? 0 },
      { key: "c2", label: ENERGY_CATEGORY[2].label, color: ENERGY_CATEGORY[2].color, value: t?.dhw ?? 0 },
      ...plugs.map((p) => ({ key: p.id, label: p.name, color: p.color, value: plugRows(rows, day, day, p.id).reduce((a, r) => a + r.kwh, 0) })),
    ]);
  });

  const parts = [
    { key: "c1", label: ENERGY_CATEGORY[1].label, color: ENERGY_CATEGORY[1].color, value: heating },
    { key: "c2", label: ENERGY_CATEGORY[2].label, color: ENERGY_CATEGORY[2].color, value: dhw },
    ...plugs.map((p) => ({ key: p.id, label: p.name, color: p.color, value: plugTotals(plugRows(rows, from, to, p.id), prices).kwh })),
  ].map((p) => ({ ...p, display: `${formatKwh(p.value)} kWh` }));

  const sentence =
    sum > 0
      ? `Sur ${formatDayRange(from, to)}, la pompe à chaleur représente ${pct(pacKwh)} % de ce que vous mesurez, les appareils sur prise ${pct(plugsTotal.kwh)} %.`
      : "Aucune consommation sur la période.";

  return (
    <div className="stack">
      <TopicHero tone="energy" sentence={pending ? "Lecture des consommations…" : sentence}>
        <Figure
          label="Total mesuré"
          value={formatKwh(sum)}
          unit="kWh"
          meta={
            totalCost !== null ? (
              `${euros(totalCost)} estimés · ${formatDayRange(from, to)}`
            ) : (
              <>
                {formatDayRange(from, to)}
                {pacCost !== null && plugsTotal.cost === null && <> · {costMeta(null, 0, prices)}</>}
              </>
            )
          }
          loading={pending}
        />
        <Figure
          label="Pompe à chaleur"
          value={formatKwh(pacKwh)}
          unit="kWh"
          meta={`${pct(pacKwh)} % · ${pacCost !== null ? `${euros(pacCost)} (Atlantic)` : "coût inconnu"}`}
          loading={pending}
        />
        <Figure
          label="Appareils sur prise"
          value={formatKwh(plugsTotal.kwh)}
          unit="kWh"
          meta={`${pct(plugsTotal.kwh)} % · ${plugsTotal.cost !== null ? euros(plugsTotal.cost) : "coût non chiffré"}`}
          loading={pending}
        />
      </TopicHero>

      <Surface>
        <SurfaceHead title="Répartition mesurée" />
        {pending ? <div className="skeleton" style={{ height: 48 }} /> : <SplitBar parts={parts} label="Répartition de l'énergie mesurée" />}
      </Surface>

      <DailyChart
        title="Consommation journalière, tout"
        subtitle="Pompe à chaleur et appareils sur prise, empilés"
        columns={columns}
        legend={parts.map((p) => ({ key: p.key, label: p.label, color: p.color }))}
        loading={pending}
        period={period}
        onPeriod={setPeriod}
      />
      <p className="note">
        Ce n'est pas la consommation totale de la maison : seuls la pompe à chaleur (Atlantic) et les appareils branchés sur une prise
        sont mesurés. Les jours s'arrêtent à la dernière publication d'Atlantic ; le coût des prises suit vos{" "}
        <Link to="/reglages">prix du kWh</Link>.
      </p>
    </div>
  );
}
