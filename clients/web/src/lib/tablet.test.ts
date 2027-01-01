import { describe, expect, it } from "vitest";

import type { ConsumptionLane } from "./consumption";
import { consumptionParts } from "./tablet";

const lane = (key: string, kwh: number): ConsumptionLane => ({ key, label: key, color: "--series-1", to: "/", hours: [], unknown: [], kwh });

describe("consumptionParts", () => {
  it("regroupe les prises", () => {
    const parts = consumptionParts([lane("heating", 20), lane("plug_a", 1), lane("plug_b", 0.5)]);
    expect(parts.map((p) => [p.key, p.value])).toEqual([["heating", 20], ["plugs", 1.5]]);
  });
  it("n'invente pas de part sans prise", () => {
    expect(consumptionParts([lane("dhw", 2)]).map((p) => p.key)).toEqual(["dhw"]);
    expect(consumptionParts([])).toEqual([]);
  });
});
