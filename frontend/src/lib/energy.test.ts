import { describe, expect, it } from "vitest";

import type { EnergyDay, Point } from "../api/types";
import { dailyTotals, degreeDays, formatMonth, heatingEfficiency, monthComparison, monthlyTotals } from "./energy";

const d = (day: string, category: number, kwh: number, cost: number | null = null, tariff: EnergyDay["tariff"] = "off_peak"): EnergyDay => ({
  day,
  category,
  tariff,
  kwh,
  cost,
});

/** Un jour avec `heating` kWh de chauffage et 2 kWh d'eau chaude. */
const day = (date: string, heating = 10) => [d(date, 1, heating, 1), d(date, 2, 2, 0.4, "peak")];

function range(from: string, n: number, heating = 10): EnergyDay[] {
  const out: EnergyDay[] = [];
  const t = new Date(`${from}T12:00:00Z`);
  for (let i = 0; i < n; i++) {
    out.push(...day(t.toISOString().slice(0, 10), heating));
    t.setUTCDate(t.getUTCDate() + 1);
  }
  return out;
}

describe("dailyTotals", () => {
  it("regroupe par jour, sépare usages et heures creuses", () => {
    expect(dailyTotals([d("2026-11-02", 1, 4, null), ...day("2026-11-01")])).toEqual([
      { day: "2026-11-01", heating: 10, dhw: 2, total: 12, offPeak: 10, cost: 1.4 },
      { day: "2026-11-02", heating: 4, dhw: 0, total: 4, offPeak: 4, cost: null },
    ]);
  });
});

describe("monthComparison", () => {
  it("compare le mois en cours à la même période du mois précédent", () => {
    const totals = dailyTotals([...range("2026-10-01", 31, 10), ...range("2026-11-01", 27, 13)]);
    const r = monthComparison(totals)!;
    expect(r.current).toMatchObject({ from: "2026-11-01", to: "2026-11-27", days: 27, kwh: 27 * 15 });
    expect(r.previous).toMatchObject({ from: "2026-10-01", to: "2026-10-27", days: 27, kwh: 27 * 12 });
    expect(r.change).toBeCloseTo(0.25);
  });
  it("ne compare pas si le mois précédent a un jour manquant", () => {
    const oct = range("2026-10-01", 31).filter((e) => e.day !== "2026-10-05");
    const r = monthComparison(dailyTotals([...oct, ...range("2026-11-01", 10)]))!;
    expect(r.previous).toBeNull();
    expect(r.change).toBeNull();
  });
  it("borne le quantième à la fin d'un mois plus court", () => {
    const totals = dailyTotals([...range("2026-02-01", 28), ...range("2026-03-01", 31)]);
    expect(monthComparison(totals)!.previous).toMatchObject({ to: "2026-02-28", days: 28 });
  });
  it("passe d'une année à l'autre", () => {
    const totals = dailyTotals([...range("2025-12-01", 31), ...range("2026-01-01", 3)]);
    expect(monthComparison(totals)!.previous).toMatchObject({ from: "2025-12-01", to: "2025-12-03" });
  });
  it("renvoie null sans données", () => {
    expect(monthComparison([])).toBeNull();
  });
});

describe("monthlyTotals", () => {
  it("additionne par mois et signale les mois incomplets", () => {
    const r = monthlyTotals(dailyTotals([...range("2026-10-01", 31), ...range("2026-11-01", 3)]));
    expect(r.map((m) => [m.month, m.kwh, m.complete])).toEqual([
      ["2026-10", 31 * 12, true],
      ["2026-11", 36, false],
    ]);
  });
  it("formate le mois en français", () => {
    expect(formatMonth("2026-11")).toBe("novembre 2026");
    expect(formatMonth("2026-11", true)).toBe("novembre");
  });
});

const point = (startIso: string, avg: number | null, covered = 86_400): Point => {
  const start = Date.parse(startIso) / 1000;
  return { start, end: start + 86_400, avg, min: avg, max: avg, last: avg, samples: 10, covered_seconds: covered, delta: null, delta_spans_gap: false };
};

describe("degreeDays", () => {
  it("calcule base 18 moins la moyenne, jamais négatif, par jour de Paris", () => {
    const dju = degreeDays([point("2026-11-01T00:00:00+01:00", 8), point("2026-11-02T00:00:00+01:00", 21)]);
    expect([...dju.entries()]).toEqual([
      ["2026-11-01", 10],
      ["2026-11-02", 0],
    ]);
  });
  it("exclut un jour trop peu couvert ou sans moyenne", () => {
    const dju = degreeDays([point("2026-11-01T00:00:00+01:00", 8, 40_000), point("2026-11-02T00:00:00+01:00", null)]);
    expect(dju.size).toBe(0);
  });
});

describe("heatingEfficiency", () => {
  const totals = dailyTotals(range("2026-11-01", 3, 12));
  it("rapporte le chauffage aux DJU des seuls jours qui ont les deux", () => {
    const dju = new Map([
      ["2026-11-01", 10],
      ["2026-11-02", 6],
      ["2026-10-31", 9],
    ]);
    expect(heatingEfficiency(totals, dju, "2026-11-01", "2026-11-30")).toEqual({ kwhPerDju: 24 / 16, days: 2, dju: 16, heating: 24 });
  });
  it("renvoie null si les DJU sont trop faibles", () => {
    expect(heatingEfficiency(totals, new Map([["2026-11-01", 3]]), "2026-11-01", "2026-11-30")).toBeNull();
  });
});
