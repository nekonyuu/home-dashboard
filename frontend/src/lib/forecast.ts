import type { Forecast, ForecastDay, ForecastRain, Sky } from "../api/types";
import type { Tone } from "../ds";
import { formatClock, formatDuration } from "./format";

const TZ = "Europe/Paris";

export const RAIN_LEVEL_LABEL: Record<number, string> = {
  1: "Temps sec",
  2: "Pluie faible",
  3: "Pluie modérée",
  4: "Pluie forte",
};

/** Hauteur d'une barre selon l'intensité (en % de la hauteur du graphique) ; le temps sec n'a pas de barre. */
export const RAIN_LEVEL_HEIGHT: Record<number, number> = { 1: 0, 2: 34, 3: 67, 4: 100 };

/** Intensité de la tranche qui contient l'instant ``epoch`` ; ``null`` hors des tranches publiées. */
export function levelAt(rain: ForecastRain, epoch: number): number | null {
  const step = rain.steps.find((s) => s.start <= epoch && epoch < s.start + s.duration);
  return step ? step.level : null;
}

export interface RainHeadline {
  sentence: string;
  label: string;
  tone: Tone;
}

/** Phrase et statut de la carte « Pluie dans l'heure » à l'instant ``now`` (secondes epoch). */
export function rainHeadline(rain: ForecastRain, now: number): RainHeadline {
  if (rain.state === "dry") {
    return { sentence: `Pas de pluie prévue jusqu'à ${formatClock(rain.covered_until)}`, label: "Temps sec", tone: "good" };
  }
  if (rain.state === "coming" && rain.starts_at !== null) {
    const minutes = Math.max(1, Math.ceil((rain.starts_at - now) / 60));
    const level = RAIN_LEVEL_LABEL[levelAt(rain, rain.starts_at) ?? rain.peak] ?? "Pluie";
    return {
      sentence: `${level} dans ${formatDuration(minutes * 60)}, vers ${formatClock(rain.starts_at)}`,
      label: "Pluie à venir",
      tone: "info",
    };
  }
  const level = RAIN_LEVEL_LABEL[levelAt(rain, now) ?? rain.peak] ?? "Pluie";
  const until = rain.ends_at !== null ? `jusqu'à ${formatClock(rain.ends_at)}` : `au moins jusqu'à ${formatClock(rain.covered_until)}`;
  return { sentence: `${level} en ce moment, ${until}`, label: "Il pleut", tone: "info" };
}

export interface RainBar {
  left: number; // % de la largeur de la fenêtre
  width: number;
  height: number; // % de la hauteur, 0 = temps sec
  level: number;
  start: number;
  end: number;
}

export interface RainChart {
  bars: RainBar[];
  ticks: { left: number; label: string }[];
  from: number;
  to: number;
}

/**
 * Fenêtre de « maintenant » à la fin des tranches publiées. Les tranches ont leur vraie durée (5 puis 10 min) ; une
 * tranche manquante laisse un espace vide (affiché hachuré), jamais un « temps sec » deviné.
 */
export function rainChart(rain: ForecastRain, now: number): RainChart | null {
  const from = now;
  const to = rain.covered_until;
  if (to <= from) return null;
  const span = to - from;
  const bars: RainBar[] = [];
  for (const s of rain.steps) {
    const start = Math.max(s.start, from);
    const end = Math.min(s.start + s.duration, to);
    if (end <= start) continue;
    bars.push({
      left: ((start - from) / span) * 100,
      width: ((end - start) / span) * 100,
      height: RAIN_LEVEL_HEIGHT[s.level] ?? 0,
      level: s.level,
      start,
      end,
    });
  }
  const ticks = [
    { left: 0, label: "Maintenant" },
    ...(span >= 40 * 60 ? [{ left: ((30 * 60) / span) * 100, label: formatClock(from + 30 * 60) }] : []),
    { left: 100, label: formatClock(to) },
  ];
  return { bars, ticks, from, to };
}

export const parisDay = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const weekday = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric" });

/** « Aujourd'hui », « Demain », puis « mercredi 23 » ; ``day`` est un jour calendaire AAAA-MM-JJ. */
export function dayLabel(day: string, now: number): string {
  const today = parisDay.format(new Date(now * 1000));
  const tomorrow = parisDay.format(new Date((now + 86_400) * 1000));
  if (day === today) return "Aujourd'hui";
  if (day === tomorrow) return "Demain";
  return weekday.format(new Date(`${day}T12:00:00Z`));
}

export const SKY_LABEL: Record<Sky, string> = {
  clear: "Ciel dégagé",
  partly: "Éclaircies",
  cloudy: "Couvert",
  rain: "Pluie",
  storm: "Orages",
  snow: "Neige",
  fog: "Brouillard",
  unknown: "Temps inconnu",
};

/** Libellé du fournisseur s'il y en a un (« Averses faibles »), sinon celui du ciel reconnu. */
export const skyText = (d: ForecastDay): string => d.description ?? SKY_LABEL[d.sky];

const mmFmt = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });

export const formatRainMm = (mm: number | null): string => (mm === null ? "—" : `${mmFmt.format(mm)} mm`);

/** Au moins une donnée à montrer (sinon le fournisseur est muet ou ne couvre pas le lieu). */
export const hasForecastData = (f: Forecast | null | undefined): boolean => !!f && (f.rain !== null || f.days.length > 0);

/** Version courte pour une tuile (page Maison) : un mot ou un délai, puis le détail. */
export function rainTile(rain: ForecastRain, now: number): { value: string; meta: string; good: boolean } {
  if (rain.state === "dry") return { value: "Sec", meta: `jusqu'à ${formatClock(rain.covered_until)}`, good: true };
  if (rain.state === "coming" && rain.starts_at !== null) {
    const minutes = Math.max(1, Math.ceil((rain.starts_at - now) / 60));
    const level = (RAIN_LEVEL_LABEL[levelAt(rain, rain.starts_at) ?? rain.peak] ?? "Pluie").toLowerCase();
    return { value: formatDuration(minutes * 60), meta: `${level} vers ${formatClock(rain.starts_at)}`, good: false };
  }
  const until = rain.ends_at !== null ? `jusqu'à ${formatClock(rain.ends_at)}` : `au moins jusqu'à ${formatClock(rain.covered_until)}`;
  return { value: "En cours", meta: until, good: false };
}
