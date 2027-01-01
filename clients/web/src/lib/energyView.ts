import { isoDay } from "./range";
import type { DayTotals, MonthTotal } from "./energy";

export type Period = "month" | "31" | "365";

const pad = (n: number) => String(n).padStart(2, "0");

/** Première lettre en majuscule (« novembre » -> « Novembre »). */
export function capitalize(s: string): string {
  return s ? s[0].toLocaleUpperCase("fr-FR") + s.slice(1) : s;
}

/** Bornes (jours AAAA-MM-JJ, heure de Paris) d'une période de la consommation journalière. */
export function periodBounds(period: Period, now = Date.now()): { from: string; to: string } {
  const to = isoDay(now);
  if (period === "month") return { from: `${to.slice(0, 7)}-01`, to };
  return { from: isoDay(now - (Number(period) - 1) * 86_400_000), to };
}

/** Même période le mois précédent (du 1er au même quantième, ramené au dernier jour si le mois est plus court). */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const [y, m] = from.split("-").map(Number);
  const d = Number(to.slice(8, 10));
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  const last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  return { from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-${pad(Math.min(d, last))}` };
}

/** « +18 » / « −4 » (vrai signe moins) ; 0 sans signe. */
export function formatSignedPercent(change: number): string {
  const p = Math.round(change * 100);
  if (p === 0) return "0";
  return `${p > 0 ? "+" : "−"}${Math.abs(p)}`;
}

/** « du 1er au 27 octobre » (même mois) d'après deux jours AAAA-MM-JJ. */
export function formatDayRange(from: string, to: string): string {
  const mFrom = from.slice(0, 7);
  const mTo = to.slice(0, 7);
  const dayLabel = (d: string) => (Number(d.slice(8, 10)) === 1 ? "1er" : String(Number(d.slice(8, 10))));
  const monthName = (m: string) => new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" }).format(new Date(`${m}-15T12:00:00Z`));
  if (mFrom === mTo) return `du ${dayLabel(from)} au ${dayLabel(to)} ${monthName(mTo)}`;
  return `du ${dayLabel(from)} ${monthName(mFrom)} au ${dayLabel(to)} ${monthName(mTo)}`;
}

export type MonthStatus = "complete" | "current" | "incomplete";

export interface MonthBarRow extends MonthTotal {
  status: MonthStatus;
}

/**
 * Les `limit` derniers mois. Un mois sans tous ses jours est « incomplet », sauf le dernier, qui est « en cours » :
 * son total est partiel, jamais complété.
 */
export function monthBarRows(monthly: MonthTotal[], limit = 12): MonthBarRow[] {
  const rows = monthly.slice(-limit);
  return rows.map((m, i) => ({
    ...m,
    status: m.complete ? "complete" : i === rows.length - 1 ? "current" : "incomplete",
  }));
}

export interface ScatterPoint {
  day: string;
  dju: number;
  kwh: number; // chauffage
  recent: boolean;
}

/**
 * Un point par jour de [from, to] ayant à la fois de l'énergie de chauffage et des DJU. Les `recentDays` derniers
 * jours de la période sont marqués. Aucun jour manquant n'est estimé.
 */
export function scatterPoints(totals: DayTotals[], dju: Map<string, number>, from: string, to: string, recentDays = 7): ScatterPoint[] {
  const pts = totals
    .filter((t) => t.day >= from && t.day <= to && dju.has(t.day))
    .map((t) => ({ day: t.day, dju: dju.get(t.day) as number, kwh: t.heating, recent: false }));
  const cutoff = new Date(`${to}T12:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - (recentDays - 1));
  const cut = cutoff.toISOString().slice(0, 10);
  return pts.map((p) => ({ ...p, recent: p.day >= cut }));
}

export interface LinearFit {
  slope: number; // kWh par DJU
  intercept: number;
  r2: number;
}

/** Moindres carrés ordinaires ; `null` s'il y a trop peu de points ou pas de variation des DJU. */
export function linearFit(points: { dju: number; kwh: number }[], minPoints = 8): LinearFit | null {
  const n = points.length;
  if (n < minPoints) return null;
  const mx = points.reduce((a, p) => a + p.dju, 0) / n;
  const my = points.reduce((a, p) => a + p.kwh, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of points) {
    sxx += (p.dju - mx) ** 2;
    sxy += (p.dju - mx) * (p.kwh - my);
    syy += (p.kwh - my) ** 2;
  }
  if (sxx < 1e-9) return null;
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx, r2: syy < 1e-9 ? 1 : (sxy * sxy) / (sxx * syy) };
}

/** Variation relative entre deux ratios ; `null` si la référence est nulle. */
export function relativeChange(current: number, previous: number): number | null {
  return previous > 0 ? current / previous - 1 : null;
}
