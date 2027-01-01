import type { DhwState, NextChange } from "./comfort";
import { formatNumber } from "./format";

// espace insécable avant l'unité : « 21 °C » ne se coupe pas en fin de ligne
const c = (v: number) => formatNumber(v, "°C").replace(" °C", "\u00a0°C");

export interface HeatingFacts {
  room: number | null;
  setpoint: number | null;
  /** Consigne atteinte (null : inconnu). */
  reached: boolean | null;
  heatingOn: boolean;
  next: NextChange | null;
}

/** Phrase de tête de la page Chauffage (« Il fait 20,4 °C, la consigne de 20 °C est atteinte. Passage à… »). */
export function heatingSentence(f: HeatingFacts): string {
  if (f.room === null) return "En attente des premières mesures du thermostat.";
  let s = `Il fait ${c(f.room)}`;
  if (f.setpoint !== null && f.reached === true) s += `, la consigne de ${c(f.setpoint)} est atteinte`;
  else if (f.setpoint !== null && f.reached === false)
    s += f.heatingOn ? `, la PAC chauffe pour atteindre ${c(f.setpoint)}` : `, sous la consigne de ${c(f.setpoint)}`;
  else if (f.heatingOn) s += ", la PAC chauffe";
  s += ".";
  if (f.next) s += ` Passage à ${c(f.next.setpoint)} ${f.next.dayLabel ? `${f.next.dayLabel} ` : ""}${f.next.at}.`;
  return s;
}

export interface DhwFacts {
  temp: number | null;
  setpoint: number | null;
  state: DhwState;
  /** Début de la chauffe en cours, déjà formaté (« 14:06 »). */
  heatingSince?: string | null;
  /** Nombre de chauffes sur 7 jours (null : pas encore chargé). */
  weekCount: number | null;
}

/** Phrase de tête de la page Eau chaude. */
export function dhwSentence(f: DhwFacts): string {
  const parts: string[] = [];
  if (f.state === "off") parts.push("L'eau chaude est désactivée.");
  else if (f.temp === null) parts.push("En attente des premières mesures du ballon.");
  else if (f.state === "heating")
    parts.push(`Le ballon chauffe${f.heatingSince ? ` depuis ${f.heatingSince}` : ""} : ${c(f.temp)}${f.setpoint !== null ? ` pour ${c(f.setpoint)}` : ""}.`);
  else if (f.state === "ready") parts.push(`Le ballon est prêt : ${c(f.temp)}${f.setpoint !== null ? ` pour une consigne de ${c(f.setpoint)}` : ""}.`);
  else if (f.state === "below") parts.push(`Le ballon est à ${c(f.temp)}, sous sa consigne de ${c(f.setpoint as number)}.`);
  else parts.push(`Le ballon est à ${c(f.temp)}.`);
  if (f.weekCount !== null && f.state !== "off")
    parts.push(f.weekCount === 0 ? "Aucune chauffe sur 7 jours." : `${f.weekCount} chauffe${f.weekCount > 1 ? "s" : ""} sur 7 jours.`);
  return parts.join(" ");
}
