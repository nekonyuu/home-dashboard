import { type CSSProperties, type ReactNode, useState } from "react";
import { Link } from "react-router-dom";

import { percentOf, spanPercent } from "./geometry";
import { LegendItem } from "./primitives";

/** Intervalle en secondes epoch UTC. `planned` : estimation (fin prévue d'un cycle), dessinée en pointillé. */
export interface TimelineSegment {
  start: number;
  end: number;
  planned?: boolean;
}

export interface TimelineLane {
  key: string;
  label: string;
  /** Variable CSS de la série (`--series-1`…). */
  color: string;
  to?: string;
  segments: TimelineSegment[];
  /** Fond heures creuses sur cette ligne (usages électriques de la PAC). */
  offPeak?: boolean;
  /** Texte court posé à côté du dernier segment (« fin 19:25 »). */
  note?: string;
}

/** Courbe : suites de points [instant, valeur] ; chaque suite est continue, jamais reliée à la suivante. */
export interface TimelineLine {
  key: string;
  label: string;
  color: string;
  runs: [number, number][][];
  /** Valeur actuelle affichée dans la légende. */
  current?: string;
}

export interface Interval {
  start: number;
  end: number;
}

export interface DayTimelineProps {
  title: ReactNode;
  from: number;
  to: number;
  now: number;
  ticks: { at: number; label: string }[];
  lanes: TimelineLane[];
  offPeak?: Interval[];
  gaps?: Interval[];
  lines?: { label: string; unit: string; series: TimelineLine[] };
  formatTime: (epoch: number) => string;
  /** Version resserrée (tablette murale) : pas de bascule tableau, lignes plus fines. */
  compact?: boolean;
}

const pct = (n: number) => `${n.toFixed(3)}%`;

function Lane({ lane, p }: { lane: TimelineLane; p: DayTimelineProps }) {
  const pos = (t: number) => percentOf(t, p.from, p.to);
  const last = lane.segments.at(-1);
  // début de la dernière suite de segments contigus (réel puis prévu) : la note ne doit pas la chevaucher
  let runStart = last?.start ?? 0;
  for (const s of [...lane.segments].reverse()) if (s.end >= runStart - 60) runStart = Math.min(runStart, s.start);
  const noteLeft = last ? pos(last.end) : 0;
  const noteStyle: CSSProperties =
    noteLeft > 72 ? { right: pct(100 - pos(runStart) + 1), textAlign: "right" } : { left: pct(noteLeft + 1) };
  const style = { "--lane": `var(${lane.color})` } as CSSProperties;
  return (
    <div className="ds-lane" style={style}>
      {lane.offPeak &&
        (p.offPeak ?? []).map((b) => (
          <span key={`hc${b.start}`} className="ds-lane-band" style={{ left: pct(pos(b.start)), width: pct(spanPercent(b.start, b.end, p.from, p.to)) }} />
        ))}
      {(p.gaps ?? []).map((g) => (
        <span key={`g${g.start}`} className="ds-lane-gap" style={{ left: pct(pos(g.start)), width: pct(spanPercent(g.start, g.end, p.from, p.to)) }} />
      ))}
      {lane.segments
        .filter((s) => s.start < p.to && s.end > p.from && (!s.planned || s.end <= p.to))
        .map((s) => (
        <span
          key={`${s.start}-${s.planned ? "p" : "r"}`}
          className={`ds-seg${s.planned ? " planned" : ""}`}
          style={{ left: pct(pos(s.start)), width: `max(4px, ${pct(spanPercent(s.start, s.end, p.from, p.to))})` }}
        />
      ))}
      {lane.note && last && (
        <span className="ds-lane-note" style={noteStyle}>
          {lane.note}
        </span>
      )}
      <span className="ds-now" style={{ left: pct(pos(p.now)) }} />
    </div>
  );
}

function linePath(runs: [number, number][][], p: DayTimelineProps, y0: number, y1: number): string {
  const x = (t: number) => (percentOf(t, p.from, p.to) * 10).toFixed(1);
  const y = (v: number) => (90 - ((v - y0) / Math.max(y1 - y0, 1e-9)) * 80).toFixed(1);
  return runs
    .filter((r) => r.length > 0)
    .map((r) => r.map(([t, v], i) => `${i ? "L" : "M"}${x(t)},${y(v)}`).join("") + (r.length === 1 ? "h1" : ""))
    .join("");
}

