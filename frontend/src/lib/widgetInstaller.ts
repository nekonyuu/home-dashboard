/** Installeur des widgets Scriptable (`widgets/scriptable/Installer.js`, servi par le dashboard sous `/widgets/`). */

/** « 192.168.1.5:8080 », « http://nas:8080/ » → « http://… » sans chemin ni barre finale ; `null` si ce n'est pas une adresse. */
export function normalizeBaseUrl(input: string): string | null {
  const text = input.trim();
  if (text === "" || /\s/.test(text)) return null; // les navigateurs ne s'accordent pas sur les espaces dans un nom d'hôte
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.?)+$|^\[[0-9a-f:.]+\]$/i.test(url.hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Adresse que l'iPhone ne peut pas joindre : le dashboard ouvert depuis l'ordinateur qui le fait tourner. */
export function isLoopback(baseUrl: string): boolean {
  const host = new URL(baseUrl).hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
}

const BASE_URL_LINE = /^const BASE_URL = "[^"]*";/m;

/** Le script prêt à coller, avec l'adresse choisie ; `null` si ce n'est pas l'installeur (page d'accueil HTML, fichier changé). */
export function withBaseUrl(source: string, baseUrl: string): string | null {
  if (source.trimStart().startsWith("<") || !BASE_URL_LINE.test(source)) return null;
  return source.replace(BASE_URL_LINE, () => `const BASE_URL = ${JSON.stringify(baseUrl)};`);
}
