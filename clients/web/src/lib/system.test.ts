import { describe, expect, it } from "vitest";

import { historySentence, systemSentence } from "./system";

describe("systemSentence", () => {
  it("dit que tout fonctionne avec l'âge de la dernière collecte", () => {
    expect(systemSentence(null, 1000, 1000 + 120)).toMatch(/^Tout fonctionne\. Dernière collecte .+\.$/);
  });
  it("reprend le problème signalé", () => {
    expect(systemSentence({ title: "Cloud Atlantic indisponible.", detail: "La collecte reprendra automatiquement." }, 0)).toBe(
      "Cloud Atlantic indisponible. La collecte reprendra automatiquement.",
    );
  });
  it("avant toute collecte", () => {
    expect(systemSentence(null, null)).toBe("En attente de la première collecte.");
  });
});

describe("historySentence", () => {
  it("compte mesures et interruptions", () => {
    expect(historySentence(3, "7 jours", 0)).toBe("3 mesures sur 7 jours. Aucune interruption de collecte.");
    expect(historySentence(1, "24 h", 1)).toBe("1 mesure sur 24 h. 1 interruption de collecte, laissée en blanc.");
    expect(historySentence(0, "7 jours", 2)).toBe("Aucune mesure sélectionnée.");
  });
});
