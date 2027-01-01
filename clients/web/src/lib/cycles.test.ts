import { describe, expect, it } from "vitest";

import type { Cycle } from "../api/types";
import { summarizeCycles } from "./cycles";

const cycle = (over: Partial<Cycle>): Cycle => ({
  start: 0,
  end: 1800,
  duration_seconds: 1800,
  ongoing: false,
  start_temperature: 45,
  end_temperature: 55,
  energy_wh: 1200,
  ...over,
});

describe("summarizeCycles", () => {
  it("ne calcule rien sans cycle", () => {
    expect(summarizeCycles([], 7)).toEqual({ count: 0, meanDuration: null, meanEnergyWh: null, perDay: null });
  });

  it("ignore les valeurs inconnues et les cycles en cours dans les moyennes", () => {
    const s = summarizeCycles(
      [
        cycle({}),
        cycle({ duration_seconds: 3600, energy_wh: null }),
        cycle({ end: null, duration_seconds: null, ongoing: true, energy_wh: 600 }),
      ],
      3,
    );
    expect(s.count).toBe(3);
    expect(s.meanDuration).toBe(2700);
    expect(s.meanEnergyWh).toBe(900);
    expect(s.perDay).toBe(1);
  });
});

describe("durationShare / totalEnergyKwh / cycleDayLabel", () => {
  it("barre plafonnée à 60 min", async () => {
    const m = await import("./cycles");
    expect(m.durationShare(1800)).toBe(0.5);
    expect(m.durationShare(7200)).toBe(1);
    expect(m.durationShare(null)).toBe(0);
  });
  it("énergie : somme des valeurs connues, null sinon", async () => {
    const m = await import("./cycles");
    expect(m.totalEnergyKwh([cycle({ energy_wh: 1000 }), cycle({ energy_wh: null }), cycle({ energy_wh: 500 })])).toBe(1.5);
    expect(m.totalEnergyKwh([cycle({ energy_wh: null })])).toBeNull();
  });
  it("libellés de jour", async () => {
    const m = await import("./cycles");
    const now = Date.parse("2026-11-28T12:00:00Z");
    expect(m.cycleDayLabel(now / 1000 - 3600, now)).toBe("Aujourd'hui");
    expect(m.cycleDayLabel(now / 1000 - 86_400, now)).toBe("Hier");
    expect(m.cycleDayLabel(now / 1000 - 2 * 86_400, now)).toMatch(/^jeu\.? 26\/11$/);
  });
});
