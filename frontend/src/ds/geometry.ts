// Calculs purs des composants du design system (testés sans DOM).

export const clamp01 = (x: number): number => Math.min(Math.max(x, 0), 1);

/** Position (0 à 100 %) d'un instant sur un axe [from, to]. */
export function percentOf(t: number, from: number, to: number): number {
  return to > from ? clamp01((t - from) / (to - from)) * 100 : 0;
}

/** Largeur (0 à 100 %) d'un intervalle tronqué à l'axe [from, to]. */
export function spanPercent(start: number, end: number, from: number, to: number): number {
  return Math.max(percentOf(end, from, to) - percentOf(start, from, to), 0);
}

/** Cadran de 270° (ouverture en bas) : angle de départ 135°, sens horaire, en degrés SVG. */
export const GAUGE_START = 135;
export const GAUGE_SWEEP = 270;

export interface GaugeGeometry {
  /** Part de l'arc remplie (0 à 1). */
  fill: number;
  /** Extrémités du repère de consigne, ou null. */
  tick: { x1: number; y1: number; x2: number; y2: number } | null;
}

/** Remplissage et repère de consigne d'un cadran de rayon `r` centré en (c, c). */
export function gaugeGeometry(
  value: number | null,
  min: number,
  max: number,
  setpoint: number | null,
  c = 100,
  r = 80,
): GaugeGeometry {
  const ratio = (v: number) => clamp01((v - min) / Math.max(max - min, 1e-9));
  const fill = value === null ? 0 : ratio(value);
  if (setpoint === null) return { fill, tick: null };
  const a = ((GAUGE_START + GAUGE_SWEEP * ratio(setpoint)) * Math.PI) / 180;
  const inner = r - 10;
  const outer = r + 12;
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    fill,
    tick: {
      x1: round(c + inner * Math.cos(a)),
      y1: round(c + inner * Math.sin(a)),
      x2: round(c + outer * Math.cos(a)),
      y2: round(c + outer * Math.sin(a)),
    },
  };
}

// Lever et coucher du soleil moyens à Paris (heure locale, en heures décimales), par mois.
const SUN: [number, number][] = [
  [8.7, 17.2],
  [8.1, 18.0],
  [7.2, 18.8],
  [7.1, 20.6],
  [6.3, 21.3],
  [5.9, 21.9],
  [6.2, 21.9],
  [6.8, 21.2],
  [7.5, 20.1],
  [8.3, 19.0],
  [8.1, 17.2],
  [8.6, 16.9],
];

const parisParts = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Paris",
  month: "numeric",
  hour: "numeric",
  minute: "numeric",
  hourCycle: "h23",
});

/** Heure de Paris décimale et mois (1 à 12) d'un instant. */
export function parisClock(date: Date): { month: number; hours: number } {
  const p = Object.fromEntries(parisParts.formatToParts(date).map((x) => [x.type, Number(x.value)]));
  return { month: p.month, hours: p.hour + p.minute / 60 };
}

/** Nuit à Paris (approximation mensuelle, suffisante pour l'ambiance de la scène). */
export function isNight(date: Date): boolean {
  const { month, hours } = parisClock(date);
  const [rise, set] = SUN[month - 1];
  return hours < rise || hours >= set;
}

/** « Bonjour » de 5 h à 18 h, « Bonsoir » ensuite. */
export function greeting(date: Date): string {
  const { hours } = parisClock(date);
  return hours >= 5 && hours < 18 ? "Bonjour" : "Bonsoir";
}
