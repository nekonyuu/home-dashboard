import type { ReactNode } from "react";

import type { Forecast, ForecastDay, ForecastRain, Sky } from "../api/types";
import { Status, Surface, SurfaceHead } from "../ds";
import {
  dayLabel,
  formatRainMm,
  RAIN_LEVEL_LABEL,
  rainChart,
  rainHeadline,
  skyText,
} from "../lib/forecast";
import { formatAge, formatClock, formatNumberOnly } from "../lib/format";
import { IconCloud, IconCloudSun, IconDrop, IconFog, IconRain, IconSnow, IconStorm, IconSun } from "./icons";

const SKY_ICON: Record<Sky, (p: { size?: number }) => ReactNode> = {
  clear: IconSun,
  partly: IconCloudSun,
  cloudy: IconCloud,
  rain: IconRain,
  storm: IconStorm,
  snow: IconSnow,
  fog: IconFog,
  unknown: IconCloud,
};

// Une couleur par type de temps, fixe (jamais selon le rang) ; le libellé du fournisseur accompagne toujours l'icône.
const SKY_COLOR: Record<Sky, string> = {
  clear: "var(--series-4)",
  partly: "var(--series-4)",
  cloudy: "var(--text-3)",
  rain: "var(--series-1)",
  storm: "var(--series-7)",
  snow: "var(--series-1)",
  fog: "var(--text-3)",
  unknown: "var(--text-3)",
};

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

function DayTile({ d, now }: { d: ForecastDay; now: number }) {
  const Icon = SKY_ICON[d.sky];
  const label = dayLabel(d.day, now);
  return (
    <li className="wx-day">
      <span className="wx-day-name">{label}</span>
      <span className="wx-day-sky" style={{ color: SKY_COLOR[d.sky] }}>
        <Icon size={30} />
      </span>
      <span className="wx-day-desc">{skyText(d)}</span>
      <span className="wx-day-temp">
        <strong>{d.t_max === null ? "—" : `${formatNumberOnly(d.t_max, "°C")}°`}</strong>
        <span className="wx-day-min">{d.t_min === null ? "min —" : `min ${formatNumberOnly(d.t_min, "°C")}°`}</span>
      </span>
      <span className="wx-day-rain">
        <IconDrop size={14} />
        {formatRainMm(d.rain_mm)}
      </span>
    </li>
  );
}

/** Les prochains jours (aujourd'hui compris) : temps, températures et cumul de pluie prévus. */
export function DaysCard({ forecast, now }: { forecast: Forecast; now: number }) {
  if (forecast.days.length === 0) {
    return (
      <Surface>
        <SurfaceHead icon={<IconCloudSun size={18} style={{ color: "var(--series-4)" }} />} title="Prochains jours" aside={<Status tone="neutral">Indisponible</Status>} />
        <p className="meta wx-foot">Les prévisions de Météo-France ne sont pas disponibles pour le moment.</p>
      </Surface>
    );
  }
  return (
    <Surface>
      <SurfaceHead
        icon={<IconCloudSun size={18} style={{ color: "var(--series-4)" }} />}
        title={`Les ${forecast.days.length} prochains jours`}
        aside={<span className="meta">Météo-France</span>}
      />
      <ul className="wx-days">
        {forecast.days.map((d) => (
          <DayTile key={d.day} d={d} now={now} />
        ))}
      </ul>
      {forecast.days_updated_at !== null && (
        <p className="meta wx-foot">Prévision de {formatClock(forecast.days_updated_at)} ({formatAge(Math.max(now - forecast.days_updated_at, 0))})</p>
      )}
    </Surface>
  );
}
