import { useState } from "react";

import { useCycles } from "../api/hooks";
import { cycleDayLabel, durationShare, totalEnergyKwh } from "../lib/cycles";
import { formatClock } from "../lib/format";
import { formatDuration } from "../lib/format";
import { IconClock } from "./icons";
import { Card, ErrorState, Segmented } from "./ui";

const PERIODS = [
  { id: "7", label: "7 jours" },
  { id: "30", label: "30 jours" },
  { id: "365", label: "1 an" },
];
const DAY = 86_400;

const kwhFormat = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const kwh1 = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const degrees = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: 1 });
const celsius = (v: number | null) => (v === null ? "—" : degrees.format(v));

/** Dernières chauffes du ballon : bascule de la vanne 3 voies vers « eau chaude » (dérivées côté serveur). */
export function CyclesCard() {
  const [period, setPeriod] = useState("7");
  const days = Number(period);
  const now = Date.now();
  const to = Math.floor(now / 60_000) * 60;
  const { data, isPending, error } = useCycles(to - days * DAY, to);
  const cycles = data ?? [];
  const energy = totalEnergyKwh(cycles);
  const summary = cycles.length
    ? `${cycles.length} chauffe${cycles.length > 1 ? "s" : ""}${energy === null ? "" : ` · ${kwh1.format(energy)} kWh`} sur la période`
    : undefined;

  return (
    <Card
      title="Dernières chauffes"
      subtitle={summary}
      aside={<Segmented label="Période des chauffes" options={PERIODS} value={period} onChange={setPeriod} />}
    >
      {error ? (
        <ErrorState error={error} />
      ) : isPending ? (
        <div className="skeleton" style={{ height: 120 }} />
      ) : cycles.length === 0 ? (
        <div className="empty-state">
          <IconClock size={28} />
          <strong style={{ color: "var(--text-2)" }}>Aucune chauffe sur la période</strong>
          <span>Une chauffe commence quand la vanne bascule vers l'eau chaude et finit quand elle revient au chauffage.</span>
        </div>
      ) : (
        <>
          <div className="table-wrap" style={{ maxHeight: 360, overflowY: "auto" }}>
            <table className="table cycles-table">
              <thead>
                <tr>
                  <th>Jour</th>
                  <th>Début</th>
                  <th>Durée</th>
                  <th className="num">Température</th>
                  <th className="num">Énergie</th>
                </tr>
              </thead>
              <tbody>
                {[...cycles].reverse().map((c) => {
                  const seconds = c.ongoing ? Math.max(0, now / 1000 - c.start) : c.duration_seconds;
                  return (
                    <tr key={c.start}>
                      <td>{cycleDayLabel(c.start, now)}</td>
                      <td>{formatClock(c.start)}</td>
                      <td>
                        <span className="dur">
                          <span className="dur-track" aria-hidden>
                            <span className="dur-fill" style={{ width: `${durationShare(seconds) * 100}%` }} />
                          </span>
                          <span className="dur-text">{c.ongoing ? "en cours" : formatDuration(seconds ?? 0)}</span>
                        </span>
                      </td>
                      <td className="num">
                        {celsius(c.start_temperature)} → {c.ongoing ? "…" : celsius(c.end_temperature)} °C
                      </td>
                      <td className="num">
                        {c.ongoing ? (
                          "…"
                        ) : c.energy_wh === null ? (
                          <span className="unmeasured">non mesurée</span>
                        ) : (
                          `${kwhFormat.format(c.energy_wh / 1000)} kWh`
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="note">« Non mesurée » : un trou de collecte recouvre la chauffe, l'énergie n'est pas estimée.</p>
        </>
      )}
    </Card>
  );
}
