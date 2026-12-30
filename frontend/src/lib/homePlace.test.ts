import { describe, expect, it } from "vitest";

import { geolocationAvailable, geolocationError, isPlaceQuery, isPostalCode, placeLabel } from "./homePlace";

const found = { name: "Ville-Test", postal_codes: ["12345"], latitude: 46, longitude: 2 };

describe("homePlace", () => {
  it("reconnaît un code postal de 5 chiffres, espaces autour tolérés", () => {
    expect(isPostalCode("94700")).toBe(true);
    expect(isPostalCode(" 94700 ")).toBe(true);
    for (const bad of ["9470", "947000", "abcde", "94 700", ""]) expect(isPostalCode(bad)).toBe(false);
  });

  it("nomme le lieu avec le code saisi, ou son seul code, ou rien", () => {
    expect(placeLabel(found)).toBe("Ville-Test (12345)");
    expect(placeLabel({ ...found, postal_codes: ["12345", "12346"] }, "12346")).toBe("Ville-Test (12346)");
    expect(placeLabel({ ...found, postal_codes: ["12345", "12346"] })).toBe("Ville-Test");
    expect(placeLabel({ ...found, postal_codes: [] })).toBe("Ville-Test");
  });

  it("n'offre la position du navigateur qu'en contexte sécurisé", () => {
    expect(geolocationAvailable({ isSecureContext: true, geolocation: {} })).toBe(true);
    expect(geolocationAvailable({ isSecureContext: false, geolocation: {} })).toBe(false); // http://nas:8080
    expect(geolocationAvailable({ isSecureContext: true, geolocation: undefined })).toBe(false);
  });

  it("explique chaque échec de position et renvoie toujours vers le code postal", () => {
    for (const code of [1, 2, 3]) expect(geolocationError(code)).toMatch(/code postal/);
    expect(geolocationError(1)).toMatch(/Autorisation/);
  });

  it("accepte une adresse ou un code postal, pas une saisie trop courte", () => {
    for (const ok of ["94700", "1 rue de la Démo", "  Évry  "]) expect(isPlaceQuery(ok)).toBe(true);
    for (const bad of ["", "ab", "  a ", "-rue"]) expect(isPlaceQuery(bad)).toBe(false);
  });
});
