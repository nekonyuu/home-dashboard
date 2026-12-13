import type { Assignment, Equipment, Latest } from "../api/types";
import { homeAppliances } from "./home";

/** Prises connectées (Meross) : une prise alimente au plus un appareil, un appareil n'a qu'une prise. */
export const PLUG_KIND = "smart_plug";

/** Appareils auxquels on peut associer une prise (le réfrigérateur reste branché en permanence). */
export const PLUG_APPLIANCE_KINDS = ["washer", "dishwasher"];

export const isPlugKind = (kind: string): boolean => kind === PLUG_KIND;

export function plugsOf(equipment: Equipment[] | undefined): Equipment[] {
  return (equipment ?? []).filter((e) => isPlugKind(e.kind)).sort((a, b) => a.label.localeCompare(b.label, "fr") || a.id.localeCompare(b.id));
}

export function assignableAppliances(equipment: Equipment[] | undefined): Equipment[] {
  return homeAppliances(equipment).filter((e) => PLUG_APPLIANCE_KINDS.includes(e.kind));
}

/** Prise associée à un appareil, ou `undefined`. */
export function plugFor(assignments: Assignment[] | undefined, applianceId: string): string | undefined {
  return assignments?.find((a) => a.appliance_id === applianceId)?.plug_id;
}

/** Appareil alimenté par une prise, ou `undefined`. */
export function applianceFor(assignments: Assignment[] | undefined, plugId: string): string | undefined {
  return assignments?.find((a) => a.plug_id === plugId)?.appliance_id;
}

const watts = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
const tenth = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const kwh = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Puissance en watts : au dixième sous 10 W (veille), entière au-delà. */
export function formatPower(w: number): string {
  return Math.abs(w) < 10 ? tenth.format(w) : watts.format(w);
}

/** Énergie du jour : en Wh sous 1 kWh, sinon en kWh. */
export function formatEnergyDay(wh: number): { value: string; unit: string } {
  return Math.abs(wh) < 1000 ? { value: watts.format(wh), unit: "Wh" } : { value: kwh.format(wh / 1000), unit: "kWh" };
}

const numberOf = (l: Latest | undefined): number | null => (typeof l?.value === "number" ? l.value : null);

/** Puissance et énergie du jour d'une prise ; `null` si la prise est hors ligne ou muette (jamais de valeur périmée). */
export function plugReadings(plug: Equipment, get: (metric: string) => Latest | undefined): { power: number | null; energyDay: number | null } {
  if (plug.available === false) return { power: null, energyDay: null };
  return { power: numberOf(get("power")), energyDay: numberOf(get("energy_day")) };
}

/** Libellé d'une prise dans une liste de choix : son nom et ce qu'elle mesure en direct, pour la reconnaître. */
export function plugChoiceLabel(plug: Equipment, power: number | null): string {
  if (plug.available === false) return `${plug.label} (hors ligne)`;
  return power === null ? plug.label : `${plug.label} · ${formatPower(power)} W`;
}
