import { type CSSProperties, type ReactNode, useState } from "react";
import { Link } from "react-router-dom";

import type { Interval } from "./DayTimeline";
import { percentOf, spanPercent } from "./geometry";

export interface BarLane {
  key: string;
  label: string;
  /** Variable CSS de la série (`--series-1`…). */
  color: string;
  to?: string;
  bars: (Interval & { value: number })[];
  /** Périodes dont la valeur est inconnue : hachurées, jamais estimées. */
  unknown?: Interval[];
  /** Total de la ligne, sous son nom. */
  total: string;
}

export interface DayBarsProps {
  title: ReactNode;
  /** Total de la journée. */
  aside?: ReactNode;
  from: number;
  to: number;
  now: number;
  ticks: { at: number; label: string }[];
  offPeak?: Interval[];
  lanes: BarLane[];
  formatHour: (epoch: number) => string;
  formatValue: (v: number) => string;
  /** Remplace la frise : lecture en cours, aucune mesure. */
  empty?: ReactNode;
  footer?: ReactNode;
}

const pct = (n: number) => `${n.toFixed(3)}%`;

function Table({ p }: { p: DayBarsProps }) {
  const starts = [...new Set(p.lanes.flatMap((l) => l.bars.filter((b) => b.value > 0).map((b) => b.start)))].sort((a, b) => a - b);
  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            <th scope="col">Heure</th>
            {p.lanes.map((l) => (
              <th key={l.key} scope="col">
                {l.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {starts.map((t) => (
            <tr key={t}>
              <td>{p.formatHour(t)}</td>
              {p.lanes.map((l) => {
                const v = l.bars.find((b) => b.start === t)?.value ?? 0;
                const unknown = v === 0 && l.unknown?.some((u) => u.start < t + 3600 && u.end > t);
                return <td key={l.key}>{unknown ? "—" : p.formatValue(v)}</td>;
              })}
            </tr>
          ))}
          <tr>
            <th scope="row">Total</th>
            {p.lanes.map((l) => (
              <td key={l.key}>{l.total}</td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/**
 * Quantités d'une journée, sur le même axe que `DayTimeline` : une ligne par poste, une barre par heure. Chaque ligne a sa
 * propre échelle (un poste dominant écraserait les autres) : la frise dit quand, le total de la ligne dit combien.
 */
export function DayBars(p: DayBarsProps) {
  const [table, setTable] = useState(false);
  const pos = (t: number) => percentOf(t, p.from, p.to);
  const width = (i: Interval) => pct(spanPercent(i.start, i.end, p.from, p.to));
  const peak = (l: BarLane) => Math.max(...l.bars.map((b) => b.value), 1e-9);
  return (
    <section className="card ds-timeline">
      <div className="ds-head">
        <h2 className="ds-title display">{p.title}</h2>
        <div className="ds-legend">
          {p.lanes.length > 1 && !table && <span className="ds-legend-item">Hauteurs propres à chaque ligne</span>}
          {(p.offPeak?.length ?? 0) > 0 && (
            <span className="ds-legend-item">
              <span className="ds-swatch band" aria-hidden />
              Heures creuses
            </span>
          )}
          {p.lanes.some((l) => l.unknown?.length) && (
            <span className="ds-legend-item">
              <span className="ds-swatch gap" aria-hidden />
              Énergie non répartie
            </span>
          )}
          {p.lanes.length > 0 && (
            <div className="seg" role="group" aria-label="Affichage">
              <button type="button" aria-pressed={!table} onClick={() => setTable(false)}>
                Frise
              </button>
              <button type="button" aria-pressed={table} onClick={() => setTable(true)}>
                Tableau
              </button>
            </div>
          )}
        </div>
      </div>
      {p.aside}
      {p.lanes.length === 0 ? (
        p.empty
      ) : table ? (
        <Table p={p} />
      ) : (
        <div className="ds-tl-grid">
          <span aria-hidden />
          <div className="ds-ticks" aria-hidden>
            {p.ticks.map((t, i) => (
              <span key={t.at} style={{ left: pct(pos(t.at)) }} className={i === 0 ? "first" : i === p.ticks.length - 1 ? "last" : undefined}>
                {t.label}
              </span>
            ))}
          </div>
          {p.lanes.map((l) => (
            <LaneRow key={l.key} lane={l}>
              <div className="ds-lane" style={{ "--lane": `var(${l.color})` } as CSSProperties}>
                {(p.offPeak ?? []).map((b) => (
                  <span key={`hc${b.start}`} className="ds-lane-band" style={{ left: pct(pos(b.start)), width: width(b) }} />
                ))}
                {(l.unknown ?? []).map((u) => (
                  <span key={`u${u.start}`} className="ds-lane-gap" style={{ left: pct(pos(u.start)), width: width(u) }} />
                ))}
                {l.bars
                  .filter((b) => b.value > 0)
                  .map((b) => (
                    <span
                      key={b.start}
                      className="ds-bar"
                      title={`${p.formatHour(b.start)} : ${p.formatValue(b.value)}`}
                      style={{ left: pct(pos(b.start)), width: width(b), height: `max(2px, ${pct((b.value / peak(l)) * 88)})` }}
                    />
                  ))}
                <span className="ds-now" style={{ left: pct(pos(p.now)) }} />
              </div>
            </LaneRow>
          ))}
        </div>
      )}
      {p.footer}
    </section>
  );
}

function LaneRow({ lane, children }: { lane: BarLane; children: ReactNode }) {
  const label = (
    <>
      <span className="ds-swatch dot" style={{ background: `var(${lane.color})` }} aria-hidden />
      <span>
        {lane.label}
        <small>{lane.total}</small>
      </span>
    </>
  );
  return (
    <>
      {lane.to ? (
        <Link to={lane.to} className="ds-lane-label with-total">
          {label}
        </Link>
      ) : (
        <span className="ds-lane-label with-total">{label}</span>
      )}
      {children}
    </>
  );
}
