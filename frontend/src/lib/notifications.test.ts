import { describe, expect, it } from "vitest";

import { formProblem, isValidTopic, isValidUrl, phoneServerUrl, sameForm, suggestTopic, toForm } from "./notifications";
import type { NotificationSettings } from "../api/types";

const settings: NotificationSettings = {
  enabled: true,
  url: "http://ntfy:80",
  topic: "maison-ab12",
  rules: { collection: true, dhw: true, pressure: false, appliance: true, co2: true },
};

describe("sujet et adresse", () => {
  it("accepte les sujets ntfy usuels et refuse le reste", () => {
    expect(isValidTopic("maison-a1_B")).toBe(true);
    expect(isValidTopic(" maison ")).toBe(true); // espaces autour ignorés comme côté serveur
    for (const bad of ["", "un sujet", "é", "x".repeat(65)]) expect(isValidTopic(bad)).toBe(false);
  });

  it("n'accepte que http(s) avec un hôte et sans paramètre", () => {
    expect(isValidUrl("http://ntfy:80")).toBe(true);
    expect(isValidUrl("https://ntfy.exemple.fr/")).toBe(true);
    for (const bad of ["ntfy:80", "ftp://nas", "http://", "http://nas/?a=1", ""]) expect(isValidUrl(bad)).toBe(false);
  });

  it("propose un sujet aléatoire valide", () => {
    const topic = suggestTopic(new Uint8Array([1, 171, 255, 0, 16, 32]));
    expect(topic).toBe("maison-01abff001020");
    expect(isValidTopic(topic)).toBe(true);
    expect(suggestTopic()).not.toBe(suggestTopic());
  });

  it("déduit l'adresse du serveur vue du téléphone depuis celle de la page", () => {
    expect(phoneServerUrl({ protocol: "http:", hostname: "nas.tail1234.ts.net" })).toBe("http://nas.tail1234.ts.net:8081");
    expect(phoneServerUrl({ protocol: "https:", hostname: "100.64.0.7" })).toBe("https://100.64.0.7:8081");
  });
});

describe("formulaire", () => {
  it("détecte les changements, espaces autour des champs exclus", () => {
    const form = toForm(settings);
    expect(sameForm(form, toForm(settings))).toBe(true);
    expect(sameForm(form, { ...form, topic: " maison-ab12 " })).toBe(true);
    expect(sameForm(form, { ...form, rules: { ...form.rules, pressure: true } })).toBe(false);
    expect(sameForm(form, { ...form, enabled: false })).toBe(false);
  });

  it("copie les règles : modifier le formulaire ne touche pas la valeur serveur", () => {
    const form = toForm(settings);
    form.rules.co2 = false;
    expect(settings.rules.co2).toBe(true);
  });

  it("dit pourquoi on ne peut pas enregistrer", () => {
    const form = toForm(settings);
    expect(formProblem(form)).toBeNull();
    expect(formProblem({ ...form, url: "ntfy" })).toMatch(/adresse/);
    expect(formProblem({ ...form, topic: "un sujet" })).toMatch(/sujet/);
    expect(formProblem({ ...form, topic: "" })).toMatch(/Choisissez un sujet/);
    expect(formProblem({ ...form, enabled: false, topic: "" })).toBeNull(); // désactivé sans sujet : permis
  });
});
