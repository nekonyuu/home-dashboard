import { describe, expect, it } from "vitest";

import { gaugeGeometry, greeting, isNight, percentOf, spanPercent } from "./geometry";

describe("positions sur un axe", () => {
  it("borne à 0–100 %", () => {
    expect(percentOf(50, 0, 100)).toBe(50);
    expect(percentOf(-10, 0, 100)).toBe(0);
    expect(percentOf(200, 0, 100)).toBe(100);
    expect(spanPercent(90, 150, 0, 100)).toBe(10);
  });
});

describe("gaugeGeometry", () => {
  it("place la consigne au milieu de l'échelle en haut du cadran", () => {
    const g = gaugeGeometry(20.4, 14, 26, 20);
    expect(g.fill).toBeCloseTo(0.533, 3);
    expect(g.tick).toEqual({ x1: 100, y1: 30, x2: 100, y2: 8 });
  });

  it("borne la valeur et accepte l'absence de consigne", () => {
    expect(gaugeGeometry(99, 30, 60, null)).toEqual({ fill: 1, tick: null });
    expect(gaugeGeometry(null, 30, 60, null).fill).toBe(0);
  });
});

describe("jour, nuit et salutation (heure de Paris)", () => {
  it("nuit en fin d'après-midi de décembre, jour à midi", () => {
    expect(isNight(new Date(Date.UTC(2026, 11, 15, 17, 30)))).toBe(true); // 18:30 à Paris
    expect(isNight(new Date(Date.UTC(2026, 11, 15, 11)))).toBe(false);
    expect(isNight(new Date(Date.UTC(2026, 5, 21, 19)))).toBe(false); // 21:00 en juin
  });

  it("Bonjour le matin, Bonsoir le soir", () => {
    expect(greeting(new Date(Date.UTC(2026, 10, 30, 8)))).toBe("Bonjour");
    expect(greeting(new Date(Date.UTC(2026, 10, 30, 17, 40)))).toBe("Bonsoir");
  });
});
