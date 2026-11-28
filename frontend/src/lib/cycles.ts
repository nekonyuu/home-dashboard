import type { Cycle } from "../api/types";
import { formatDay } from "./format";
import { isoDay } from "./range";

export interface CycleSummary {
  count: number;
  /** Cycles terminés : seuls leurs durées et gains de température sont comparables. */
  meanDuration: number | null;
  /** Énergie moyenne sur les cycles où elle est connue (Wh). */
  meanEnergyWh: number | null;
  perDay: number | null;
}

const mean = (values: number[]): number | null =>
  values.length === 0 ? null : values.reduce((a, v) => a + v, 0) / values.length;

export function summarizeCycles(cycles: Cycle[], days: number): CycleSummary {
  const done = cycles.filter((c) => c.duration_seconds !== null);
  return {
    count: cycles.length,
    meanDuration: mean(done.map((c) => c.duration_seconds as number)),
    meanEnergyWh: mean(cycles.flatMap((c) => (c.energy_wh === null ? [] : [c.energy_wh]))),
    perDay: days > 0 && cycles.length > 0 ? cycles.length / days : null,
  };
}

/** Échelle fixe des barres de durée (secondes) : 60 min = barre pleine. */
export const DURATION_SCALE = 3600;

/** Part de la barre (0..1) pour une durée, plafonnée. */
export function durationShare(seconds: number | null, scale = DURATION_SCALE): number {
  if (seconds === null || seconds <= 0) return 0;
  return Math.min(seconds / scale, 1);
}

/** Énergie cumulée (kWh) des chauffes dont elle est connue ; ``null`` si aucune ne l'est. */
export function totalEnergyKwh(cycles: Cycle[]): number | null {
  const known = cycles.flatMap((c) => (c.energy_wh === null ? [] : [c.energy_wh]));
  return known.length ? known.reduce((a, v) => a + v, 0) / 1000 : null;
}

/** « Aujourd'hui », « Hier », sinon « jeu. 26/11 » (jour civil de Paris). */
export function cycleDayLabel(epoch: number, nowMs = Date.now()): string {
  const day = isoDay(epoch * 1000);
  if (day === isoDay(nowMs)) return "Aujourd'hui";
  if (day === isoDay(nowMs - 86_400_000)) return "Hier";
  return formatDay(day);
}
