import type { Assignment, EnergyDay, Equipment, PlugEnergyDay, Prices } from "../api/types";

/** Énergie des prises sur une période, et son coût aux prix de l'utilisateur. */
export interface PlugTotals {
  kwh: number;
  /** Énergie placée en heures creuses ou pleines : seule celle-ci est chiffrée. */
  costedKwh: number;
  /** Énergie d'intervalles trop longs pour être placés dans une plage : jamais chiffrée, jamais devinée. */
  uncostedKwh: number;
  /** `null` si un prix nécessaire manque ou si rien n'est chiffrable. */
  cost: number | null;
  days: number;
}

const inRange = (d: PlugEnergyDay, from: string, to: string) => d.day >= from && d.day <= to;

/** Total d'un ensemble de jours (déjà filtrés sur une ou plusieurs prises). */
export function plugTotals(rows: PlugEnergyDay[], prices: Prices | undefined): PlugTotals {
  let kwh = 0;
  let offPeak = 0;
  let peak = 0;
  let uncosted = 0;
  for (const d of rows) {
    kwh += d.kwh;
    if (d.off_peak_kwh === null || d.peak_kwh === null) uncosted += d.kwh;
    else {
      offPeak += d.off_peak_kwh;
      peak += d.peak_kwh;
      uncosted += d.unassigned_kwh;
    }
  }
  const needsOff = offPeak > 0;
  const needsPeak = peak > 0;
  const priced = (!needsOff || prices?.off_peak != null) && (!needsPeak || prices?.peak != null);
  const costed = offPeak + peak;
  return {
    kwh,
    costedKwh: costed,
    uncostedKwh: uncosted,
    cost: priced && costed > 0 ? offPeak * (prices?.off_peak ?? 0) + peak * (prices?.peak ?? 0) : null,
    days: new Set(rows.map((r) => r.day)).size,
  };
}

/** Jours de la période, toutes prises ou une seule (`plugId`). */
export function plugRows(rows: PlugEnergyDay[] | undefined, from: string, to: string, plugId?: string): PlugEnergyDay[] {
  return (rows ?? []).filter((d) => inRange(d, from, to) && (plugId === undefined || d.plug_id === plugId));
}

/** Nom affiché d'une prise : l'appareil qu'elle alimente, sinon le nom de la prise. */
export function plugName(plug: Equipment, equipment: Equipment[] | undefined, assignments: Assignment[] | undefined): string {
  const applianceId = assignments?.find((a) => a.plug_id === plug.id)?.appliance_id;
  return equipment?.find((e) => e.id === applianceId)?.label ?? plug.label;
}

/**
 * Prix du kWh déduits des consommations d'Atlantic (coût / énergie par tarif) : une aide pour retrouver ceux saisis dans
 * l'application Atlantic, jamais utilisée à la place d'un prix saisi. `null` sans jour chiffré pour ce tarif.
 */
export function atlanticPrices(days: EnergyDay[] | undefined): Prices {
  const sums = { off_peak: [0, 0], peak: [0, 0] };
  for (const d of days ?? []) {
    if (d.cost === null || d.kwh <= 0 || (d.tariff !== "off_peak" && d.tariff !== "peak")) continue;
    sums[d.tariff][0] += d.cost;
    sums[d.tariff][1] += d.kwh;
  }
  const price = ([cost, kwh]: number[]) => (kwh > 0 ? Math.round((cost / kwh) * 10_000) / 10_000 : null);
  return { off_peak: price(sums.off_peak), peak: price(sums.peak) };
}

/** Saisie « 0,2516 » ou « 0.2516 » -> nombre ; vide -> `null` ; illisible ou hors de 0 à 10 € -> `undefined`. */
export function parsePrice(text: string): number | null | undefined {
  const t = text.trim().replace(",", ".");
  if (t === "") return null;
  if (!/^\d+(\.\d+)?$/.test(t)) return undefined;
  const n = Number(t);
  return n > 0 && n < 10 ? n : undefined;
}

/** Prix à 4 décimales, à la française : « 0,2516 ». */
export function formatPrice(price: number): string {
  return new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 4, maximumFractionDigits: 4 }).format(price);
}
