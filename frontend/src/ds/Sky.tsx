// Météo : bandeau du ciel, bande heure par heure et ligne min–max d'un jour. Les icônes sont fournies par l'appelant.
import { type ReactNode, useState } from "react";

/** Bandeau sombre (ambiance de la scène « maison ») : contexte, grande température, lignes d'explication. */
export function SkyHero({
  kicker,
  value,
  icon,
  source,
  details,
  sentence,
  loading,
}: {
  kicker: ReactNode;
  value: ReactNode;
  icon?: ReactNode;
  /** D'où vient le grand chiffre (mesure de la station ou prévision). */
  source?: ReactNode;
  details?: ReactNode;
  sentence?: ReactNode;
  loading?: boolean;
}) {
  return (
    <section className="ds-sky" aria-busy={loading || undefined}>
      <p className="ds-sky-muted">{kicker}</p>
      <div className="ds-sky-top">
        <span className="ds-sky-value">{loading ? "…" : value}</span>
        {icon && <span className="ds-sky-icon">{icon}</span>}
      </div>
      {source && <p className="ds-sky-muted">{source}</p>}
      {details && <p className="ds-sky-muted">{details}</p>}
      {sentence && <p className="ds-sky-sentence">{sentence}</p>}
    </section>
  );
}

export interface HourColumn {
  key: string;
  label: string;
  icon: ReactNode;
  sky: string;
  temperature: number;
  rain: number | null;
  night?: boolean;
}

const COL = 54;
const CURVE_H = 74;
const rainFmt = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const tempFmt = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });

/**
 * Heure par heure : température (courbe) et pluie (barres) en deux graphiques partageant l'axe des heures, qui
 * défilent ensemble. `null` = heure manquante (colonne hachurée, courbe coupée). Vue tableau.
 */
export function HourStrip({ title, columns }: { title: string; columns: (HourColumn | null)[] }) {
  const [table, setTable] = useState(false);
  const present = columns.filter((c): c is HourColumn => c !== null);
  const lo = Math.min(...present.map((c) => c.temperature));
  const hi = Math.max(...present.map((c) => c.temperature));
  const y = (t: number) => 64 - ((t - lo) / (hi - lo || 1)) * 34;
  const top = Math.max(1, ...present.map((c) => c.rain ?? 0));
  const runs: string[][] = [[]];
  columns.forEach((c, i) => {
    if (c === null) runs.push([]);
    else runs[runs.length - 1]?.push(`${i * COL + COL / 2},${y(c.temperature)}`);
  });
  const dry = present.every((c) => c.rain === 0);
  return (
    <section className="card ds-hours">
      <div className="ds-hours-head">
        <h2 className="ds-title">{title}</h2>
        {present.length > 0 && (
          <button type="button" className="btn" onClick={() => setTable((v) => !v)}>
            {table ? "Voir le graphique" : "Vue tableau"}
          </button>
        )}
      </div>
      {present.length === 0 ? (
        <p className="meta ds-hours-empty">Pas de prévision heure par heure pour le moment.</p>
      ) : table ? (
        <div className="ds-hours-table">
          <table>
            <thead>
              <tr>
                <th scope="col">Heure</th>
                <th scope="col">Temps</th>
                <th scope="col">Température</th>
                <th scope="col">Pluie</th>
              </tr>
            </thead>
            <tbody>
              {present.map((c) => (
                <tr key={c.key}>
                  <td>{c.label}</td>
                  <td>{c.sky}</td>
                  <td>{tempFmt.format(c.temperature)}°</td>
                  <td>{c.rain === null ? "—" : `${rainFmt.format(c.rain)} mm`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="ds-hours-scroll" tabIndex={0} role="group" aria-label={`${title}, défilement horizontal`}>
          <div style={{ width: columns.length * COL }}>
            <div className="ds-hours-row">
              {columns.map((c, i) =>
                c === null ? (
                  <div key={`gap-${i}`} className="ds-hour gap" title="Heures manquantes" />
                ) : (
                  <div key={c.key} className={`ds-hour${c.night ? " night" : ""}`}>
                    <span>{c.label}</span>
                    <span title={c.sky}>{c.icon}</span>
                  </div>
                ),
              )}
            </div>
            <svg width={columns.length * COL} height={CURVE_H} role="img" aria-label="Température heure par heure, en degrés">
              {runs.map((r) => r.length > 1 && <polyline key={r[0]} className="ds-hours-curve" points={r.join(" ")} />)}
              {columns.map(
                (c, i) =>
                  c !== null && (
                    <g key={c.key}>
                      <circle className="ds-hours-dot" cx={i * COL + COL / 2} cy={y(c.temperature)} r="3.5" />
                      <text className="ds-hours-temp" x={i * COL + COL / 2} y={y(c.temperature) - 9}>
                        {tempFmt.format(c.temperature)}°
                      </text>
                    </g>
                  ),
              )}
            </svg>
            <p className="ds-hours-unit">Pluie (mm){dry ? " · aucune prévue" : ""}</p>
            <div className="ds-hours-row rain">
              {columns.map((c, i) => (
                <div key={c?.key ?? `gap-${i}`} className={`ds-hour-rain${c === null ? " gap" : ""}`}>
                  {c !== null && c.rain !== null && c.rain > 0 && (
                    <>
                      <span>{rainFmt.format(c.rain)}</span>
                      <i style={{ height: Math.max(3, (c.rain / top) * 30) }} />
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

/** Un jour de la semaine : minimum et maximum placés sur une échelle commune ; se déplie pour le détail. */
export function RangeRow({
  name,
  meta,
  icon,
  min,
  max,
  scale,
  children,
}: {
  name: string;
  meta: string;
  icon: ReactNode;
  min: number | null;
  max: number | null;
  scale: { lo: number; hi: number } | null;
  children: ReactNode;
}) {
  const pct = (v: number) => (scale ? ((v - scale.lo) / (scale.hi - scale.lo)) * 100 : 0);
  return (
    <details className="ds-range">
      <summary>
        <span className="ds-range-name">
          {name}
          <span>{meta}</span>
        </span>
        {icon}
        <span className="ds-range-min">{min === null ? "—" : `${tempFmt.format(min)}°`}</span>
        <span className="ds-range-track" aria-hidden>
          {min !== null && max !== null && <i style={{ left: `${pct(min)}%`, width: `${pct(max) - pct(min)}%` }} />}
        </span>
        <span className="ds-range-max">{max === null ? "—" : `${tempFmt.format(max)}°`}</span>
      </summary>
      <div className="ds-range-detail">{children}</div>
    </details>
  );
}
