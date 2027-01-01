import type { Assignment, Equipment, PlugEnergyHours, PowerDay } from "../api/types";
import { parisHour } from "./meteo";
import { plugColor } from "./palette";
import { plugName } from "./plugEnergy";
import { plugsOf } from "./plugs";
import { dayAxis } from "./timeline";

/** Électricité d'un poste sur la journée, heure par heure (kWh). */
export interface ConsumptionLane {
  key: string;
  label: string;
  color: string;
  to: string;
  hours: { start: number; end: number; kwh: number }[];
  /** Relevés trop espacés : de l'énergie a été consommée, mais ni son heure ni sa quantité ne sont connues ici. */
  unknown: { start: number; end: number }[];
  /** Énergie connue, y compris celle d'une prise qui n'a pas pu être placée dans une heure. */
  kwh: number;
}

export interface DayConsumption {
  lanes: ConsumptionLane[];
  kwh: number;
  /** Il manque de l'énergie : le total est un minimum. */
  partial: boolean;
}

const PAC = [
  { key: "heating", label: "Chauffage", color: "--series-1", to: "/chauffage" },
  { key: "dhw", label: "Eau chaude", color: "--series-2", to: "/ecs" },
];

/**
 * Consommation d'un jour : chauffage et eau chaude depuis leurs compteurs (puissance moyenne entre deux relevés), prises
 * depuis le leur. Une prise qui n'a rien consommé n'a pas de ligne. Même règle dans `Consumption.swift` (app iOS et Mac).
 */
export function dayConsumption(
  day: string,
  power: PowerDay | undefined,
  plugHours: PlugEnergyHours[] | undefined,
  equipment: Equipment[] | undefined,
  assignments: Assignment[] | undefined,
): DayConsumption {
  const { from, to } = dayAxis(day);
  const slots: { start: number; end: number }[] = [];
  for (let t = from; t < to; t += 3600) slots.push({ start: t, end: t + 3600 });

  const lanes: ConsumptionLane[] = [];
  for (const meta of PAC) {
    const intervals = power?.series.find((s) => s.key === meta.key)?.intervals ?? [];
    if (intervals.length === 0) continue;
    const hours = slots.map((s) => ({
      ...s,
      kwh: intervals.reduce((sum, i) => sum + ((i.watts ?? 0) * Math.max(0, Math.min(i.end, s.end) - Math.max(i.start, s.start))) / 3_600_000, 0),
    }));
    const unknown = intervals.filter((i) => i.watts === null).map(({ start, end }) => ({ start, end }));
    lanes.push({ ...meta, hours, unknown, kwh: hours.reduce((a, h) => a + h.kwh, 0) });
  }
  plugsOf(equipment).forEach((plug, rank) => {
    const data = plugHours?.find((p) => p.plug_id === plug.id);
    if (!data) return;
    const seen = new Set<number>();
    const hours = slots.map((s) => {
      // à l'heure d'hiver, 2 h existe deux fois : l'énergie n'est comptée qu'une
      const h = parisHour(s.start);
      const kwh = seen.has(h) ? 0 : (data.hours_kwh[h] ?? 0);
      seen.add(h);
      return { ...s, kwh };
    });
    const kwh = data.hours_kwh.reduce((a, b) => a + b, 0) + data.unassigned_kwh;
    if (kwh <= 0) return;
    lanes.push({ key: plug.id, label: plugName(plug, equipment, assignments), color: plugColor(rank), to: "/energie", hours, unknown: [], kwh });
  });
  return { lanes, kwh: lanes.reduce((a, l) => a + l.kwh, 0), partial: lanes.some((l) => l.unknown.length > 0) };
}

/** Énergie d'une ligne : en Wh sous 0,1 kWh. */
export function formatSmallKwh(kwh: number): string {
  const number = (v: number, digits: number) => v.toLocaleString("fr-FR", { maximumFractionDigits: digits });
  return kwh > 0 && kwh < 0.1 ? `${number(kwh * 1000, 0)} Wh` : `${number(kwh, kwh >= 100 ? 0 : 1)} kWh`;
}
