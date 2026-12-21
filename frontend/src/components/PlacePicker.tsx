import { type FormEvent, useState } from "react";

import { api } from "../api/client";
import type { FoundPlace } from "../api/types";
import { isPostalCode, placeLabel } from "../lib/homePlace";
import type { PlaceChoice } from "../lib/meteo";

/** « Où voulez-vous la météo ? » : ma position, la maison, ou une commune par son code postal. */
export function PlacePicker({ onChoose }: { onChoose: (c: PlaceChoice) => void }) {
  const [code, setCode] = useState("");
  const [found, setFound] = useState<FoundPlace[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const search = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFound(null);
    if (!isPostalCode(code)) return setError("Un code postal fait 5 chiffres.");
    try {
      const places = await api.searchPlaces(code.trim());
      if (places.length === 0) setError("Aucune commune avec ce code postal.");
      else setFound(places);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Recherche impossible.");
    }
  };

  return (
    <section className="card meteo-picker" aria-label="Choisir le lieu">
      <h2 className="ds-title">Où voulez-vous la météo ?</h2>
      <button type="button" className="meteo-choice" onClick={() => onChoose({ kind: "here" })}>
        <b>Ma position</b>
        <span>Demandée à l'ouverture, arrondie à 1 km, jamais enregistrée</span>
      </button>
      <button type="button" className="meteo-choice" onClick={() => onChoose({ kind: "home" })}>
        <b>Maison</b>
        <span>Le lieu choisi dans les Réglages</span>
      </button>
      <form onSubmit={search} className="meteo-search">
        <label htmlFor="meteo-code">Autre commune (code postal)</label>
        <div>
          <input id="meteo-code" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} />
          <button type="submit" className="btn">
            Chercher
          </button>
        </div>
      </form>
      {error && (
        <p className="meta" role="alert">
          {error}
        </p>
      )}
      {found?.map((p) => (
        <button
          key={`${p.name}-${p.latitude}`}
          type="button"
          className="meteo-choice"
          onClick={() => onChoose({ kind: "town", name: p.name, latitude: p.latitude, longitude: p.longitude })}
        >
          <b>{placeLabel(p, code.trim())}</b>
        </button>
      ))}
    </section>
  );
}
