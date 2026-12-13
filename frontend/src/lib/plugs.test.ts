import { describe, expect, it } from "vitest";

import type { Assignment, Equipment, Latest } from "../api/types";
import {
  applianceFor,
  assignableAppliances,
  formatEnergyDay,
  formatPower,
  isPlugKind,
  plugChoiceLabel,
  plugFor,
  plugReadings,
  plugsOf,
} from "./plugs";

const eq = (id: string, kind: string, label = id, available: boolean | null = true): Equipment => ({
  id,
  label,
  kind,
  available,
  first_seen: 0,
  last_seen: 0,
  metrics: [],
});
const latest = (metric: string, value: Latest["value"]): Latest => ({ equipment: "p", metric, value, unit: null, display: null, age_seconds: 0 }) as Latest;

describe("prises et appareils", () => {
  const all = [eq("plug_b", "smart_plug", "Prise B"), eq("washer", "washer"), eq("fridge", "fridge"), eq("plug_a", "smart_plug", "Prise A"), eq("dish", "dishwasher"), eq("dhw", "dhw")];

  it("ne retient que les prises, triées par nom", () => {
    expect(plugsOf(all).map((p) => p.id)).toEqual(["plug_a", "plug_b"]);
    expect(isPlugKind("smart_plug") && !isPlugKind("washer")).toBe(true);
    expect(plugsOf(undefined)).toEqual([]);
  });

  it("n'associe qu'un lave-linge ou un lave-vaisselle, jamais le réfrigérateur", () => {
    expect(assignableAppliances(all).map((a) => a.id)).toEqual(["washer", "dish"]);
  });

  it("retrouve l'association dans les deux sens", () => {
    const a: Assignment[] = [{ plug_id: "plug_a", appliance_id: "washer" }];
    expect(plugFor(a, "washer")).toBe("plug_a");
    expect(plugFor(a, "dish")).toBeUndefined();
    expect(applianceFor(a, "plug_a")).toBe("washer");
    expect(applianceFor(undefined, "plug_a")).toBeUndefined();
  });
});

describe("formats", () => {
  it("affiche la veille au dixième et le reste en watts entiers", () => {
    expect(formatPower(0.5)).toBe("0,5");
    expect(formatPower(9.005)).toBe("9,0");
    expect(formatPower(1850.4)).toBe("1 850");
  });

  it("passe en kWh à partir de 1 kWh", () => {
    expect(formatEnergyDay(4)).toEqual({ value: "4", unit: "Wh" });
    expect(formatEnergyDay(999)).toEqual({ value: "999", unit: "Wh" });
    expect(formatEnergyDay(1250)).toEqual({ value: "1,25", unit: "kWh" });
  });
});

describe("lectures d'une prise", () => {
  const get = (m: string) => ({ power: latest("power", 12), energy_day: latest("energy_day", 340) })[m as "power"];

  it("lit puissance et énergie du jour", () => {
    expect(plugReadings(eq("p", "smart_plug"), get)).toEqual({ power: 12, energyDay: 340 });
  });

  it("n'affiche rien d'une prise hors ligne : pas de dernière valeur trompeuse", () => {
    expect(plugReadings(eq("p", "smart_plug", "p", false), get)).toEqual({ power: null, energyDay: null });
  });

  it("ignore une valeur qui n'est pas un nombre", () => {
    expect(plugReadings(eq("p", "smart_plug"), () => latest("power", "x"))).toEqual({ power: null, energyDay: null });
  });

  it("aide à reconnaître la prise par sa puissance en direct", () => {
    expect(plugChoiceLabel(eq("p", "smart_plug", "Prise 1"), 1850)).toBe("Prise 1 · 1 850 W");
    expect(plugChoiceLabel(eq("p", "smart_plug", "Prise 1"), null)).toBe("Prise 1");
    expect(plugChoiceLabel(eq("p", "smart_plug", "Prise 1", false), 5)).toBe("Prise 1 (hors ligne)");
  });
});
