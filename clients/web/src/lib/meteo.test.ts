import { describe, expect, it } from "vitest";

import type { Forecast, ForecastDay, ForecastHour } from "../api/types";
import { isAtHome, liveOutdoor, momentsOf, rainAdvice, targetOf, weekScale, withGaps, windFrom } from "./meteo";
import type { ModuleReading } from "./weather";

const T0 = Date.UTC(2026, 11, 21, 10, 0) / 1000; // 11:00 à Paris
const hour = (i: number, over: Partial<ForecastHour> = {}): ForecastHour => ({
  at: T0 + i * 3600,
  temperature: 8,
  feels_like: 5,
  humidity: 80,
  wind_kmh: 15,
  wind_direction: 225,
  rain_mm: 0,
  span_hours: 1,
  sky: "cloudy",
  description: "Couvert",
  ...over,
});
const forecast = (at_home: boolean) => ({ at_home }) as Forecast;
const coords = { latitude: 48.85, longitude: 2.35 };

describe("lieu affiché", () => {
  it("demande la position, et se rabat sur la maison quand elle est refusée", () => {
    expect(targetOf({ kind: "here" }, { state: "pending" }).waiting).toBe(true);
    expect(targetOf({ kind: "here" }, { state: "ok", coords }).coords).toEqual(coords);
    const refused = targetOf({ kind: "here" }, { state: "failed", reason: "refusée" });
    expect(refused).toEqual({ waiting: false, fallback: "refusée" });
    expect(isAtHome({ kind: "here" }, refused, undefined)).toBe(true);
  });

  it("n'est « chez vous » ailleurs que si le serveur le dit, et jamais pour une autre commune", () => {
    const here = targetOf({ kind: "here" }, { state: "ok", coords });
    expect(isAtHome({ kind: "here" }, here, forecast(true))).toBe(true);
    expect(isAtHome({ kind: "here" }, here, forecast(false))).toBe(false);
    const town = { kind: "town", name: "Rennes", ...coords } as const;
    expect(isAtHome(town, targetOf(town, { state: "pending" }), forecast(true))).toBe(false);
  });
});

describe("mesure en direct", () => {
  const module = (over: Partial<ModuleReading>) => ({ outdoor: true, offline: false, temperature: 7.4, age: 300, ...over }) as ModuleReading;

  it("ne retient qu'une sonde extérieure en ligne et récente", () => {
    expect(liveOutdoor([module({})])?.temperature).toBe(7.4);
    expect(liveOutdoor([module({ outdoor: false })])).toBeNull();
    expect(liveOutdoor([module({ offline: true })])).toBeNull();
    expect(liveOutdoor([module({ age: 46 * 60 })])).toBeNull();
    expect(liveOutdoor([module({ temperature: null })])).toBeNull();
  });
});

describe("heures", () => {
  it("annonce le premier épisode de pluie", () => {
    const hours = [hour(0), hour(1), hour(2, { rain_mm: 0.6 }), hour(3, { rain_mm: 1 }), hour(4)];
    expect(rainAdvice(hours, T0)).toBe("Pluie de 13 h à 15 h : prenez un parapluie.");
    expect(rainAdvice(hours, T0 + 2 * 3600 + 60)).toBe("Pluie jusqu'à 15 h environ : prenez un parapluie.");
  });

  it("n'annonce « sec » que si chaque heure publie son cumul", () => {
    expect(rainAdvice([hour(0), hour(1)], T0)).toBe("Pas de pluie prévue.");
    expect(rainAdvice([hour(0), hour(1, { rain_mm: null })], T0)).toBeNull();
    expect(rainAdvice([], T0)).toBeNull();
  });

  it("marque les heures manquantes", () => {
    expect(withGaps([hour(0), hour(1), hour(3)]).map((h) => h === null)).toEqual([false, false, true, false]);
  });

  it("découpe un jour en moments, vides sans prévision", () => {
    const moments = momentsOf([hour(-2, { temperature: 3 }), hour(4, { temperature: 10 })], "2026-12-21");
    expect(moments.map((m) => m.hour?.temperature ?? null)).toEqual([null, 3, 10, null]);
  });
});

describe("semaine", () => {
  it("donne des bornes communes et la direction du vent", () => {
    const day = (t_min: number | null, t_max: number | null) => ({ t_min, t_max }) as ForecastDay;
    expect(weekScale([day(3, 10), day(null, 12), day(1, null)])).toEqual({ lo: 1, hi: 12 });
    expect(weekScale([day(null, null)])).toBeNull();
    expect(windFrom(225)).toBe("sud-ouest");
    expect(windFrom(null)).toBe("direction variable");
  });
});
