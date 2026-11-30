import { useState } from "react";

import type { MonthBarRow } from "../lib/energyView";
import { capitalize } from "../lib/energyView";
import { formatMonth } from "../lib/energy";
import { formatNumber } from "../lib/format";
import { ENERGY_CATEGORY } from "../lib/palette";
import { IconChart, IconTable } from "./icons";
import { LegendItem } from "../ds";
import { Card } from "./ui";

const STATUS_LABEL = { complete: "", current: "en cours", incomplete: "incomplet" } as const;

/** Barres horizontales par mois, empilées chauffage / eau chaude ; un mois partiel est hachuré et nommé. */
export function MonthBars({ rows }: { rows: MonthBarRow[] }) {
  const [asTable, setAsTable] = useState(false);
  const max = Math.max(1, ...rows.map((r) => r.kwh));
  const heat = ENERGY_CATEGORY[1];
  const dhw = ENERGY_CATEGORY[2];
  const partial = rows.some((r) => r.status !== "complete");

  return (
    <Card
      title="Mois par mois"
      subtitle={`Total en kWh, ${rows.length} derniers mois`}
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
    >
      {asTable ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Mois</th>
                <th className="num">Chauffage (kWh)</th>
                <th className="num">Eau chaude (kWh)</th>
                <th className="num">Total (kWh)</th>
                <th className="num">Jours</th>
              </tr>
            </thead>
            <tbody>
              {[...rows].reverse().map((r) => (
                <tr key={r.month}>
                  <td>
                    {capitalize(formatMonth(r.month))}
                    {r.status !== "complete" && <span className="mb-flag"> ({STATUS_LABEL[r.status]})</span>}
                  </td>
                  <td className="num">{formatNumber(r.heating, null)}</td>
                  <td className="num">{formatNumber(r.dhw, null)}</td>
                  <td className="num">{formatNumber(r.kwh, null)}</td>
                  <td className="num">{r.days}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="mb-list">
          {rows.map((r) => {
            const part = r.status !== "complete" ? " partial" : "";
            return (
              <li
                key={r.month}
                className="mb-row"
                aria-label={`${capitalize(formatMonth(r.month))} : ${formatNumber(r.kwh, "kWh")}, dont ${formatNumber(r.heating, "kWh")} de chauffage et ${formatNumber(r.dhw, "kWh")} d'eau chaude${r.status !== "complete" ? `, ${STATUS_LABEL[r.status]} (${r.days} jours)` : ""}`}
              >
                <span className="mb-label">{capitalize(formatMonth(r.month, true))}</span>
                <span className="mb-track" aria-hidden>
                  <span className="mb-bar" style={{ width: `${(r.kwh / max) * 100}%` }}>
                    <span className={`mb-seg${part}`} style={{ flexGrow: r.heating, ["--c" as string]: `var(${heat.color})` }} />
                    <span className={`mb-seg${part}`} style={{ flexGrow: r.dhw, ["--c" as string]: `var(${dhw.color})` }} />
                  </span>
                </span>
                <span className="mb-value">
                  {formatNumber(r.kwh, null)} <small>kWh</small>
                  {r.status !== "complete" && <em className="mb-flag">{STATUS_LABEL[r.status]}</em>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <div className="ds-legend" style={{ marginTop: 12 }}>
        {[heat, dhw].map((c) => (
          <LegendItem key={c.label} color={c.color}>
            {c.label}
          </LegendItem>
        ))}
        {partial && (
          <span className="ds-legend-item">
            <span className="mb-legend-partial" aria-hidden />
            Mois partiel
          </span>
        )}
      </div>
    </Card>
  );
}
