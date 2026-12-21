import { describe, expect, it } from "vitest";

import { isLoopback, normalizeBaseUrl, withBaseUrl } from "./widgetInstaller";

const SCRIPT = `// entête\n\nconst BASE_URL = "http://nas:8080";\nconst FILES = [];\n`;

describe("widgetInstaller", () => {
  it("normalise l'adresse : schéma par défaut, ni chemin ni barre finale, sinon rien", () => {
    expect(normalizeBaseUrl("http://[::1]:8080")).toBe("http://[::1]:8080");
    expect(normalizeBaseUrl("192.168.1.5:8080")).toBe("http://192.168.1.5:8080");
    expect(normalizeBaseUrl(" http://nas:8080/ ")).toBe("http://nas:8080");
    expect(normalizeBaseUrl("https://maison.example/reglages?x=1")).toBe("https://maison.example");
    for (const bad of ["", "   ", "ftp://nas", "http://", "pas une adresse", "http://nas :8080", "http://na$s:8080"]) expect(normalizeBaseUrl(bad)).toBeNull();
  });

  it("reconnaît les adresses de la machine locale", () => {
    for (const url of ["http://localhost:5173", "http://127.0.0.1:8080", "http://[::1]:8080", "http://dash.localhost"]) {
      expect(isLoopback(url)).toBe(true);
    }
    for (const url of ["http://nas:8080", "http://192.168.1.5:8080"]) expect(isLoopback(url)).toBe(false);
  });

  it("met l'adresse choisie dans l'installeur et laisse le reste intact", () => {
    expect(withBaseUrl(SCRIPT, "http://192.168.1.5:8080")).toBe(SCRIPT.replace("http://nas:8080", "http://192.168.1.5:8080"));
  });

  it("refuse la page d'accueil du dashboard (déploiement pas à jour) ou un script sans adresse", () => {
    expect(withBaseUrl("<!doctype html><html></html>", "http://nas:8080")).toBeNull();
    expect(withBaseUrl("const x = 1;", "http://nas:8080")).toBeNull();
  });

  it("n'interprète pas les « $ » de l'adresse", () => {
    expect(withBaseUrl(SCRIPT, "http://a$&b:1")).toContain('"http://a$&b:1"');
  });
});
