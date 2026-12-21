import { useCallback, useEffect, useState } from "react";

import { geolocationAvailable, geolocationError } from "../lib/homePlace";
import { type PlaceChoice, type Position, roundCoords } from "../lib/meteo";

const KEY = "meteo-place";
const WAIT_MS = 8000; // demande d'autorisation ignorée : on montre la maison sans attendre indéfiniment

function readChoice(): PlaceChoice {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as PlaceChoice | null;
    if (raw?.kind === "home" || raw?.kind === "here") return raw;
    if (raw?.kind === "town" && typeof raw.latitude === "number" && typeof raw.longitude === "number") return raw;
  } catch {
    /* stockage illisible : choix par défaut */
  }
  return { kind: "here" };
}

/** Lieu choisi pour la page Météo (gardé sur l'appareil) et position du téléphone, demandée seulement pour « Ma position ». */
export function useWeatherPlace() {
  const [choice, setChoice] = useState<PlaceChoice>(readChoice);
  const [position, setPosition] = useState<Position>({ state: "pending" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (choice.kind !== "here") return;
    if (!geolocationAvailable()) {
      setPosition({ state: "failed", reason: "La position n'est offerte qu'en HTTPS (ou depuis localhost)." });
      return;
    }
    let active = true;
    setPosition((p) => (p.state === "ok" ? p : { state: "pending" }));
    const giveUp = setTimeout(() => {
      if (active) setPosition((p) => (p.state === "pending" ? { state: "failed", reason: "Position non autorisée pour le moment." } : p));
    }, WAIT_MS);
    navigator.geolocation.getCurrentPosition(
      (pos) => active && setPosition({ state: "ok", coords: roundCoords(pos.coords.latitude, pos.coords.longitude) }),
      (err) => active && setPosition({ state: "failed", reason: geolocationError(err.code) }),
      { timeout: 10_000, maximumAge: 300_000 },
    );
    return () => {
      active = false;
      clearTimeout(giveUp);
    };
  }, [choice.kind, attempt]);

  const choose = useCallback((next: PlaceChoice) => {
    setChoice(next);
    if (next.kind === "here") setAttempt((n) => n + 1);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* stockage indisponible : le choix vaut pour la visite */
    }
  }, []);

  return { choice, position, choose };
}
