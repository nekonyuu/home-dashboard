import { type ConsumptionLane } from "./consumption";

/** Parts de la tuile Électricité : chauffage, eau chaude, et toutes les prises ensemble (la tuile est petite). */
export function consumptionParts(lanes: ConsumptionLane[]): { key: string; label: string; color: string; value: number }[] {
  const pac = lanes.filter((l) => l.key === "heating" || l.key === "dhw").map((l) => ({ key: l.key, label: l.label, color: l.color, value: l.kwh }));
  const plugs = lanes.filter((l) => l.key !== "heating" && l.key !== "dhw").reduce((a, l) => a + l.kwh, 0);
  return plugs > 0 ? [...pac, { key: "plugs", label: "Prises", color: "--series-5", value: plugs }] : pac;
}
