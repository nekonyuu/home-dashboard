import { describe, expect, it } from "vitest";

import { energySummary } from "./energySummary";

const base = { month: "2026-11", kwh: 454, change: 0.36, previousMonth: "2026-10", djuPerDay: 12, previousDjuPerDay: 8 };

describe("energySummary", () => {
  it("compare au mois précédent et dit si le mois est plus froid", () => {
    expect(energySummary(base)).toBe("454 kWh en novembre, 36 % de plus qu'en octobre à la même date, pour un mois plus froid.");
  });

  it("baisse, météo plus douce ou comparable", () => {
    expect(energySummary({ ...base, change: -0.12, djuPerDay: 6 })).toBe(
      "454 kWh en novembre, 12 % de moins qu'en octobre à la même date, pour un mois plus doux.",
    );
    expect(energySummary({ ...base, change: 0.001, djuPerDay: 8.2 })).toBe(
      "454 kWh en novembre, autant qu'en octobre à la même date, à météo comparable.",
    );
  });

  it("ne compare pas si le mois précédent est incomplet, ne parle pas de météo sans DJU", () => {
    expect(energySummary({ ...base, change: null })).toBe("454 kWh en novembre.");
    expect(energySummary({ ...base, djuPerDay: null })).toBe("454 kWh en novembre, 36 % de plus qu'en octobre à la même date.");
  });

  it("rien de publié", () => {
    expect(energySummary({ ...base, month: null })).toBe("Pas encore de consommation publiée par Atlantic.");
  });
});
