import type { ForecastRain } from "../api/types";
import { Status, Surface, SurfaceHead } from "../ds";
import { RAIN_LEVEL_LABEL, rainChart, rainHeadline } from "../lib/forecast";
import { formatAge, formatClock } from "../lib/format";
import { IconRain } from "./icons";

/** Pluie dans l'heure : barres par tranche (hauteur = intensité), tranche manquante hachurée, vue tableau. */
export function RainCard({ rain, now }: { rain: ForecastRain | null; now: number }) {
  if (rain === null) {
    return (
      <Surface className="wx-rain">
        <SurfaceHead icon={<IconRain size={18} style={{ color: "var(--series-1)" }} />} title="Pluie dans l'heure" aside={<Status tone="neutral">Indisponible</Status>} />
        <p className="meta wx-foot">Météo-France ne donne pas la pluie dans l'heure pour ce lieu, ou ne répond pas pour le moment.</p>
      </Surface>
    );
  }
  const head = rainHeadline(rain, now);
  const chart = rainChart(rain, now);
  const summary = `${head.sentence}. Intensité maximale : ${(RAIN_LEVEL_LABEL[rain.peak] ?? "").toLowerCase()}.`;
  return (
    <Surface className="wx-rain">
      <SurfaceHead
        icon={<IconRain size={18} style={{ color: "var(--series-1)" }} />}
        title="Pluie dans l'heure"
        aside={<Status tone={head.tone}>{head.label}</Status>}
      />
      <p className="wx-rain-sentence">{head.sentence}</p>
      {chart ? (
        <>
          <div className="wx-rain-chart" role="img" aria-label={summary}>
            {chart.bars.map((b) => (
              <div key={b.start} className="wx-rain-cell" style={{ left: `${b.left}%`, width: `${b.width}%` }}>
                <div className={`wx-rain-bar${b.height === 0 ? " dry" : ""}`} style={b.height ? { height: `${b.height}%` } : undefined} />
              </div>
            ))}
          </div>
          <div className="wx-rain-axis" aria-hidden>
            {chart.ticks.map((t) => (
              <span key={t.label} className={t.left === 0 ? "first" : t.left === 100 ? "last" : ""} style={{ left: `${t.left}%` }}>
                {t.label}
              </span>
            ))}
          </div>
          <details className="wx-rain-table">
            <summary>Vue tableau</summary>
            <table>
              <thead>
                <tr>
                  <th scope="col">De</th>
                  <th scope="col">À</th>
                  <th scope="col">Intensité</th>
                </tr>
              </thead>
              <tbody>
                {chart.bars.map((b) => (
                  <tr key={b.start}>
                    <td>{formatClock(b.start)}</td>
                    <td>{formatClock(b.end)}</td>
                    <td>{RAIN_LEVEL_LABEL[b.level] ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      ) : (
        <p className="meta wx-foot">Les tranches publiées sont toutes passées : en attente de la prochaine prévision.</p>
      )}
      <p className="meta wx-foot">Météo-France · prévision de {formatClock(rain.updated_at)} ({formatAge(Math.max(now - rain.updated_at, 0))})</p>
    </Surface>
  );
}
