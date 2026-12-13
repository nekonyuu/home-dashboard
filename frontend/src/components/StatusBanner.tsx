import { useEquipment, useHealth, useLatest } from "../api/hooks";
import { formatAge, formatDuration, GAP_CAUSES } from "../lib/format";
import { homeAppliances } from "../lib/home";
import { plugsOf } from "../lib/plugs";
import { weatherModules } from "../lib/weather";
import { freshest } from "../lib/latest";
import { Alert } from "./ui";

export interface SystemProblem {
  tone: "warning" | "critical";
  title: string;
  detail: string;
}

export interface SystemState {
  loading: boolean;
  problem: SystemProblem | null; // null = tout fonctionne
}

/**
 * État de l'installation Atlantic et de la collecte, partagé par le bandeau d'alerte et la pastille de l'accueil :
 * collecte arrêtée ou en retard, équipement injoignable, données anciennes. L'électroménager et la station météo n'alertent jamais.
 */
export function useSystemState(): SystemState {
  const health = useHealth();
  const latest = useLatest();
  const equipment = useEquipment();

  if (health.isError) {
    return {
      loading: false,
      problem: { tone: "critical", title: "Serveur du dashboard injoignable.", detail: "Les valeurs affichées peuvent être anciennes." },
    };
  }
  const h = health.data;
  if (!h) return { loading: true, problem: null };

  if (h.poller.stopped_reason === "credentials") {
    return {
      loading: false,
      problem: {
        tone: "critical",
        title: "Collecte arrêtée : identifiants Cozytouch refusés.",
        detail: "Corrigez le fichier .env puis redémarrez le conteneur.",
      },
    };
  }
  const ongoing = h.recent_gaps.find((g) => g.ongoing);
  if (h.poller.stale || ongoing) {
    const since = h.poller.last_success;
    return {
      loading: false,
      problem: {
        tone: "warning",
        title: "Cloud Atlantic indisponible.",
        detail:
          (since ? `Dernière collecte réussie ${formatAge(Date.now() / 1000 - since)}` : "Aucune collecte réussie") +
          (ongoing
            ? ` · ${(GAP_CAUSES[ongoing.cause] ?? ongoing.cause).toLowerCase()} depuis ${formatDuration(ongoing.duration_seconds)}`
            : "") +
          ". La collecte reprendra automatiquement.",
      },
    };
  }
  // Un lave-linge éteint, une sonde météo ou une prise muette n'est pas une panne : seul l'équipement Atlantic alerte.
  const home = new Set(
    [...homeAppliances(equipment.data), ...weatherModules(equipment.data), ...plugsOf(equipment.data)].map((e) => e.id),
  );
  const off = h.equipment.filter((e) => e.available === false && !home.has(e.id));
  if (off.length) {
    return {
      loading: false,
      problem: { tone: "warning", title: "Équipement injoignable :", detail: `${off.map((e) => e.id).join(", ")}.` },
    };
  }
  const age = freshest(latest.data);
  if (age !== null && age > 6 * 3600) {
    return {
      loading: false,
      problem: { tone: "warning", title: "Données anciennes :", detail: `aucune valeur nouvelle depuis ${formatDuration(age)}.` },
    };
  }
  return { loading: false, problem: null };
}

/** Bandeau d'état global, affiché seulement en cas de problème. */
export function StatusBanner() {
  const { problem } = useSystemState();
  if (!problem) return null;
  return (
    <Alert tone={problem.tone} title={problem.title}>
      {problem.detail}
    </Alert>
  );
}
