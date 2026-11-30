import type { Equipment, Latest } from "../api/types";
import { formatAge } from "./format";
import { cyclePhase, type CyclePhase, delayedStartMinutes, delayReadAt, formatEndTime, num, RESERVED } from "./home";
import { APPLIANCE_NAME } from "./house";

/** Ce qu'une phrase de résumé doit savoir d'un appareil (dérivé des dernières valeurs, rien d'inventé). */
export interface ApplianceFacts {
  kind: string;
  label: string;
  offline: boolean;
  phase: CyclePhase;
  /** Fin estimée « 19:25 » d'un cycle en cours. */
  end?: string | null;
  /** Démarrage estimé « 22:30 » d'un départ différé. */
  delayedStart?: string | null;
  doorOpen?: boolean;
}

const NAMES: Record<string, string> = { ...APPLIANCE_NAME, fridge: "le réfrigérateur" };

/** Nom d'un appareil dans une phrase, d'après son type ; à défaut, son nom affiché entre guillemets. */
export function applianceName(f: Pick<ApplianceFacts, "kind" | "label">): string {
  return NAMES[f.kind] ?? `l'appareil « ${f.label} »`;
}

type Get = (metric: string) => Latest | undefined;

/** Faits d'un appareil d'après ses dernières valeurs. Un appareil hors ligne n'a pas d'état (dernier état non fiable). */
export function applianceFacts(e: Equipment, get: Get): ApplianceFacts {
  const base = { kind: e.kind, label: e.label, offline: e.available === false };
  if (base.offline) return { ...base, phase: "unknown" };
  if (e.kind === "fridge") return { ...base, phase: "idle", doorOpen: get("door_open")?.value === true };
  const state = get("run_state");
  const phase = cyclePhase(state?.value);
  const remaining = get("remaining_minutes");
  const end = phase === "running" && num(remaining) !== null && remaining ? formatEndTime(remaining.polled_at, num(remaining) as number) : null;
  let delayedStart: string | null = null;
  if (state?.value === RESERVED) {
    const wait = delayedStartMinutes(get, num(get("total_minutes")));
    if (wait !== null) delayedStart = formatEndTime(delayReadAt(get) ?? state.polled_at, wait);
  }
  return { ...base, phase, end, delayedStart };
}

const list = new Intl.ListFormat("fr-FR", { style: "long", type: "conjunction" });
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Ce que l'appareil fait de notable, ou null s'il est au repos. */
function activity(f: ApplianceFacts): string | null {
  const name = applianceName(f);
  if (f.kind === "fridge") return f.doorOpen ? `la porte du réfrigérateur est ouverte` : null;
  if (f.delayedStart) return `${name} démarre vers ${f.delayedStart}`;
  switch (f.phase) {
    case "running":
      return f.end ? `${name} tourne, fin vers ${f.end}` : `${name} tourne`;
    case "paused":
      return `${name} est en pause`;
    case "done":
      return `${name} a terminé son cycle`;
    case "error":
      return `${name} signale une erreur`;
    default:
      return null;
  }
}

/**
 * Résumé des appareils : « Le lave-linge tourne, fin vers 19:25 ; le lave-vaisselle et le réfrigérateur sont au
 * repos. » Les appareils hors ligne sont dits hors ligne, jamais au repos (leur état est inconnu).
 */
export function appliancesSentence(items: ApplianceFacts[]): string {
  if (items.length === 0) return "Aucun appareil connecté.";
  const parts: string[] = [];
  const active = items.filter((f) => !f.offline).map(activity).filter((a): a is string => a !== null);
  parts.push(...active);
  const resting = items.filter((f) => !f.offline && activity(f) === null).map(applianceName);
  if (resting.length) parts.push(`${list.format(resting)} ${resting.length > 1 ? "sont" : "est"} au repos`);
  const offline = items.filter((f) => f.offline).map(applianceName);
  if (offline.length) parts.push(`${list.format(offline)} ${offline.length > 1 ? "sont" : "est"} hors ligne`);
  return `${capitalize(parts.join(" ; "))}.`;
}

/** Phrase de tête d'un appareil : son état, puis la fin ou le démarrage estimés. */
export function applianceSentence(f: ApplianceFacts, lastSeen: number | null, nowS = Date.now() / 1000): string {
  const name = capitalize(applianceName(f));
  if (f.offline) return `${name} est hors ligne${lastSeen ? ` (dernier échange ${formatAge(nowS - lastSeen)})` : ""}.`;
  const a = activity(f);
  if (a) return `${capitalize(a)}.`;
  if (f.kind === "fridge") return "La porte du réfrigérateur est fermée.";
  return f.phase === "off" ? `${name} est éteint.` : `${name} est au repos.`;
}
