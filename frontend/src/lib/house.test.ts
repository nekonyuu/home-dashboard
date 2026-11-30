import { describe, expect, it } from "vitest";

import { houseSummary } from "./house";

describe("houseSummary", () => {
  it("résume confort, PAC, eau chaude et appareils", () => {
    expect(
      houseSummary({
        comfortReached: true,
        heatingOn: true,
        heatingSince: "16:52",
        dhw: "ready",
        running: [{ name: "le lave-linge", end: "19:25" }],
      }),
    ).toBe("La maison est au chaud. La PAC chauffe depuis 16:52, l'eau chaude est prête et le lave-linge termine à 19:25.");
  });

  it("dit que la maison remonte quand elle chauffe sous la consigne", () => {
    expect(houseSummary({ comfortReached: false, heatingOn: true, dhw: null, running: [] })).toBe(
      "La maison remonte en température. La PAC chauffe.",
    );
  });

  it("n'invente rien sans mesure", () => {
    expect(houseSummary({ comfortReached: null, heatingOn: false, dhw: null, running: [] })).toBe(
      "En attente des premières mesures.",
    );
  });
});
