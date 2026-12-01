import type { Equipment, Latest } from "../api/types";
import { formatNumberOnly } from "./format";

/** Station météo (Netatmo) : modules intérieurs (base comprise) et extérieurs, détectés automatiquement. */
export const WEATHER_KINDS = ["weather_indoor", "weather_outdoor"];

export const isWeatherKind = (kind: string): boolean => WEATHER_KINDS.includes(kind);

export const isOutdoorKind = (kind: string): boolean => kind === "weather_outdoor";

/**
 * Modules de la station dans l'ordre où ils ont été découverts : une sonde ajoutée plus tard passe après les autres,
 * donc ne change ni le rang ni la couleur des existantes (`id` ne départage que les modules vus en même temps).
 */
export function weatherModules(equipment: Equipment[] | undefined): Equipment[] {
  return (equipment ?? [])
    .filter((e) => isWeatherKind(e.kind))
    .sort((a, b) => (a.first_seen ?? Infinity) - (b.first_seen ?? Infinity) || a.id.localeCompare(b.id));
}

/** Intérieur d'abord, extérieur ensuite, chacun dans l'ordre de découverte. */
export function splitModules(modules: Equipment[]): { indoor: Equipment[]; outdoor: Equipment[] } {
  return { indoor: modules.filter((m) => !isOutdoorKind(m.kind)), outdoor: modules.filter((m) => isOutdoorKind(m.kind)) };
}

// Une couleur par module (« la couleur suit l'entité, jamais son rang dans un filtre ») : le rang de découverte est stable.
const MODULE_COLORS = ["--series-3", "--series-1", "--series-4", "--series-7", "--series-5", "--series-2", "--series-6"];

export function moduleColors(modules: Equipment[]): Map<string, string> {
  return new Map(modules.map((m, i) => [m.id, MODULE_COLORS[i % MODULE_COLORS.length]]));
}

/** Au-delà, une mesure n'est plus « d'à l'instant » (la station publie toutes les ~10 min). */
export const STALE_AFTER = 45 * 60;

export type AirLevel = "good" | "fair" | "poor";

export const AIR_LABEL: Record<AirLevel, string> = { good: "Air sain", fair: "À aérer", poor: "Air confiné" };
export const AIR_TONE = { good: "good", fair: "warning", poor: "critical" } as const;

/** Qualité de l'air d'après le CO₂ (ppm) : sain jusqu'à 800, à aérer jusqu'à 1 500, confiné au-delà. */
export function airLevel(co2: number | null): AirLevel | null {
  if (co2 === null) return null;
  if (co2 <= 800) return "good";
  return co2 <= 1500 ? "fair" : "poor";
}

const ORDER: AirLevel[] = ["good", "fair", "poor"];

export function worstAir(levels: (AirLevel | null)[]): AirLevel | null {
  const known = levels.filter((l): l is AirLevel => l !== null);
  return known.length ? known.reduce((a, b) => (ORDER.indexOf(b) > ORDER.indexOf(a) ? b : a)) : null;
}

export type HumidityLevel = "dry" | "ok" | "humid";

/** Confort hygrométrique d'une pièce : entre 40 et 60 %. */
export function humidityLevel(humidity: number | null): HumidityLevel | null {
  if (humidity === null) return null;
  return humidity < 40 ? "dry" : humidity > 60 ? "humid" : "ok";
}

export const HUMIDITY_LABEL: Record<HumidityLevel, string> = { dry: "Air sec", ok: "Confortable", humid: "Humide" };

/** Dernières valeurs d'un module. */
export interface ModuleReading {
  id: string;
  label: string;
  outdoor: boolean;
  offline: boolean;
  temperature: number | null;
  humidity: number | null;
  co2: number | null;
  noise: number | null;
  pressure: number | null;
  battery: number | null;
  /** Âge de la mesure la plus récente (secondes), `null` sans mesure. */
  age: number | null;
}

const value = (l: Latest | undefined): number | null => (l && typeof l.value === "number" ? l.value : null);

export function readModule(e: Equipment, index: Map<string, Latest>): ModuleReading {
  const get = (metric: string) => index.get(`${e.id}/${metric}`);
  const ages = ["temperature", "humidity", "co2", "noise", "pressure"].map((m) => get(m)?.age_seconds).filter((a) => a !== undefined);
  return {
    id: e.id,
    label: e.label,
    outdoor: isOutdoorKind(e.kind),
    offline: e.available === false,
    temperature: value(get("temperature")),
    humidity: value(get("humidity")),
    co2: value(get("co2")),
    noise: value(get("noise")),
    pressure: value(get("pressure")),
    battery: value(get("battery")),
    age: ages.length ? Math.min(...ages) : null,
  };
}

const deg = (v: number) => `${formatNumberOnly(v, "°C")}°`;

/**
 * Phrase de tête, courte : ce que les chiffres et les cartes ne disent pas d'un coup d'œil.
 * « Il fait 6,6° dehors. 3 pièces à aérer. » Les températures intérieures et les noms des pièces sont dans le bandeau et
 * les cartes ; un module hors ligne est dit hors ligne et n'entre jamais dans les chiffres.
 */
export function weatherSentence(modules: ModuleReading[]): string {
  const live = modules.filter((m) => !m.offline);
  const out = live.find((m) => m.outdoor && m.temperature !== null);
  const parts: string[] = [];
  if (out) parts.push(`Il fait ${deg(out.temperature as number)} dehors.`);
  const aired = live.filter((m) => !m.outdoor && airLevel(m.co2) !== null);
  if (aired.length) {
    const bad = aired.filter((m) => airLevel(m.co2) !== "good");
    if (bad.length === 0) parts.push("L'air est sain partout.");
    else parts.push(bad.length === 1 ? `${bad[0].label} est à aérer.` : `${bad.length} pièces à aérer.`);
  }
  const off = modules.filter((m) => m.offline);
  if (off.length) parts.push(off.length === 1 ? `${off[0].label} est hors ligne.` : `${off.length} sondes hors ligne.`);
  return parts.length ? parts.join(" ") : "En attente des premières mesures de la station.";
}
