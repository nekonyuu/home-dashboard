import { describe, expect, it } from "vitest";

import type { Equipment, Latest } from "../api/types";
import { applianceFacts, appliancesSentence, applianceSentence, type ApplianceFacts } from "./appliances";

const facts = (kind: string, extra: Partial<ApplianceFacts> = {}): ApplianceFacts => ({
  kind,
  label: kind,
  offline: false,
  phase: "idle",
  ...extra,
});

describe("appliancesSentence", () => {
  it("dit ce qui tourne puis ce qui est au repos", () => {
    expect(
      appliancesSentence([facts("washer", { phase: "running", end: "19:25" }), facts("dishwasher", { phase: "off" }), facts("fridge")]),
    ).toBe("Le lave-linge tourne, fin vers 19:25 ; le lave-vaisselle et le réfrigérateur sont au repos.");
  });

  it("signale une porte ouverte, un départ différé et un appareil hors ligne (jamais « au repos »)", () => {
    expect(
      appliancesSentence([
        facts("washer", { offline: true, phase: "unknown" }),
        facts("dishwasher", { delayedStart: "22:30" }),
        facts("fridge", { doorOpen: true }),
      ]),
    ).toBe("Le lave-vaisselle démarre vers 22:30 ; la porte du réfrigérateur est ouverte ; le lave-linge est hors ligne.");
  });

  it("nomme un appareil inconnu par son nom affiché", () => {
    expect(appliancesSentence([facts("oven", { label: "Four", phase: "done" })])).toBe("L'appareil « Four » a terminé son cycle.");
  });

  it("sans appareil", () => {
    expect(appliancesSentence([])).toBe("Aucun appareil connecté.");
  });
});

describe("applianceSentence", () => {
  it("résume un appareil", () => {
    expect(applianceSentence(facts("washer", { phase: "running", end: "19:25" }), null)).toBe("Le lave-linge tourne, fin vers 19:25.");
    expect(applianceSentence(facts("dishwasher", { phase: "off" }), null)).toBe("Le lave-vaisselle est éteint.");
    expect(applianceSentence(facts("fridge"), null)).toBe("La porte du réfrigérateur est fermée.");
    expect(applianceSentence(facts("washer", { offline: true }), 1000, 1000 + 7200)).toMatch(/^Le lave-linge est hors ligne \(dernier échange/);
  });
});

describe("applianceFacts", () => {
  const eq = (kind: string, available: boolean | null = true): Equipment => ({ id: kind, label: kind, kind, available, first_seen: 0, last_seen: 0, metrics: [] });
  const l = (value: unknown, polled_at = 0): Latest =>
    ({ value, polled_at, equipment: "", metric: "", label: "", unit: null, value_type: "", display: null, at: 0, age_seconds: 0 }) as Latest;

  it("n'a pas d'état pour un appareil hors ligne", () => {
    expect(applianceFacts(eq("washer", false), () => l(2)).phase).toBe("unknown");
  });

  it("donne la phase et la fin d'un cycle en cours", () => {
    const get = (m: string) => (m === "run_state" ? l(2) : m === "remaining_minutes" ? l(30, 0) : undefined);
    const f = applianceFacts(eq("washer"), get);
    expect(f.phase).toBe("running");
    expect(f.end).toMatch(/^\d{2}:\d{2}$/);
  });
});
