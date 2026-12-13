import { describe, expect, it } from "vitest";

import type { EnergyDay, Equipment, PlugEnergyDay } from "../api/types";
import { atlanticPrices, formatPrice, parsePrice, plugName, plugRows, plugTotals } from "./plugEnergy";

const day = (d: string, kwh: number, off: number | null, peak: number | null, un = 0, plug = "p1"): PlugEnergyDay => ({
  plug_id: plug,
  day: d,
  kwh,
  off_peak_kwh: off,
  peak_kwh: peak,
  unassigned_kwh: un,
});
const prices = { off_peak: 0.2, peak: 0.3 };

describe("coût des prises", () => {
  it("chiffre l'énergie placée en heures creuses et pleines", () => {
    const t = plugTotals([day("2026-12-01", 1.5, 1, 0.5)], prices);
    expect(t.cost).toBeCloseTo(0.2 + 0.15);
    expect(t.uncostedKwh).toBe(0);
  });

  it("ne chiffre pas l'énergie non répartie, elle est comptée à part", () => {
    const t = plugTotals([day("2026-12-01", 2, 0.5, 0.5, 1), day("2026-12-02", 1, 0, 0, 1)], prices);
    expect(t.kwh).toBe(3);
    expect(t.costedKwh).toBe(1);
    expect(t.uncostedKwh).toBe(2);
    expect(t.cost).toBeCloseTo(0.25);
  });

  it("sans prix nécessaire, pas de coût (jamais de prix inventé)", () => {
    expect(plugTotals([day("2026-12-01", 1, 0.5, 0.5)], { off_peak: 0.2, peak: null }).cost).toBeNull();
    expect(plugTotals([day("2026-12-01", 1, 1, 0)], { off_peak: 0.2, peak: null }).cost).toBeCloseTo(0.2);
    expect(plugTotals([day("2026-12-01", 1, 1, 0)], undefined).cost).toBeNull();
  });

  it("sans plages d'heures creuses, tout est non chiffré", () => {
    const t = plugTotals([day("2026-12-01", 1, null, null)], prices);
    expect(t.cost).toBeNull();
    expect(t.uncostedKwh).toBe(1);
  });

  it("filtre la période et la prise, et compte les jours distincts", () => {
    const rows = [day("2026-11-30", 1, 1, 0), day("2026-12-01", 1, 1, 0), day("2026-12-01", 2, 2, 0, 0, "p2"), day("2026-12-02", 1, 1, 0)];
    expect(plugRows(rows, "2026-12-01", "2026-12-02").length).toBe(3);
    expect(plugRows(rows, "2026-12-01", "2026-12-02", "p2").length).toBe(1);
    expect(plugTotals(plugRows(rows, "2026-12-01", "2026-12-02"), prices).days).toBe(2);
  });
});

describe("prix et noms", () => {
  const eq = (id: string, label: string): Equipment => ({ id, label, kind: "x", available: true, first_seen: 0, last_seen: 0, metrics: [] });

  it("retrouve les prix d'Atlantic par tarif", () => {
    const d = (tariff: EnergyDay["tariff"], kwh: number, cost: number | null): EnergyDay => ({ day: "2026-12-01", category: 1, tariff, kwh, cost });
    expect(atlanticPrices([d("off_peak", 10, 2), d("off_peak", 10, 2), d("peak", 4, 1.2), d("peak", 5, null), d("unknown", 1, 1)])).toEqual({
      off_peak: 0.2,
      peak: 0.3,
    });
    expect(atlanticPrices([])).toEqual({ off_peak: null, peak: null });
  });

  it("lit une saisie à la française", () => {
    expect(parsePrice("0,2516")).toBe(0.2516);
    expect(parsePrice(" 0.25 ")).toBe(0.25);
    expect(parsePrice("")).toBeNull();
    for (const bad of ["abc", "0", "-1", "10", "1,2,3"]) expect(parsePrice(bad)).toBeUndefined();
    expect(formatPrice(0.2516)).toBe("0,2516");
  });

  it("nomme la prise d'après l'appareil qu'elle alimente", () => {
    const all = [eq("washer", "Lave-linge"), eq("plug", "Prise 1")];
    expect(plugName(all[1], all, [{ plug_id: "plug", appliance_id: "washer" }])).toBe("Lave-linge");
    expect(plugName(all[1], all, [])).toBe("Prise 1");
  });
});
