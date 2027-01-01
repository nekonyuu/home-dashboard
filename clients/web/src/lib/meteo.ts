// Page Météo : quel lieu, quand la station de la maison vaut mesure, et ce qu'on affiche jour par jour. Calculs purs.
import type { Forecast, ForecastDay, ForecastHour } from "../api/types";
import { parisDay } from "./forecast";
import { STALE_AFTER, type ModuleReading } from "./weather";

export type PlaceChoice =
  | { kind: "here" }
  | { kind: "home" }
  | { kind: "town"; name: string; latitude: number; longitude: number };

export interface Coords {
  latitude: number;
  longitude: number;
}

export type Position = { state: "pending" } | { state: "ok"; coords: Coords } | { state: "failed"; reason: string };

export interface Target {
  /** Coordonnées à demander à l'API ; absentes = lieu de la maison. */
  coords?: Coords;
  /** On attend encore la position du téléphone. */
  waiting: boolean;
  /** La page montre la maison faute de position (refusée, indisponible). */
  fallback: string | null;
}

export function targetOf(choice: PlaceChoice, position: Position): Target {
  if (choice.kind === "home") return { waiting: false, fallback: null };
  if (choice.kind === "town") return { coords: { latitude: choice.latitude, longitude: choice.longitude }, waiting: false, fallback: null };
  if (position.state === "ok") return { coords: position.coords, waiting: false, fallback: null };
  if (position.state === "pending") return { waiting: true, fallback: null };
  return { waiting: false, fallback: position.reason };
}

/** Arrondi à ~1 km avant tout envoi : le serveur n'a pas besoin de mieux. */
export const roundCoords = (latitude: number, longitude: number): Coords => ({
  latitude: Math.round(latitude * 100) / 100,
  longitude: Math.round(longitude * 100) / 100,
});

/** La page parle-t-elle de la maison ? Une autre commune choisie à la main : jamais. */
export function isAtHome(choice: PlaceChoice, target: Target, forecast: Forecast | undefined): boolean {
  if (choice.kind === "town") return false;
  if (choice.kind === "home" || target.fallback !== null) return true;
  return !target.waiting && forecast?.at_home === true;
}

/** Première sonde extérieure qui a une température récente ; sinon rien (la prévision reprend la main). */
export function liveOutdoor(readings: ModuleReading[]): ModuleReading | null {
  return (
    readings.find((r) => r.outdoor && !r.offline && r.temperature !== null && r.age !== null && r.age <= STALE_AFTER) ?? null
  );
}

const hourFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", hourCycle: "h23" });

/** Heure de Paris (0 à 23) d'un instant. */
export const parisHour = (epoch: number): number => Number.parseInt(hourFmt.format(new Date(epoch * 1000)), 10);

export const dayOf = (epoch: number): string => parisDay.format(new Date(epoch * 1000));

const endOf = (h: ForecastHour) => h.at + h.span_hours * 3600;

export const hoursOfDay = (hours: ForecastHour[], day: string): ForecastHour[] => hours.filter((h) => dayOf(h.at) === day);

/** Colonnes de la bande horaire : une heure manquante entre deux pas donne une colonne « trou ». */
export function withGaps(hours: ForecastHour[]): (ForecastHour | null)[] {
  const out: (ForecastHour | null)[] = [];
  hours.forEach((h, i) => {
    if (i > 0 && h.at > endOf(hours[i - 1] as ForecastHour)) out.push(null);
    out.push(h);
  });
  return out;
}

export function isNightAt(epoch: number, day: ForecastDay | undefined): boolean {
  if (!day || day.sunrise === null || day.sunset === null) return false;
  return epoch + 1800 < day.sunrise || epoch + 1800 > day.sunset;
}

const wet = (h: ForecastHour) => (h.rain_mm ?? 0) >= 0.2;

/**
 * Conseil tiré des heures prévues : le premier épisode de pluie, ou l'absence de pluie. Nul sans heures, ou si une
 * heure n'a pas de cumul publié (on n'annonce pas « sec » sur un trou).
 */
export function rainAdvice(hours: ForecastHour[], now: number): string | null {
  if (hours.length === 0) return null;
  const first = hours.findIndex(wet);
  if (first < 0) return hours.some((h) => h.rain_mm === null) ? null : "Pas de pluie prévue.";
  let last = first;
  while (last + 1 < hours.length && wet(hours[last + 1] as ForecastHour) && (hours[last + 1] as ForecastHour).at === endOf(hours[last] as ForecastHour))
    last += 1;
  const start = (hours[first] as ForecastHour).at;
  const end = endOf(hours[last] as ForecastHour);
  const until = `${parisHour(end)} h`;
  if (start <= now) return `Pluie jusqu'à ${until} environ : prenez un parapluie.`;
  return `Pluie de ${parisHour(start)} h à ${until} : prenez un parapluie.`;
}

export interface Moment {
  label: string;
  hour: ForecastHour | null;
}

/** Nuit, matin, après-midi, soirée d'un jour : la prévision qui couvre 3 h, 9 h, 15 h et 21 h. */
export function momentsOf(hours: ForecastHour[], day: string): Moment[] {
  return (
    [
      ["Nuit", 3],
      ["Matin", 9],
      ["Après-midi", 15],
      ["Soirée", 21],
    ] as const
  ).map(([label, h]) => ({
    label,
    hour: hours.find((x) => dayOf(x.at) === day && parisHour(x.at) <= h && h < parisHour(x.at) + x.span_hours) ?? null,
  }));
}

const CARDINALS = ["nord", "nord-est", "est", "sud-est", "sud", "sud-ouest", "ouest", "nord-ouest"];

export const windFrom = (degrees: number | null): string => (degrees === null ? "direction variable" : (CARDINALS[Math.round(degrees / 45) % 8] as string));

export const uvLabel = (uv: number): string => (uv <= 2 ? "faible" : uv <= 5 ? "modéré" : uv <= 7 ? "fort" : "très fort");

/** Bornes communes des barres min–max de la semaine. */
export function weekScale(days: ForecastDay[]): { lo: number; hi: number } | null {
  const values = days.flatMap((d) => [d.t_min, d.t_max]).filter((v): v is number => v !== null);
  if (values.length === 0) return null;
  const lo = Math.min(...values);
  return { lo, hi: Math.max(Math.max(...values), lo + 1) };
}
