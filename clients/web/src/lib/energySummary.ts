import { formatMonth } from "./energy";
import { formatKwh } from "./format";

export interface EnergyFacts {
  /** Mois en cours (AAAA-MM) et son total jusqu'au dernier jour publié ; null si rien n'est encore publié. */
  month: string | null;
  kwh: number;
  /** Variation relative vs la même période du mois précédent ; null si ce mois est incomplet. */
  change: number | null;
  previousMonth: string | null;
  /** DJU moyens par jour sur les deux périodes (jours couverts seulement) ; null si inconnus. */
  djuPerDay: number | null;
  previousDjuPerDay: number | null;
}

/** Écart relatif de DJU en dessous duquel les deux périodes sont dites « à météo comparable ». */
export const WEATHER_TOLERANCE = 0.05;

/**
 * Résumé du mois (« 454 kWh en novembre, 36 % de plus qu'en octobre à la même date, pour un mois plus froid. »).
 * Sans mois précédent complet, aucune comparaison ; sans DJU des deux côtés, rien n'est dit de la météo.
 */
export function energySummary(f: EnergyFacts): string {
  if (!f.month) return "Pas encore de consommation publiée par Atlantic.";
  const base = `${formatKwh(f.kwh)} kWh en ${formatMonth(f.month, true)}`;
  if (f.change === null || !f.previousMonth) return `${base}.`;
  const prev = formatMonth(f.previousMonth, true);
  const pct = Math.round(Math.abs(f.change) * 100);
  const comparison =
    pct === 0
      ? `autant qu'en ${prev} à la même date`
      : `${pct} % de ${f.change > 0 ? "plus" : "moins"} qu'en ${prev} à la même date`;
  let weather = "";
  if (f.djuPerDay !== null && f.previousDjuPerDay !== null && f.previousDjuPerDay > 0) {
    const d = f.djuPerDay / f.previousDjuPerDay - 1;
    weather =
      d > WEATHER_TOLERANCE ? ", pour un mois plus froid" : d < -WEATHER_TOLERANCE ? ", pour un mois plus doux" : ", à météo comparable";
  }
  return `${base}, ${comparison}${weather}.`;
}
