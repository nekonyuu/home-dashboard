import { useState } from "react";

import { api } from "../api/client";
import { useHomePlace, useSetHomePlace } from "../api/hooks";
import type { FoundPlace } from "../api/types";
import { geolocationAvailable, geolocationError, isPostalCode, placeLabel } from "../lib/homePlace";
import { Card, ErrorState } from "./ui";

/** Une proposition : la commune, et le point à enregistrer (son centre, ou la position exacte du navigateur). */
interface Candidate {
  found: FoundPlace;
  latitude: number;
  longitude: number;
  label: string;
}

/**
 * Lieu de la maison (page Réglages) pour la pluie dans l'heure et les prévisions : la position du navigateur, ou un code
 * postal. Rien n'est enregistré avant que l'on valide une commune. Le code postal ou la position est envoyé à l'annuaire
 * officiel des communes (geo.api.gouv.fr) le temps de la recherche ; le serveur ne garde que le nom et un point arrondi à 1 km.
 */
export function HomePlaceSettings() {
  const home = useHomePlace();
  const { save, reset } = useSetHomePlace();
  const [postal, setPostal] = useState("");
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const canLocate = geolocationAvailable();

  if (home.isPending) return <div className="card skeleton" style={{ minHeight: 160 }} />;
  const data = home.data;

  const clear = () => {
    setProblem(null);
    setSaved(false);
    setCandidates(null);
  };

  const searchByPostal = async () => {
    clear();
    setSearching(true);
    try {
      const code = postal.trim();
      const found = await api.searchPlaces(code);
      if (found.length === 0) setProblem(`Aucune commune pour le code postal ${code}.`);
      setCandidates(found.map((f) => ({ found: f, latitude: f.latitude, longitude: f.longitude, label: placeLabel(f, code) })));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Recherche impossible");
    } finally {
      setSearching(false);
    }
  };

  const useMyPosition = () => {
    clear();
    setSearching(true);
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        try {
          const found = await api.locatePlace(coords.latitude, coords.longitude);
          setCandidates([{ found, latitude: coords.latitude, longitude: coords.longitude, label: placeLabel(found) }]);
        } catch (e) {
          setProblem(
            e instanceof Error && /aucune commune/i.test(e.message)
              ? "Cette position est hors de France : Météo-France n'y calcule pas la pluie."
              : e instanceof Error
                ? e.message
                : "Recherche impossible",
          );
        } finally {
          setSearching(false);
        }
      },
      (err) => {
        setProblem(geolocationError(err.code));
        setSearching(false);
      },
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 10 * 60_000 },
    );
  };

  const choose = (c: Candidate) =>
    save.mutate(
      { latitude: c.latitude, longitude: c.longitude, label: c.label },
      {
        onSuccess: () => {
          setCandidates(null);
          setPostal("");
          setSaved(true);
        },
      },
    );

  return (
    <Card title="Lieu de la maison" subtitle="Pour la pluie dans l'heure et les prévisions à 3 jours">
      {home.error && <ErrorState error={home.error} />}
      {data && !data.enabled && (
        <p className="plug-hint">
          Les prévisions ne sont pas activées : ajoutez <code>METEOFRANCE_TOKEN</code> à la configuration du serveur
          (voir <code>docs/meteofrance-discovery.md</code>).
        </p>
      )}
      {data?.enabled && (
        <div className="home-place">
          <p className="home-place-now" role="status">
            {data.label ? (
              <>
                <strong>{data.label}</strong>
              </>
            ) : (
              <span className="meta">Aucun lieu choisi : les prévisions attendent que vous en choisissiez un.</span>
            )}
            {saved && <span className="meta"> · Enregistré</span>}
          </p>

          <div className="home-place-actions">
            <button type="button" className="btn" disabled={!canLocate || searching} onClick={useMyPosition}>
              Utiliser ma position
            </button>
            <form
              className="home-place-postal"
              onSubmit={(e) => {
                e.preventDefault();
                if (isPostalCode(postal)) void searchByPostal();
              }}
            >
              <label htmlFor="home-postal" className="sr-only">
                Code postal
              </label>
              <input
                id="home-postal"
                inputMode="numeric"
                autoComplete="postal-code"
                maxLength={5}
                placeholder="Code postal"
                value={postal}
                aria-invalid={postal !== "" && !isPostalCode(postal)}
                onChange={(e) => {
                  setPostal(e.target.value.replace(/\D/g, ""));
                  clear();
                }}
              />
              <button type="submit" className="btn" disabled={!isPostalCode(postal) || searching}>
                Chercher
              </button>
            </form>
          </div>
          {!canLocate && (
            <p className="meta">
              La position du navigateur n'est proposée qu'en HTTPS (ou depuis localhost) : ici, saisissez le code postal.
            </p>
          )}

          {searching && <p className="meta" role="status">Recherche…</p>}
          {problem && <p className="home-place-problem" role="alert">{problem}</p>}
          {candidates && candidates.length > 0 && (
            <ul className="home-place-results">
              {candidates.map((c) => (
                <li key={`${c.found.name}-${c.latitude}`}>
                  <span>
                    <strong>{c.found.name}</strong>
                    {c.found.postal_codes.length > 0 && <span className="meta"> · {c.found.postal_codes.join(", ")}</span>}
                  </span>
                  <button type="button" className="btn" disabled={save.isPending} onClick={() => choose(c)}>
                    Utiliser ce lieu
                  </button>
                </li>
              ))}
            </ul>
          )}
          {save.isError && <ErrorState error={save.error} />}

          {data.label && (
            <div>
              <button type="button" className="btn" disabled={reset.isPending} onClick={() => reset.mutate(undefined, { onSuccess: () => setSaved(false) })}>
                Oublier ce lieu
              </button>
              <span className="meta"> Les prévisions attendront que vous en choisissiez un autre.</span>
            </div>
          )}
          {reset.isError && <ErrorState error={reset.error} />}
          <p className="plug-hint">
            Le code postal ou la position est envoyé à l'annuaire officiel des communes (geo.api.gouv.fr) le temps de la
            recherche. Le dashboard ne garde que le nom du lieu et un point arrondi à 1 km. Le widget iPhone, lui, peut utiliser
            la position du téléphone (paramètre <code>tel</code>).
          </p>
        </div>
      )}
    </Card>
  );
}