function Lines({ p }: { p: DayTimelineProps }) {
  const lines = p.lines!;
  const values = lines.series.flatMap((s) => s.runs.flat().map(([, v]) => v));
  if (values.length === 0) return <div className="ds-lines empty">Pas encore de mesure aujourd'hui</div>;
  const lo = Math.floor(Math.min(...values));
  const hi = Math.ceil(Math.max(...values));
  const [y0, y1] = lo === hi ? [lo - 1, hi + 1] : [lo, hi];
  const pos = (t: number) => percentOf(t, p.from, p.to);
  return (
    <div className="ds-lines">
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden>
        <line x1="0" x2="1000" y1="10" y2="10" className="ds-grid" />
        <line x1="0" x2="1000" y1="90" y2="90" className="ds-grid" />
        {lines.series.map((s) => (
          <path key={s.key} d={linePath(s.runs, p, y0, y1)} style={{ stroke: `var(${s.color})` }} className="ds-line" />
        ))}
      </svg>
      {(p.gaps ?? []).map((g) => (
        <span key={`g${g.start}`} className="ds-lane-gap" style={{ left: pct(pos(g.start)), width: pct(spanPercent(g.start, g.end, p.from, p.to)) }} />
      ))}
      <span className="ds-now" style={{ left: pct(pos(p.now)) }} />
      <span className="ds-y top">{y1}</span>
      <span className="ds-y bottom">{y0}</span>
    </div>
  );
}

function Table({ p }: { p: DayTimelineProps }) {
  const rows = p.lanes.flatMap((l) =>
    l.segments.map((s) => ({ key: `${l.key}${s.start}${s.planned ? "p" : ""}`, lane: l.label, s })),
  );
  rows.sort((a, b) => a.s.start - b.s.start);
  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            <th scope="col">Activité</th>
            <th scope="col">Début</th>
            <th scope="col">Fin</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={3}>Aucune activité enregistrée aujourd'hui.</td>
            </tr>
          )}
          {rows.map((r) => (
            <tr key={r.key}>
              <td>{r.lane}</td>
              <td>{p.formatTime(r.s.start)}</td>
              <td>
                {r.s.planned ? `prévue vers ${p.formatTime(r.s.end)}` : r.s.end >= p.now - 60 ? "en cours" : p.formatTime(r.s.end)}
              </td>
            </tr>
          ))}
          {p.lines?.series.map((s) => (
            <tr key={s.key}>
              <td>{s.label}</td>
              <td colSpan={2}>{s.current ? `actuellement ${s.current}` : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Frise d'une journée : une ligne par activité (segments), heures creuses en fond, trous hachurés, repère
 * « maintenant », et une rangée de courbes d'une seule unité. Bascule vers une vue tableau.
 */
export function DayTimeline(p: DayTimelineProps) {
  const [table, setTable] = useState(false);
  const hasOffPeak = (p.offPeak?.length ?? 0) > 0 && p.lanes.some((l) => l.offPeak);
  return (
    <section className={`card ds-timeline${p.compact ? " compact" : ""}`}>
      <div className="ds-head">
        <h2 className="ds-title display">{p.title}</h2>
        <div className="ds-legend">
          {hasOffPeak && (
            <span className="ds-legend-item">
              <span className="ds-swatch band" aria-hidden />
              Heures creuses
            </span>
          )}
          {(p.gaps?.length ?? 0) > 0 && (
            <span className="ds-legend-item">
              <span className="ds-swatch gap" aria-hidden />
              Données manquantes
            </span>
          )}
          {!p.compact && (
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
      {table ? (
        <Table p={p} />
      ) : (
        <div className="ds-tl-grid">
          <span aria-hidden />
          <div className="ds-ticks" aria-hidden>
            {p.ticks.map((t, i) => (
              <span
                key={t.at}
                style={{ left: pct(percentOf(t.at, p.from, p.to)) }}
                className={i === 0 ? "first" : i === p.ticks.length - 1 ? "last" : undefined}
              >
                {t.label}
              </span>
            ))}
          </div>
          {p.lanes.map((l) => (
            <LaneRow key={l.key} lane={l} p={p} />
          ))}
          {p.lines && (
            <>
              <span className="ds-lane-label">
                {p.lines.label}
                <small>{p.lines.unit}</small>
              </span>
              <div>
                <Lines p={p} />
                <div className="ds-legend lines">
                  {p.lines.series.map((s) => (
                    <LegendItem key={s.key} color={s.color} shape="line">
                      {s.label}
                      {s.current && <b>{s.current}</b>}
                    </LegendItem>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function LaneRow({ lane, p }: { lane: TimelineLane; p: DayTimelineProps }) {
  const label = (
    <>
      <span className="ds-swatch dot" style={{ background: `var(${lane.color})` }} aria-hidden />
      {lane.label}
    </>
  );
  return (
    <>
      {lane.to ? (
        <Link to={lane.to} className="ds-lane-label">
          {label}
        </Link>
      ) : (
        <span className="ds-lane-label">{label}</span>
      )}
      <Lane lane={lane} p={p} />
    </>
  );
}
