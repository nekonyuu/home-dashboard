import type { EnergyDay, Point } from "../api/types";
import { isoDay } from "./range";

// Catégories du fournisseur : 1 = chauffage, 2 = eau chaude (confirmé par le propriétaire).
const HEATING = 1;
const DHW = 2;

export interface DayTotals {
  day: string; // AAAA-MM-JJ, heure de Paris
  heating: number; // kWh
  dhw: number;
  total: number;
  offPeak: number;
  cost: number | null; // null si aucun coût n'est connu ce jour-là
}

/** Consommations regroupées par jour, triées par date croissante. */
export function dailyTotals(days: EnergyDay[]): DayTotals[] {
  const map = new Map<string, DayTotals>();
  for (const d of days) {
    const t = map.get(d.day) ?? { day: d.day, heating: 0, dhw: 0, total: 0, offPeak: 0, cost: null };
    if (d.category === HEATING) t.heating += d.kwh;
    if (d.category === DHW) t.dhw += d.kwh;
    if (d.tariff === "off_peak") t.offPeak += d.kwh;
    t.total += d.kwh;
    if (d.cost !== null) t.cost = (t.cost ?? 0) + d.cost;
    map.set(d.day, t);
  }
  return [...map.values()].sort((a, b) => a.day.localeCompare(b.day));
}

export interface PeriodTotal {
  from: string;
  to: string;
  days: number; // jours avec des relevés
  kwh: number;
  heating: number;
  dhw: number;
  offPeak: number;
  cost: number | null;
}

function sumPeriod(totals: DayTotals[], from: string, to: string): PeriodTotal {
  const rows = totals.filter((t) => t.day >= from && t.day <= to);
  const costs = rows.filter((r) => r.cost !== null);
  return {
    from,
    to,
    days: rows.length,
    kwh: rows.reduce((a, r) => a + r.total, 0),
    heating: rows.reduce((a, r) => a + r.heating, 0),
    dhw: rows.reduce((a, r) => a + r.dhw, 0),
    offPeak: rows.reduce((a, r) => a + r.offPeak, 0),
    cost: costs.length ? costs.reduce((a, r) => a + (r.cost as number), 0) : null,
  };
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Mois en cours jusqu'au dernier jour publié, comparé à la même période du mois précédent (du 1er au même quantième).
 * La comparaison n'est donnée que si le mois précédent est complet sur cette période : un jour manquant n'est jamais
 * deviné, la comparaison est alors absente.
 */
export interface MonthComparison {
  current: PeriodTotal;
  previous: PeriodTotal | null;
  change: number | null; // variation relative (0,18 = +18 %)
}

export function monthComparison(totals: DayTotals[]): MonthComparison | null {
  if (!totals.length) return null;
  const last = totals[totals.length - 1].day;
  const [y, m, d] = last.split("-").map(Number);
  const current = sumPeriod(totals, `${y}-${pad(m)}-01`, last);
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  const pd = Math.min(d, daysInMonth(py, pm));
  const prev = sumPeriod(totals, `${py}-${pad(pm)}-01`, `${py}-${pad(pm)}-${pad(pd)}`);
  const previous = prev.days === pd ? prev : null;
  const change = previous && previous.kwh > 0 ? current.kwh / previous.kwh - 1 : null;
  return { current, previous, change };
}

export interface MonthTotal {
  month: string; // AAAA-MM
  kwh: number;
  heating: number;
  dhw: number;
  days: number;
  complete: boolean; // tous les jours du mois ont des relevés
}

/** Totaux par mois civil, du plus ancien au plus récent. */
export function monthlyTotals(totals: DayTotals[]): MonthTotal[] {
  const map = new Map<string, MonthTotal>();
  for (const t of totals) {
    const month = t.day.slice(0, 7);
    const m = map.get(month) ?? { month, kwh: 0, heating: 0, dhw: 0, days: 0, complete: false };
    m.kwh += t.total;
    m.heating += t.heating;
    m.dhw += t.dhw;
    m.days += 1;
    map.set(month, m);
  }
  return [...map.values()]
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((m) => {
      const [y, mo] = m.month.split("-").map(Number);
      return { ...m, complete: m.days === daysInMonth(y, mo) };
    });
}

const monthFmt = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
const monthShort = new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" });

/** « novembre 2026 » ; `short` : « novembre ». */
export function formatMonth(month: string, short = false): string {
  const d = new Date(`${month}-15T12:00:00Z`);
  return (short ? monthShort : monthFmt).format(d);
}

/** Base des degrés-jours unifiés (DJU) de chauffage, en °C. */
export const DJU_BASE = 18;
/** Part minimale de la journée couverte par des relevés de température pour calculer ses DJU. */
export const DJU_MIN_COVERAGE = 0.8;

/**
 * Degrés-jours de chauffage par jour, d'après les moyennes journalières de température extérieure (buckets 1 j,
 * heure de Paris). Un jour trop peu couvert par les relevés (trou de collecte) est exclu, jamais estimé.
 */
export function degreeDays(points: Point[], base = DJU_BASE): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of points) {
    if (p.avg === null) continue;
    const length = p.end - p.start;
    if (length <= 0 || p.covered_seconds < length * DJU_MIN_COVERAGE) continue;
    out.set(isoDay(p.start * 1000), Math.max(0, base - p.avg));
  }
  return out;
}

export interface Efficiency {
  kwhPerDju: number;
  days: number;
  dju: number;
  heating: number;
}

/**
 * Consommation de chauffage rapportée aux degrés-jours sur une période : seuls les jours ayant à la fois des
 * relevés d'énergie et des DJU comptent. `null` si les DJU cumulés sont trop faibles pour être parlants.
 */
export function heatingEfficiency(totals: DayTotals[], dju: Map<string, number>, from: string, to: string, minDju = 10): Efficiency | null {
  let heating = 0;
  let sum = 0;
  let days = 0;
  for (const t of totals) {
    if (t.day < from || t.day > to) continue;
    const d = dju.get(t.day);
    if (d === undefined) continue;
    heating += t.heating;
    sum += d;
    days += 1;
  }
  if (sum < minDju) return null;
  return { kwhPerDju: heating / sum, days, dju: sum, heating };
}
