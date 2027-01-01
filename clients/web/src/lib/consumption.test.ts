import { describe, expect, it } from "vitest";

import type { Equipment, PowerDay } from "../api/types";
import { dayConsumption, formatSmallKwh } from "./consumption";
import { dayAxis } from "./timeline";

const DAY = "2026-11-01";
const { from } = dayAxis(DAY);
const H = 3600;
const plug = (id: string, label: string) => ({ id, label, kind: "smart_plug", available: true, metrics: [] }) as unknown as Equipment;
const power = (key: string, intervals: [number, number, number | null][]): PowerDay["series"][number] => ({
  key,
  label: key,
  intervals: intervals.map(([a, b, watts]) => ({ start: from + a * H, end: from + b * H, watts })),
});
const hours = (at: Record<number, number>) => Array.from({ length: 24 }, (_, h) => at[h] ?? 0);

describe("consommation du jour", () => {
  it("répartit un intervalle au prorata des heures qu'il couvre", () => {
    const c = dayConsumption(DAY, { day: DAY, from, to: from + 24 * H, series: [power("heating", [[1.5, 2.25, 2000]])] }, [], [], []);
    expect(c.lanes[0].hours[1].kwh).toBeCloseTo(1);
    expect(c.lanes[0].hours[2].kwh).toBeCloseTo(0.5);
    expect(c.kwh).toBeCloseTo(1.5);
    expect(c.partial).toBe(false);
  });

  it("montre un intervalle non réparti sans inventer d'énergie", () => {
    const c = dayConsumption(DAY, { day: DAY, from, to: from + 24 * H, series: [power("dhw", [[0, 14, null], [14, 15, 1000]])] }, [], [], []);
    expect(c.lanes[0].unknown).toEqual([{ start: from, end: from + 14 * H }]);
    expect(c.kwh).toBeCloseTo(1);
    expect(c.partial).toBe(true);
  });

  it("nomme les prises par leur appareil, écarte celles à zéro et garde leur couleur", () => {
    const equipment = [plug("a", "Prise A"), plug("b", "Prise B"), { ...plug("w", "Lave-linge"), kind: "washer" }];
    const c = dayConsumption(
      DAY,
      undefined,
      [
        { plug_id: "a", hours_kwh: hours({}), unassigned_kwh: 0 },
        { plug_id: "b", hours_kwh: hours({ 9: 0.4 }), unassigned_kwh: 0.1 },
      ],
      equipment,
      [{ plug_id: "b", appliance_id: "w" }],
    );
    expect(c.lanes.map((l) => [l.label, l.color])).toEqual([["Lave-linge", "--series-6"]]);
    expect(c.lanes[0].hours.find((h) => h.start === from + 9 * H)?.kwh).toBe(0.4);
    expect(c.kwh).toBeCloseTo(0.5);
  });

  it("ne compte qu'une fois l'heure doublée du passage à l'heure d'hiver", () => {
    const day = "2026-10-25";
    const c = dayConsumption(day, undefined, [{ plug_id: "a", hours_kwh: hours({ 2: 1 }), unassigned_kwh: 0 }], [plug("a", "A")], []);
    expect(c.lanes[0].hours).toHaveLength(25);
    expect(c.lanes[0].hours.filter((h) => h.kwh > 0)).toHaveLength(1);
  });

  it("écrit les petites énergies en Wh", () => {
    expect(formatSmallKwh(0.042)).toBe("42 Wh");
    expect(formatSmallKwh(2.34)).toBe("2,3 kWh");
  });
});
