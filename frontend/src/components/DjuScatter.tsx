import { useLayoutEffect, useMemo, useRef, useState } from "react";

import { formatDay, formatNumber } from "../lib/format";
import { type LinearFit, type ScatterPoint } from "../lib/energyView";
import { ENERGY_CATEGORY } from "../lib/palette";
import { IconChart, IconTable } from "./icons";
import { Card } from "./ui";

const PAD = { top: 24, right: 14, bottom: 40, left: 48 };
const HEIGHT = 300;

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v)!;
}

/** Nuage de points : un jour = un point (DJU en abscisse, kWh de chauffage en ordonnée). */
export function DjuScatter({ points, fit, days }: { points: ScatterPoint[]; fit: LinearFit | null; days: number }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [asTable, setAsTable] = useState(false);
  const [hover, setHover] = useState<ScatterPoint | null>(null);
  const color = `var(${ENERGY_CATEGORY[1].color})`;

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [asTable, points.length]);

  const xMax = niceMax(Math.max(0, ...points.map((p) => p.dju)));
  const yMax = niceMax(Math.max(0, ...points.map((p) => p.kwh)));
  const plotW = Math.max(width - PAD.left - PAD.right, 10);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const x = (v: number) => PAD.left + (v / xMax) * plotW;
  const y = (v: number) => PAD.top + plotH - (v / yMax) * plotH;
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const sorted = useMemo(() => [...points].sort((a, b) => b.day.localeCompare(a.day)), [points]);
  const hasRecent = points.some((p) => p.recent);

  // la droite n'est tracée que sur l'étendue réelle des DJU observés, bornée au cadre
  let line: { x1: number; y1: number; x2: number; y2: number } | null = null;
  if (fit && points.length) {
    const lo = Math.min(...points.map((p) => p.dju));
    const hi = Math.max(...points.map((p) => p.dju));
    const clamp = (v: number) => Math.min(yMax, Math.max(0, v));
    line = { x1: x(lo), y1: y(clamp(fit.intercept + fit.slope * lo)), x2: x(hi), y2: y(clamp(fit.intercept + fit.slope * hi)) };
  }

  const subtitle = fit
    ? `Un point par jour : plus il fait froid, plus la PAC consomme ; la pente donne l'efficacité (environ ${formatNumber(fit.slope, null)} kWh par DJU).`
    : "Un point par jour : plus il fait froid, plus la PAC consomme ; la pente donne l'efficacité.";

  return (
    <Card
      title="Consommation et météo"
      subtitle={subtitle}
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
      {points.length === 0 ? (
        <div className="chart-empty">Pas assez de jours avec consommation et températures</div>
      ) : asTable ? (
        <div className="table-wrap" style={{ maxHeight: 340, overflowY: "auto" }}>
          <table className="table">
            <thead>
              <tr>
                <th>Jour</th>
                <th className="num">DJU (°C·j)</th>
                <th className="num">Chauffage (kWh)</th>
                <th className="num">kWh/DJU</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((p) => (
                <tr key={p.day}>
                  <td>{formatDay(p.day)}</td>
                  <td className="num">{formatNumber(p.dju, null)}</td>
                  <td className="num">{formatNumber(p.kwh, null)}</td>
                  <td className="num">{p.dju >= 1 ? formatNumber(p.kwh / p.dju, null) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={wrap} className="chart-box">
          <svg
            className="columns"
            width={width}
            height={HEIGHT}
            role="img"
            aria-label={`Chauffage en kWh selon les degrés-jours, ${points.length} jours sur ${days}`}
          >
            {ticks.map((f) => (
              <g key={f}>
                <line className="grid-line" x1={PAD.left} x2={width - PAD.right} y1={y(f * yMax)} y2={y(f * yMax)} />
                <text x={PAD.left - 8} y={y(f * yMax) + 4} textAnchor="end">
                  {formatNumber(f * yMax, null)}
                </text>
                <text x={x(f * xMax)} y={HEIGHT - PAD.bottom + 16} textAnchor="middle">
                  {formatNumber(f * xMax, null)}
                </text>
              </g>
            ))}
            <text x={PAD.left - 8} y={10} textAnchor="end" style={{ fontSize: 11 }}>
              kWh
            </text>
            <text x={PAD.left + plotW / 2} y={HEIGHT - 6} textAnchor="middle" style={{ fontSize: 11 }}>
              Degrés-jours de chauffage (DJU, °C·j)
            </text>
            {line && (
              <line {...line} stroke="var(--text-3)" strokeWidth={1.5} strokeDasharray="5 4" pointerEvents="none" />
            )}
            {[...points].sort((a, b) => Number(a.recent) - Number(b.recent)).map((p) => (
              <circle
                key={p.day}
                cx={x(p.dju)}
                cy={y(p.kwh)}
                r={p.recent ? 6 : 4}
                fill={color}
                fillOpacity={p.recent ? 1 : 0.7}
                stroke={p.recent ? "var(--text)" : "var(--surface)"}
                strokeWidth={p.recent ? 2 : 1}
                tabIndex={0}
                onMouseEnter={() => setHover(p)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(p)}
                onBlur={() => setHover(null)}
              >
                <title>{`${formatDay(p.day)} : ${formatNumber(p.dju, null)} DJU, ${formatNumber(p.kwh, "kWh")}`}</title>
              </circle>
            ))}
          </svg>
          {hover && (
            <div
              className="tooltip"
              style={{
                left: x(hover.dju),
                top: y(hover.kwh),
                transform: x(hover.dju) > width * 0.6 ? "translate(calc(-100% - 12px), -50%)" : "translate(12px, -50%)",
              }}
            >
              <div className="tooltip-time">{formatDay(hover.day)}</div>
              <div className="tooltip-row">
                <span>Degrés-jours</span>
                <b>{formatNumber(hover.dju, null)}</b>
              </div>
              <div className="tooltip-row">
                <span>Chauffage</span>
                <b>{formatNumber(hover.kwh, "kWh")}</b>
              </div>
            </div>
          )}
        </div>
      )}
      <div className="legend" style={{ marginTop: 12 }}>
        <span className="legend-key">
          <i className="swatch-dot" style={{ background: color }} />
          Un jour
        </span>
        {hasRecent && (
          <span className="legend-key">
            <i className="swatch-dot big" style={{ background: color }} />7 derniers jours
          </span>
        )}
        {fit && !asTable && (
          <span className="legend-key">
            <i className="swatch-dash" />
            Tendance (moindres carrés)
          </span>
        )}
      </div>
    </Card>
  );
}
