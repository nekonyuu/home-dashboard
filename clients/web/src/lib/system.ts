import { formatAge } from "./format";

/** Phrase de tête de la page Système : le problème signalé par `useSystemState`, sinon l'âge de la dernière collecte. */
export function systemSentence(
  problem: { title: string; detail: string } | null,
  lastSuccess: number | null,
  nowS = Date.now() / 1000,
): string {
  if (problem) return `${problem.title} ${problem.detail}`.trim();
  if (lastSuccess === null) return "En attente de la première collecte.";
  return `Tout fonctionne. Dernière collecte ${formatAge(nowS - lastSuccess)}.`;
}

/** Phrase de tête de l'historique : nombre de mesures affichées, période et interruptions de collecte. */
export function historySentence(measures: number, period: string, gaps: number): string {
  const m = measures === 0 ? "Aucune mesure sélectionnée" : `${measures} mesure${measures > 1 ? "s" : ""} sur ${period}`;
  const g =
    measures === 0
      ? ""
      : gaps === 0
        ? " Aucune interruption de collecte."
        : ` ${gaps} interruption${gaps > 1 ? "s" : ""} de collecte, laissée${gaps > 1 ? "s" : ""} en blanc.`;
  return `${m}.${g}`;
}
