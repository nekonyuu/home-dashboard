import { describe, expect, it } from "vitest";

import type { Equipment, Latest } from "../api/types";
import { airLevel, humidityLevel, type ModuleReading, moduleColors, readModule, splitModules, weatherModules, weatherSentence, worstAir } from "./weather";

const eq = (id: string, kind: string, first: number | null, label = id, available: boolean | null = true): Equipment => ({
  id,
  label,
  kind,
  available,
  first_seen: first,
  last_seen: first,
  metrics: [],
});

const mod = (extra: Partial<ModuleReading>): ModuleReading => ({
  id: "m",
  label: "Salon",
  outdoor: false,
  offline: false,
  temperature: 20,
  humidity: 50,
  co2: 500,
  noise: null,
  pressure: null,
  battery: null,
  age: 60,
  ...extra,
});

describe("weatherModules", () => {
  it("ne garde que les modules de la station, dans l'ordre de découverte", () => {
    const all = [eq("b", "weather_indoor", 200), eq("pac", "heat_pump", 1), eq("a", "weather_outdoor", 100), eq("c", "weather_indoor", 100)];
    expect(weatherModules(all).map((e) => e.id)).toEqual(["a", "c", "b"]);
  });

  it("une sonde ajoutée plus tard garde les couleurs des autres, même si son id est plus petit", () => {
    const before = weatherModules([eq("m2", "weather_indoor", 100), eq("m3", "weather_outdoor", 100)]);
    const after = weatherModules([eq("m2", "weather_indoor", 100), eq("m3", "weather_outdoor", 100), eq("m1", "weather_indoor", 900)]);
    const [c1, c2] = [moduleColors(before), moduleColors(after)];
    for (const id of ["m2", "m3"]) expect(c2.get(id)).toBe(c1.get(id));
    expect(c2.get("m1")).not.toBe(c2.get("m2"));
  });

  it("sépare intérieur et extérieur", () => {
    const { indoor, outdoor } = splitModules([eq("a", "weather_indoor", 1), eq("b", "weather_outdoor", 1)]);
    expect([indoor.length, outdoor.length]).toEqual([1, 1]);
  });
});

describe("qualité de l'air et humidité", () => {
  it("seuils de CO₂", () => {
    expect([airLevel(450), airLevel(800), airLevel(801), airLevel(1500), airLevel(1501), airLevel(null)]).toEqual([
      "good",
      "good",
      "fair",
      "fair",
      "poor",
      null,
    ]);
  });
  it("le pire niveau l'emporte, les inconnus sont ignorés", () => {
    expect(worstAir(["good", null, "poor", "fair"])).toBe("poor");
    expect(worstAir([null])).toBeNull();
  });
  it("confort hygrométrique", () => {
    expect([humidityLevel(35), humidityLevel(40), humidityLevel(60), humidityLevel(61), humidityLevel(null)]).toEqual(["dry", "ok", "ok", "humid", null]);
  });
});

describe("readModule", () => {
  it("lit les dernières valeurs d'un module et l'âge de la plus récente", () => {
    const row = (metric: string, v: number, age: number) => [`m/${metric}`, { equipment: "m", metric, value: v, age_seconds: age } as Latest] as const;
    const index = new Map([row("temperature", 20.4, 300), row("co2", 640, 120), row("battery", 40, 9000)]);
    const r = readModule(eq("m", "weather_indoor", 1, "Salon"), index);
    expect(r).toMatchObject({ temperature: 20.4, co2: 640, battery: 40, humidity: null, age: 120, offline: false, outdoor: false });
  });
});

describe("weatherSentence", () => {
  it("dehors, étendue intérieure et air sain", () => {
    const s = weatherSentence([
      mod({ id: "o", label: "Jardin", outdoor: true, temperature: 6.5, co2: null }),
      mod({ id: "a", label: "Salon", temperature: 20.4 }),
      mod({ id: "b", label: "Chambre", temperature: 18.6 }),
    ]);
    expect(s).toBe("Il fait 6,5° dehors. Entre 18,6° (Chambre) et 20,4° (Salon) à l'intérieur. L'air est sain partout.");
  });

  it("nomme les pièces à aérer", () => {
    const s = weatherSentence([mod({ label: "Salon", co2: 700 }), mod({ id: "b", label: "Chambre", co2: 1300 }), mod({ id: "c", label: "Bureau", co2: 1700 })]);
    expect(s).toContain("À aérer : Chambre et Bureau.");
  });

  it("une seule pièce, ou des températures égales", () => {
    expect(weatherSentence([mod({ temperature: 20 })])).toBe("Salon : 20°. L'air est sain partout.");
    expect(weatherSentence([mod({}), mod({ id: "b", label: "Bureau" })])).toContain("20° dans toutes les pièces.");
  });

  it("un module hors ligne est dit hors ligne et n'entre pas dans les chiffres", () => {
    const s = weatherSentence([mod({ label: "Salon" }), mod({ id: "b", label: "Jardin", outdoor: true, offline: true, temperature: -3 })]);
    expect(s).not.toContain("dehors");
    expect(s).toContain("Jardin est hors ligne.");
  });

  it("sans mesure", () => {
    expect(weatherSentence([])).toBe("En attente des premières mesures de la station.");
  });
});
