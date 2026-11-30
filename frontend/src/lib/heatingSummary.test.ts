import { describe, expect, it } from "vitest";

import { dhwSentence as dhwRaw, heatingSentence as heatingRaw } from "./heatingSummary";

// les phrases utilisent une espace insécable avant « °C » ; les attentes sont écrites avec des espaces simples
const plain = (s: string) => s.replace(/\u00a0/g, " ");
const heatingSentence = (...a: Parameters<typeof heatingRaw>) => plain(heatingRaw(...a));
const dhwSentence = (...a: Parameters<typeof dhwRaw>) => plain(dhwRaw(...a));

const next = { setpoint: 17, at: "à 22 h 30", in: "dans 3 h", dayLabel: null };

describe("heatingSentence", () => {
  it("consigne atteinte et prochain changement", () => {
    expect(heatingSentence({ room: 20.4, setpoint: 20, reached: true, heatingOn: false, next })).toBe(
      "Il fait 20,4 °C, la consigne de 20 °C est atteinte. Passage à 17 °C à 22 h 30.",
    );
  });

  it("sous la consigne, avec ou sans chauffe, et jour nommé", () => {
    expect(heatingSentence({ room: 18.2, setpoint: 20, reached: false, heatingOn: true, next: null })).toBe(
      "Il fait 18,2 °C, la PAC chauffe pour atteindre 20 °C.",
    );
    expect(
      heatingSentence({ room: 18.2, setpoint: 20, reached: false, heatingOn: false, next: { ...next, dayLabel: "mardi" } }),
    ).toBe("Il fait 18,2 °C, sous la consigne de 20 °C. Passage à 17 °C mardi à 22 h 30.");
  });

  it("sans mesure, rien n'est inventé", () => {
    expect(heatingSentence({ room: null, setpoint: 20, reached: null, heatingOn: false, next })).toBe(
      "En attente des premières mesures du thermostat.",
    );
  });
});

describe("dhwSentence", () => {
  it("prêt, en chauffe, sous la consigne, désactivé", () => {
    expect(dhwSentence({ temp: 52, setpoint: 55, state: "ready", weekCount: 7 })).toBe(
      "Le ballon est prêt : 52 °C pour une consigne de 55 °C. 7 chauffes sur 7 jours.",
    );
    expect(dhwSentence({ temp: 44, setpoint: 55, state: "heating", heatingSince: "14:06", weekCount: 1 })).toBe(
      "Le ballon chauffe depuis 14:06 : 44 °C pour 55 °C. 1 chauffe sur 7 jours.",
    );
    expect(dhwSentence({ temp: 41, setpoint: 55, state: "below", weekCount: 0 })).toBe(
      "Le ballon est à 41 °C, sous sa consigne de 55 °C. Aucune chauffe sur 7 jours.",
    );
    expect(dhwSentence({ temp: 41, setpoint: 55, state: "off", weekCount: 3 })).toBe("L'eau chaude est désactivée.");
  });

  it("sans mesure", () => {
    expect(dhwSentence({ temp: null, setpoint: null, state: null, weekCount: null })).toBe(
      "En attente des premières mesures du ballon.",
    );
  });
});

describe("unités", () => {
  it("ne coupe jamais une valeur de son unité", () => {
    expect(heatingRaw({ room: 21, setpoint: null, reached: null, heatingOn: false, next: null })).toBe("Il fait 21 °C.");
  });
});
