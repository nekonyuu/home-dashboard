import { describe, expect, it } from "vitest";

import type { Point, Series } from "../api/types";
import { cycleSegments, dayAxis, mergedGaps, parisDay, seriesRuns, stateSegments, subtractGaps } from "./timeline";

const pt = (start: number, last: number | null, samples = 1): Point => ({
  start,
  end: start + 300,
  avg: last,
  min: last,
  max: last,
  last,
  samples,
  covered_seconds: 300,
  delta: null,
  delta_spans_gap: false,
});

describe("dayAxis", () => {
  it("borne la journée de Paris et gradue toutes les 6 h", () => {
    const a = dayAxis("2026-11-30");
    expect(a.from).toBe(Date.UTC(2026, 10, 29, 23) / 1000);
    expect(a.to - a.from).toBe(86_400);
    expect(a.ticks.map((t) => t.label)).toEqual(["0 h", "6 h", "12 h", "18 h", "24 h"]);
  });

  it("gère la journée de 23 h du passage à l'heure d'été", () => {
    const a = dayAxis("2026-03-29");
    expect(a.to - a.from).toBe(23 * 3600);
  });

  it("parisDay suit l'heure de Paris, pas l'UTC", () => {
    expect(parisDay(Date.UTC(2026, 10, 29, 23, 30))).toBe("2026-11-30");
  });
});

describe("stateSegments", () => {
  const on = (v: number) => v > 0.5;

  it("tient l'état jusqu'au changement suivant et tronque à la fenêtre", () => {
    const points = [pt(0, 1), pt(1000, 0), pt(2000, 1)];
    expect(stateSegments(points, [], 500, 3000, on)).toEqual([
      { start: 500, end: 1000 },
      { start: 2000, end: 3000 },
    ]);
  });

  it("ignore les buckets vides et fusionne deux « marche » consécutifs", () => {
    const points = [pt(0, 1), pt(300, null, 0), pt(600, 1), pt(900, 0)];
    expect(stateSegments(points, [], 0, 2000, on)).toEqual([{ start: 0, end: 900 }]);
  });

  it("retire les trous de collecte : l'état y est inconnu", () => {
    expect(stateSegments([pt(0, 1)], [{ start: 100, end: 200 }], 0, 300, on)).toEqual([
      { start: 0, end: 100 },
      { start: 200, end: 300 },
    ]);
  });

  it("ne dessine rien avant le premier point connu", () => {
    expect(stateSegments([pt(1000, 1)], [], 0, 2000, on)).toEqual([{ start: 1000, end: 2000 }]);
  });
});

describe("subtractGaps / mergedGaps", () => {
  it("coupe un segment autour d'un trou", () => {
    expect(subtractGaps([{ start: 0, end: 10 }], [{ start: 3, end: 5 }])).toEqual([
      { start: 0, end: 3 },
      { start: 5, end: 10 },
    ]);
  });

  it("fusionne les trous qui se chevauchent", () => {
    const s = (gaps: [number, number][]) =>
      ({ gaps: gaps.map(([start, end]) => ({ start, end })) }) as unknown as Series;
    expect(mergedGaps([s([[0, 10]]), s([[5, 20], [30, 40]])], 0, 35)).toEqual([
      { start: 0, end: 20 },
      { start: 30, end: 35 },
    ]);
  });
});

describe("cycleSegments", () => {
  it("arrête une chauffe en cours à maintenant", () => {
    const c = { start: 100, end: null, duration_seconds: null, ongoing: true, start_temperature: null, end_temperature: null, energy_wh: null };
    expect(cycleSegments([c], 0, 400)).toEqual([{ start: 100, end: 400 }]);
  });
});

describe("seriesRuns", () => {
  it("coupe la courbe sur un bucket vide et sur un trou, sans interpoler", () => {
    const series = {
      points: [pt(0, 20), pt(300, 21), pt(600, null, 0), pt(900, 22), pt(3000, 23)],
      gaps: [{ start: 1300, end: 2900 }],
    } as unknown as Series;
    expect(seriesRuns(series)).toEqual([
      [
        [150, 20],
        [450, 21],
      ],
      [[1050, 22]],
      [[3150, 23]],
    ]);
  });
});
