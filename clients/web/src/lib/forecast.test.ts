import { describe, expect, it } from "vitest";

import type { ForecastRain } from "../api/types";
import { dayLabel, hasForecastData, levelAt, rainChart, rainHeadline, rainTile } from "./forecast";

const T0 = Date.UTC(2026, 11, 21, 16, 30) / 1000; // 17:30 à Paris
const steps = (levels: number[], duration = 300, start = T0) =>
  levels.map((level, i) => ({ start: start + i * duration, duration, level }));
const rain = (over: Partial<ForecastRain>, levels = [1, 1, 1, 1]): ForecastRain => ({
  state: "dry",
  starts_at: null,
  ends_at: null,
  peak: 1,
  covered_until: T0 + levels.length * 300,
  updated_at: T0 - 300,
  steps: steps(levels),
  ...over,
});

describe("rainHeadline", () => {
  it("dit que le temps est sec jusqu'à la fin de la fenêtre", () => {
    const h = rainHeadline(rain({}), T0);
    expect(h).toEqual({ sentence: "Pas de pluie prévue jusqu'à 17:50", label: "Temps sec", tone: "good" });
  });

  it("annonce la pluie à venir avec son intensité, son délai et son heure", () => {
    const r = rain({ state: "coming", starts_at: T0 + 600, peak: 3 }, [1, 1, 3, 3]);
    const h = rainHeadline(r, T0 + 60);
    expect(h.sentence).toBe("Pluie modérée dans 9 min, vers 17:40");
    expect(h.label).toBe("Pluie à venir");
  });

  it("n'annonce jamais « dans 0 min »", () => {
    const r = rain({ state: "coming", starts_at: T0 + 300, peak: 2 }, [1, 2]);
    expect(rainHeadline(r, T0 + 299).sentence).toContain("dans 1 min");
  });

  it("donne la fin de la pluie en cours, ou « au moins jusqu'à » quand elle dépasse la fenêtre", () => {
    const ending = rain({ state: "raining", ends_at: T0 + 600, peak: 2 }, [2, 2, 1, 1]);
    expect(rainHeadline(ending, T0 + 30).sentence).toBe("Pluie faible en ce moment, jusqu'à 17:40");
    const lasting = rain({ state: "raining", ends_at: null, peak: 4 }, [4, 4, 4, 4]);
    expect(rainHeadline(lasting, T0 + 30).sentence).toBe("Pluie forte en ce moment, au moins jusqu'à 17:50");
  });
});

describe("levelAt", () => {
  it("lit la tranche qui contient l'instant, rien hors des tranches", () => {
    const r = rain({}, [1, 2, 3]);
    expect(levelAt(r, T0 + 310)).toBe(2);
    expect(levelAt(r, T0 + 899)).toBe(3);
    expect(levelAt(r, T0 + 900)).toBeNull();
    expect(levelAt(r, T0 - 1)).toBeNull();
  });
});

describe("rainChart", () => {
  it("place les tranches selon leur vraie durée (5 puis 10 min) et coupe la tranche en cours à maintenant", () => {
    const mixed = [
      ...steps([2, 1], 300, T0),
      ...steps([3, 1], 600, T0 + 600),
    ];
    const r = rain({ covered_until: T0 + 1800, steps: mixed });
    const c = rainChart(r, T0 + 150);
    expect(c).not.toBeNull();
    const span = 1800 - 150;
    expect(c!.bars[0]).toMatchObject({ left: 0, level: 2, height: 34 });
    expect(c!.bars[0].width).toBeCloseTo((150 / span) * 100); // la tranche commencée n'est montrée que dans le futur
    expect(c!.bars[2]).toMatchObject({ level: 3, height: 67 });
    expect(c!.bars[2].width).toBeCloseTo((600 / span) * 100);
    expect(c!.ticks[0]).toEqual({ left: 0, label: "Maintenant" });
    expect(c!.ticks.at(-1)).toMatchObject({ left: 100, label: "18:00" });
  });

  it("laisse un espace vide pour une tranche manquante", () => {
    const r = rain({ covered_until: T0 + 900, steps: [steps([2])[0], { start: T0 + 600, duration: 300, level: 2 }] });
    const c = rainChart(r, T0)!;
    expect(c.bars).toHaveLength(2);
    expect(c.bars[1].left - (c.bars[0].left + c.bars[0].width)).toBeCloseTo(33.33, 1);
  });

  it("n'a pas de graphique quand toutes les tranches sont passées", () => {
    expect(rainChart(rain({}), T0 + 3600)).toBeNull();
  });
});

describe("dayLabel", () => {
  const now = Date.UTC(2026, 11, 21, 16, 30) / 1000;
  it("dit aujourd'hui, demain puis le jour de la semaine", () => {
    expect(dayLabel("2026-12-21", now)).toBe("Aujourd'hui");
    expect(dayLabel("2026-12-22", now)).toBe("Demain");
    expect(dayLabel("2026-12-23", now)).toBe("mercredi 23");
  });
  it("compte le jour à l'heure de Paris, pas en UTC", () => {
    const lateEvening = Date.UTC(2026, 11, 21, 23, 30) / 1000; // 00:30 le 22 à Paris
    expect(dayLabel("2026-12-22", lateEvening)).toBe("Aujourd'hui");
  });
});

describe("hasForecastData", () => {
  it("est faux quand le fournisseur est muet", () => {
    expect(hasForecastData(null)).toBe(false);
    expect(hasForecastData({ place_known: true, rain: null, days: [], days_updated_at: null, hours: [], at_home: false })).toBe(false);
    expect(hasForecastData({ place_known: true, rain: rain({}), days: [], days_updated_at: null, hours: [], at_home: false })).toBe(true);
  });
});

describe("rainTile", () => {
  it("résume les trois états en un mot ou un délai", () => {
    expect(rainTile(rain({}), T0)).toEqual({ value: "Sec", meta: "jusqu'à 17:50", good: true });
    const coming = rain({ state: "coming", starts_at: T0 + 600, peak: 2 }, [1, 1, 2, 2]);
    expect(rainTile(coming, T0)).toEqual({ value: "10 min", meta: "pluie faible vers 17:40", good: false });
    const now = rain({ state: "raining", ends_at: T0 + 300, peak: 3 }, [3, 1, 1, 1]);
    expect(rainTile(now, T0)).toEqual({ value: "En cours", meta: "jusqu'à 17:35", good: false });
  });
});
