import { describe, expect, it } from "vitest";

import type { Schedule, Series } from "../api/types";
import { clockLabel, nextChange, reached, seriesMin } from "./comfort";

describe("reached", () => {
  it("atteinte à 0,5 °C près", () => {
    expect(reached(18.5, 19)).toBe(true);
    expect(reached(18.4, 19)).toBe(false);
    expect(reached(null, 19)).toBeNull();
  });
});

describe("seriesMin", () => {
  it("minimum des buckets, ignore les vides", () => {
    const p = (min: number | null) => ({ min, avg: min }) as Series["points"][number];
    expect(seriesMin({ points: [p(null), p(4), p(9)] } as Series)).toBe(4);
    expect(seriesMin(undefined)).toBeNull();
  });
});

describe("nextChange", () => {
  const at = Date.parse("2026-11-28T12:00:00Z") / 1000; // samedi 13:00 Paris
  const base = {
    mode: 1,
    override: null,
    next: { at: at + 2 * 3600 + 46 * 60, setpoint: 20 },
  } as unknown as Schedule;
  it("prochain changement le jour même", () => {
    const n = nextChange(base, at * 1000);
    expect(n).toMatchObject({ setpoint: 20, at: "à 15 h 46", in: "dans 2 h 46", dayLabel: null });
  });
  it("absent si le programme n'est pas suivi", () => {
    expect(nextChange({ ...base, mode: 0 }, at * 1000)).toBeNull();
    expect(nextChange(undefined)).toBeNull();
  });
  it("jour nommé quand ce n'est pas aujourd'hui", () => {
    const n = nextChange({ ...base, next: { at: at + 20 * 3600, setpoint: 21 } }, at * 1000);
    expect(n?.dayLabel).toBe("dimanche");
  });
});

describe("clockLabel", () => {
  it("formate l'heure", () => {
    expect(clockLabel(18 * 60)).toBe("18 h");
    expect(clockLabel(18 * 60 + 5)).toBe("18 h 05");
  });
});

import { dhwState } from "./comfort";

describe("dhwState", () => {
  it("priorités", () => {
    expect(dhwState(false, true, 55, 55)).toBe("off");
    expect(dhwState(true, true, 40, 55)).toBe("heating");
    expect(dhwState(true, false, 53, 55)).toBe("ready");
    expect(dhwState(true, false, 52.9, 55)).toBe("below");
    expect(dhwState(null, false, null, 55)).toBeNull();
  });
});

