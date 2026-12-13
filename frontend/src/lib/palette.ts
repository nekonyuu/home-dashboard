import type { Series } from "../api/types";

// Couleur fixe par mesure : une série garde sa couleur quels que soient les filtres
// (règle « la couleur suit l'entité, jamais son rang »). Les consignes reprennent la
// teinte de la mesure qu'elles pilotent, en pointillé.

export interface SeriesStyle {
  color: string; // variable CSS
  dashed?: boolean;
}

const STYLES: Record<string, SeriesStyle> = {
  outdoor_temperature: { color: "--series-1" },
  dhw_temperature: { color: "--series-2" },
  dhw_setpoint: { color: "--series-2", dashed: true },
  room_temperature: { color: "--series-3" },
  room_setpoint: { color: "--series-3", dashed: true },
  flow_temperature: { color: "--series-4" },
  flow_setpoint: { color: "--series-4", dashed: true },
  return_temperature: { color: "--series-5" },
  water_pressure: { color: "--series-1" },
  modulation: { color: "--series-7" },
  circulator_flow: { color: "--series-6" },
  dhw_charge_setpoint: { color: "--series-2", dashed: true },
  energy_heating_cumulative: { color: "--series-1" },
  energy_dhw_cumulative: { color: "--series-2" },
  // puissance moyenne dérivée des compteurs : mêmes teintes que les usages d'énergie
  power_heating: { color: "--series-1" },
  power_dhw: { color: "--series-2" },
  wifi_rssi: { color: "--series-7" },
  // maison (LG ThinQ) : consignes en pointillé, activité des lavages en trait plein
  fridge_setpoint: { color: "--series-1", dashed: true },
  freezer_setpoint: { color: "--series-7", dashed: true },
  remaining_minutes: { color: "--series-3" },
  // prises connectées (Meross) : puissance instantanée et consommation du jour
  power: { color: "--series-6" },
  voltage: { color: "--series-7" },
  current: { color: "--series-5" },
  energy_day: { color: "--series-1" },
  // station Netatmo : la couleur d'un graphique suit le module (voir `lib/weather.ts`) ; ces teintes servent aux
  // pages qui montrent la mesure seule (historique, tuiles)
  temperature: { color: "--series-3" },
  humidity: { color: "--series-1" },
  co2: { color: "--series-4" },
  noise: { color: "--series-7" },
  pressure: { color: "--series-6" },
  battery: { color: "--series-5" },
};

export function styleFor(metric: string): SeriesStyle {
  return STYLES[metric] ?? { color: "--series-1" };
}

/** Série tracée : `color` (variable CSS) remplace la teinte de la mesure quand la couleur suit une entité (un module). */
export type ColoredSeries = Series & { color?: string };

export function styleOf(s: { metric: string; color?: string }): SeriesStyle {
  const base = styleFor(s.metric);
  return s.color ? { ...base, color: s.color } : base;
}

export function cssVar(name: string): string {
  if (typeof document === "undefined") return "#888";
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";
}

/** Prises : une couleur par appareil (rang parmi les prises), distincte du chauffage et de l'eau chaude. */
const PLUG_COLORS = ["--series-5", "--series-6", "--series-7", "--series-3"];
export const plugColor = (rank: number): string => PLUG_COLORS[rank % PLUG_COLORS.length];

/** Catégories de consommation du fournisseur (confirmées par le propriétaire le 19/10/2026). */
export const ENERGY_CATEGORY: Record<number, { label: string; color: string }> = {
  1: { label: "Chauffage", color: "--series-1" },
  2: { label: "Eau chaude", color: "--series-2" },
};
