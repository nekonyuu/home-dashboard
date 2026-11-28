import { describe, expect, it } from "vitest";

import type { Cycle } from "../api/types";
import { cycleBands, offPeakBands, parisEpoch } from "./bands";

const iso = (s: number) => new Date(s * 1000).toISOString();

describe("parisEpoch", () => {
  it("hiver : UTC+1", () => {
    expect(iso(parisEpoch("2026-11-28", 0))).toBe("2026-11-27T23:00:00.000Z");
  });
  it("été : UTC+2", () => {
    expect(iso(parisEpoch("2026-07-01", 90))).toBe("2026-06-30T23:30:00.000Z");
  });
});

describe("offPeakBands", () => {
  it("plages simples", () => {
    const b = offPeakBands(["01:38-06:38", "14:08-17:08"], "2026-11-28");
    expect(b).toHaveLength(2);
    expect(iso(b[0].start)).toBe("2026-11-28T00:38:00.000Z");
    expect(iso(b[0].end)).toBe("2026-11-28T05:38:00.000Z");
    expect(iso(b[1].start)).toBe("2026-11-28T13:08:00.000Z");
  });
  it("plage passant minuit : bornée à la journée, report de la veille", () => {
    const b = offPeakBands(["22:00-06:00"], "2026-11-28");
    expect(b).toHaveLength(2);
    expect(iso(b[0].start)).toBe("2026-11-27T23:00:00.000Z"); // 00:00 locale
    expect(iso(b[0].end)).toBe("2026-11-28T05:00:00.000Z");
    expect(iso(b[1].start)).toBe("2026-11-28T21:00:00.000Z");
    expect(iso(b[1].end)).toBe("2026-11-28T23:00:00.000Z"); // 24:00 locale
  });
  it("changement d'heure (fin octobre) : la journée dure 25 h", () => {
    const b = offPeakBands(["01:00-06:00"], "2026-10-25");
    expect(iso(b[0].start)).toBe("2026-10-24T23:00:00.000Z"); // encore UTC+2
    expect(iso(b[0].end)).toBe("2026-10-25T05:00:00.000Z"); // UTC+1
    expect((b[0].end - b[0].start) / 3600).toBe(6);
  });
  it("ignore les plages invalides", () => {
    expect(offPeakBands(["n'importe quoi", "10:00-10:00"], "2026-11-28")).toEqual([]);
  });
});

describe("cycleBands", () => {
  const c = (over: Partial<Cycle>): Cycle => ({
    start: 100,
    end: 400,
    duration_seconds: 300,
    ongoing: false,
    start_temperature: 45,
    end_temperature: 55,
    energy_wh: null,
    ...over,
  });
  it("un cycle en cours finit à maintenant", () => {
    expect(cycleBands([c({}), c({ start: 1000, end: null, ongoing: true })], 1500)).toEqual([
      { start: 100, end: 400, label: "Chauffe" },
      { start: 1000, end: 1500, label: "Chauffe" },
    ]);
  });
});
