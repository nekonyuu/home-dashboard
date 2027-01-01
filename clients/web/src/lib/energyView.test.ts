import { describe, expect, it } from "vitest";

import type { DayTotals, MonthTotal } from "./energy";
import {
  capitalize,
  formatDayRange,
  formatSignedPercent,
  linearFit,
  monthBarRows,
  periodBounds,
  previousPeriod,
  relativeChange,
  scatterPoints,
} from "./energyView";

const NOW = Date.UTC(2026, 10, 27, 10, 0, 0); // 27 novembre 2026

describe("periodBounds", () => {
  it("mois en cours, 31 jours et 1 an", () => {
    expect(periodBounds("month", NOW)).toEqual({ from: "2026-11-01", to: "2026-11-27" });
    expect(periodBounds("31", NOW)).toEqual({ from: "2026-10-28", to: "2026-11-27" });
    expect(periodBounds("365", NOW).to).toBe("2026-11-27");
  });
});

describe("previousPeriod", () => {
  it("même quantième le mois précédent, ramené à la fin du mois", () => {
    expect(previousPeriod("2026-11-01", "2026-11-27")).toEqual({ from: "2026-10-01", to: "2026-10-27" });
    expect(previousPeriod("2026-03-01", "2026-03-31")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(previousPeriod("2026-01-01", "2026-01-10")).toEqual({ from: "2025-12-01", to: "2025-12-10" });
  });
});

describe("formats", () => {
  it("pourcentage signé", () => {
    expect(formatSignedPercent(0.183)).toBe("+18");
    expect(formatSignedPercent(-0.04)).toBe("−4");
    expect(formatSignedPercent(0.001)).toBe("0");
  });
  it("plage de jours", () => {
    expect(formatDayRange("2026-10-01", "2026-10-27")).toBe("du 1er au 27 octobre");
    expect(formatDayRange("2026-10-20", "2026-11-03")).toBe("du 20 octobre au 3 novembre");
  });
  it("majuscule", () => {
    expect(capitalize("novembre")).toBe("Novembre");
    expect(capitalize("")).toBe("");
  });
});

describe("monthBarRows", () => {
  const m = (month: string, complete: boolean): MonthTotal => ({ month, kwh: 10, heating: 8, dhw: 2, days: 30, complete });
  it("garde les 12 derniers et qualifie les mois partiels", () => {
    const list = Array.from({ length: 14 }, (_, i) => m(`2025-${String((i % 12) + 1).padStart(2, "0")}-x`.slice(0, 7), true));
    expect(monthBarRows(list)).toHaveLength(12);
    const rows = monthBarRows([m("2026-09", false), m("2026-10", true), m("2026-11", false)]);
    expect(rows.map((r) => r.status)).toEqual(["incomplete", "complete", "current"]);
  });
});

describe("scatterPoints", () => {
  const t = (day: string, heating: number): DayTotals => ({ day, heating, dhw: 2, total: heating + 2, offPeak: 0, cost: null });
  it("ne garde que les jours avec énergie et DJU, marque les 7 derniers", () => {
    const totals = [t("2026-11-01", 10), t("2026-11-02", 11), t("2026-11-20", 12), t("2026-11-27", 13)];
    const dju = new Map([
      ["2026-11-01", 8],
      ["2026-11-20", 9],
      ["2026-11-27", 10],
      ["2026-11-28", 5],
    ]);
    const pts = scatterPoints(totals, dju, "2026-09-01", "2026-11-27");
    expect(pts.map((p) => p.day)).toEqual(["2026-11-01", "2026-11-20", "2026-11-27"]);
    expect(pts.map((p) => p.recent)).toEqual([false, false, true]);
  });
});

describe("linearFit", () => {
  it("retrouve une droite exacte", () => {
    const pts = Array.from({ length: 10 }, (_, i) => ({ dju: i, kwh: 2 + 1.5 * i }));
    const fit = linearFit(pts)!;
    expect(fit.slope).toBeCloseTo(1.5);
    expect(fit.intercept).toBeCloseTo(2);
    expect(fit.r2).toBeCloseTo(1);
  });
  it("null si trop peu de points ou DJU constants", () => {
    expect(linearFit([{ dju: 1, kwh: 1 }])).toBeNull();
    expect(linearFit(Array.from({ length: 10 }, () => ({ dju: 5, kwh: 3 })))).toBeNull();
  });
});

describe("relativeChange", () => {
  it("variation relative, null sans référence", () => {
    expect(relativeChange(1.08, 1.13)).toBeCloseTo(-0.0442, 3);
    expect(relativeChange(1, 0)).toBeNull();
  });
});
