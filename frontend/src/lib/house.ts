import type { DhwState } from "./comfort";

export interface HouseFacts {
  /** Consigne de la pièce atteinte (null : inconnu). */
  comfortReached: boolean | null;
  heatingOn: boolean;
  /** Début de la chauffe en cours, déjà formaté (« 16:52 »), si connu. */
  heatingSince?: string | null;
  dhw: DhwState;
  /** Appareils en cycle : nom avec article (« le lave-linge ») et heure de fin éventuelle. */
  running: { name: string; end?: string | null }[];
}

const list = new Intl.ListFormat("fr-FR", { style: "long", type: "conjunction" });

const DHW: Record<Exclude<DhwState, null>, string> = {
  ready: "l'eau chaude est prête",
  heating: "l'eau chaude chauffe",
  below: "l'eau chaude est sous sa consigne",
  off: "l'eau chaude est désactivée",
};

/** Nom d'un appareil dans une phrase, d'après son type (jamais d'après le nom personnalisé). */
export const APPLIANCE_NAME: Record<string, string> = {
  washer: "le lave-linge",
  dishwasher: "le lave-vaisselle",
};

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Résumé de la maison en une ou deux phrases (« La maison est au chaud. La PAC chauffe depuis 16:52… »). */
export function houseSummary(f: HouseFacts): string {
  const sentences: string[] = [];
  if (f.comfortReached === true) sentences.push("La maison est au chaud.");
  else if (f.comfortReached === false) sentences.push(f.heatingOn ? "La maison remonte en température." : "La maison est sous sa consigne.");
  const clauses: string[] = [];
  if (f.heatingOn) clauses.push(f.heatingSince ? `la PAC chauffe depuis ${f.heatingSince}` : "la PAC chauffe");
  if (f.dhw) clauses.push(DHW[f.dhw]);
  for (const a of f.running) clauses.push(a.end ? `${a.name} termine à ${a.end}` : `${a.name} tourne`);
  if (clauses.length) sentences.push(`${capitalize(list.format(clauses))}.`);
  return sentences.join(" ") || "En attente des premières mesures.";
}
