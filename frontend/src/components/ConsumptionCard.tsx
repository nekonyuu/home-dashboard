import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { useEnergy, useSeries } from "../api/hooks";
import { dailyTotals, degreeDays, formatMonth, heatingEfficiency, monthComparison } from "../lib/energy";
import { formatChange, formatDay, formatKwh, formatNumber } from "../lib/format";
import { ENERGY_CATEGORY } from "../lib/palette";
import { isoDay } from "../lib/range";
import { type Column, ColumnChart } from "./ColumnChart";
import { IconBolt, IconChart, IconTable } from "./icons";
import { Kpi } from "./ui";

const DAY_MS = 86_400_000;
const SHOWN_DAYS = 14;
const OUTDOOR = [{ equipment: "heat_pump", metric: "outdoor_temperature" }];

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });

/** « Hier (27/11) », « Aujourd'hui », sinon « jeu. 26/11 » : Atlantic publie avec retard. */
function dayLabel(day: string, now: number): string {
  if (day === isoDay(now - DAY_MS)) return `Hier (${day.slice(8, 10)}/${day.slice(5, 7)})`;
  if (day === isoDay(now)) return "Aujourd'hui";
  return capitalize(formatDay(day));
}

/** Consommation de la PAC sur l'accueil : dernier jour publié, mois en cours, tendance et 14 derniers jours. */
export function ConsumptionCard() {
  const [asTable, setAsTable] = useState(false);
  const now = Date.now();
  // ~2 mois : le mois en cours et le précédent, pour la comparaison
  const from = isoDay(now - 62 * DAY_MS);
  const to = isoDay(now);
  const energy = useEnergy(from, to);
  const end = Math.floor(now / 3_600_000) * 3600; // clé de cache stable à l'heure
  const range = { from: end - 62 * 86_400, to: end, bucket: "1d" as const };
  const outdoor = useSeries(OUTDOOR, range);

  const totals = useMemo(() => dailyTotals(energy.data ?? []), [energy.data]);
  const month = useMemo(() => monthComparison(totals), [totals]);
  const efficiency = useMemo(() => {
    if (!month || !outdoor.series[0]) return null;
    const dju = degreeDays(outdoor.series[0].points);
    const current = heatingEfficiency(totals, dju, month.current.from, month.current.to);
    const previous = month.previous ? heatingEfficiency(totals, dju, month.previous.from, month.previous.to) : null;
    return current ? { current, previous } : null;
  }, [totals, month, outdoor.series]);

  const last = totals.at(-1);
  const recent = totals.slice(-SHOWN_DAYS);
  const columns: Column[] = recent.map((t) => ({
    key: t.day,
    label: `${t.day.slice(8, 10)}/${t.day.slice(5, 7)}`,
    title: capitalize(formatDay(t.day)),
    segments: [
      { key: "heating", label: ENERGY_CATEGORY[1].label, color: ENERGY_CATEGORY[1].color, value: t.heating },
      { key: "dhw", label: ENERGY_CATEGORY[2].label, color: ENERGY_CATEGORY[2].color, value: t.dhw },
    ],
  }));

  return (
    <section className="card consumption">
      <div className="card-head">
        <div>
          <h2 className="card-title with-icon">
            <IconBolt size={17} />
            Consommation de la pompe à chaleur
          </h2>
          <p className="card-sub">Relevés publiés par Atlantic, avec un jour de décalage</p>
        </div>
        <div className="topbar-actions">
          {totals.length > 0 && (
            <button
              type="button"
              className="btn icon"
              onClick={() => setAsTable((v) => !v)}
              aria-label={asTable ? "Afficher le graphique" : "Afficher le tableau"}
              title={asTable ? "Afficher le graphique" : "Afficher le tableau"}
            >
              {asTable ? <IconChart /> : <IconTable />}
            </button>
          )}
          <Link to="/energie" className="card-link">
            Énergie →
          </Link>
        </div>
      </div>

      {energy.isPending ? (
        <div className="skeleton" style={{ height: 260 }} />
      ) : !last || !month ? (
        <div className="chart-empty" style={{ minHeight: 120 }}>
          <span>Aucune consommation reçue d'Atlantic pour l'instant.</span>
        </div>
      ) : (
        <>
          <div className="kpi-row">
            <Kpi
              inset
              label={dayLabel(last.day, now)}
              value={formatKwh(last.total)}
              unit="kWh"
              meta={[
                last.cost !== null ? euros.format(last.cost) : null,
                last.total > 0 ? `${Math.round((last.offPeak / last.total) * 100)} % en heures creuses` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
            <Kpi
              inset
              label={`${capitalize(formatMonth(month.current.from.slice(0, 7), true))} (1–${Number(month.current.to.slice(8, 10))})`}
              value={formatKwh(month.current.kwh)}
              unit="kWh"
              meta={month.current.cost !== null ? `${euros.format(month.current.cost)} estimés` : undefined}
            />
            <Kpi
              inset
              label={month.previous ? `Vs ${formatMonth(month.previous.from.slice(0, 7), true)}, même période` : "Vs mois précédent"}
              value={month.change === null ? "—" : formatChange(month.change)}
              meta={
                month.previous
                  ? `${formatKwh(month.previous.kwh)} kWh du 1er au ${Number(month.previous.to.slice(8, 10))}`
                  : "mois précédent incomplet"
              }
            />
            <Kpi
              inset
              label={
                <>
                  Corrigé de la météo <span className="badge">DJU</span>
                </>
              }
              value={efficiency ? formatNumber(efficiency.current.kwhPerDju, null) : "—"}
              unit="kWh/DJU"
              meta={
                efficiency?.previous
                  ? `${formatChange(efficiency.current.kwhPerDju / efficiency.previous.kwhPerDju - 1)} vs ${formatMonth(month.previous!.from.slice(0, 7), true)}`
                  : efficiency
                    ? "kWh de chauffage par degré-jour"
                    : "pas assez de froid ou de relevés"
              }
            />
          </div>

          {asTable ? (
            <div className="table-wrap" style={{ maxHeight: 280, overflowY: "auto" }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Jour</th>
                    <th className="num">Chauffage (kWh)</th>
                    <th className="num">Eau chaude (kWh)</th>
                    <th className="num">Total (kWh)</th>
                  </tr>
                </thead>
                <tbody>
                  {[...recent].reverse().map((t) => (
                    <tr key={t.day}>
                      <td>{capitalize(formatDay(t.day))}</td>
                      <td className="num">{formatKwh(t.heating)}</td>
                      <td className="num">{formatKwh(t.dhw)}</td>
                      <td className="num">{formatKwh(t.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <ColumnChart columns={columns} unit="kWh" height={200} />
          )}
          <div className="legend">
            {[ENERGY_CATEGORY[1], ENERGY_CATEGORY[2]].map((c) => (
              <span className="legend-key" key={c.label}>
                <i className="swatch-sq" style={{ background: `var(${c.color})` }} />
                {c.label}
              </span>
            ))}
            <span className="legend-note">kWh par jour · {recent.length} derniers jours publiés</span>
          </div>
        </>
      )}
    </section>
  );
}
