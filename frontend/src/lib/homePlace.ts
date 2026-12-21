import type { FoundPlace } from "../api/types";

/** Un code postal français : 5 chiffres (la Corse a aussi des codes numériques). */
export const isPostalCode = (text: string): boolean => /^\d{5}$/.test(text.trim());

/** « Maisons-Alfort (94700) » : le code saisi si on le connaît, sinon le seul code de la commune, sinon le nom seul. */
export function placeLabel(found: FoundPlace, postalCode?: string): string {
  const code = postalCode ?? (found.postal_codes.length === 1 ? found.postal_codes[0] : undefined);
  return code ? `${found.name} (${code})` : found.name;
}

/** La position du navigateur n'est offerte qu'en contexte sécurisé (HTTPS ou localhost), pas en `http://nas:8080`. */
export function geolocationAvailable(env: { isSecureContext?: boolean; geolocation?: unknown } = {
  isSecureContext: typeof window !== "undefined" ? window.isSecureContext : false,
  geolocation: typeof navigator !== "undefined" ? navigator.geolocation : undefined,
}): boolean {
  return !!env.isSecureContext && !!env.geolocation;
}

/** Explication d'un échec de `getCurrentPosition` (codes de `GeolocationPositionError`). */
export function geolocationError(code: number): string {
  if (code === 1) return "Autorisation refusée : autorisez la position pour ce site, ou saisissez le code postal.";
  if (code === 3) return "La position a mis trop de temps à arriver : réessayez, ou saisissez le code postal.";
  return "Position indisponible : saisissez le code postal.";
}
