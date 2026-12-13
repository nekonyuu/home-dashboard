import type { NotificationRule, NotificationSettings } from "../api/types";

/** Les règles dans l'ordre d'affichage, avec ce qu'elles surveillent (seuils identiques à ceux du serveur). */
export const NOTIFICATION_RULES: { key: NotificationRule; label: string; hint: string }[] = [
  { key: "collection", label: "Collecte en panne", hint: "Aucun relevé depuis 30 min, ou identifiants Atlantic refusés." },
  { key: "dhw", label: "Eau chaude", hint: "Ballon sous 40 °C depuis plus d'une heure, ou aucune chauffe depuis 48 h." },
  { key: "pressure", label: "Pression du circuit", hint: "Pression d'eau du circuit de chauffage sous 0,8 bar." },
  { key: "appliance", label: "Fin de cycle des appareils", hint: "Lave-linge et lave-vaisselle terminés." },
  { key: "co2", label: "Air confiné", hint: "CO₂ au-dessus de 1 500 ppm depuis 15 minutes, pièce par pièce." },
];

const TOPIC = /^[A-Za-z0-9_-]{1,64}$/;

/** Sujet ntfy valide : lettres, chiffres, tirets, 64 caractères au plus. */
export const isValidTopic = (topic: string) => TOPIC.test(topic.trim());

/** Adresse http(s) avec un hôte, sans paramètre (comme le serveur l'exige). */
export function isValidUrl(url: string): boolean {
  try {
    const u = new URL(url.trim());
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname !== "" && u.search === "" && u.hash === "";
  } catch {
    return false;
  }
}

/** Sujet aléatoire difficile à deviner : sur un serveur ouvert, le sujet tient lieu de mot de passe. */
export function suggestTopic(bytes: Uint8Array = crypto.getRandomValues(new Uint8Array(6))): string {
  return "maison-" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Adresse du serveur ntfy telle que le téléphone la voit : même hôte que cette page, port publié par le compose. */
export function phoneServerUrl(location: { protocol: string; hostname: string }): string {
  return `${location.protocol === "https:" ? "https" : "http"}://${location.hostname}:8081`;
}

export interface NotificationForm {
  enabled: boolean;
  url: string;
  topic: string;
  rules: Record<NotificationRule, boolean>;
}

export function toForm(s: NotificationSettings): NotificationForm {
  return { enabled: s.enabled, url: s.url, topic: s.topic, rules: { ...s.rules } };
}

export function sameForm(a: NotificationForm, b: NotificationForm): boolean {
  return (
    a.enabled === b.enabled &&
    a.url.trim() === b.url.trim() &&
    a.topic.trim() === b.topic.trim() &&
    NOTIFICATION_RULES.every((r) => a.rules[r.key] === b.rules[r.key])
  );
}

/** Ce qui empêche d'enregistrer, en français ; `null` si le formulaire est valide. */
export function formProblem(form: NotificationForm): string | null {
  if (!isValidUrl(form.url)) return "L'adresse du serveur doit être de la forme http://ntfy:80.";
  if (form.topic.trim() !== "" && !isValidTopic(form.topic)) {
    return "Le sujet ne peut contenir que des lettres, chiffres, tirets et tirets bas.";
  }
  if (form.enabled && form.topic.trim() === "") return "Choisissez un sujet pour activer les notifications.";
  return null;
}
