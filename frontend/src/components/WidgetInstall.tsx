import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { isLoopback, normalizeBaseUrl, withBaseUrl } from "../lib/widgetInstaller";
import { Card } from "./ui";

/** L'installeur tel que servi par le dashboard (`/widgets/Installer.js`, fichier de l'image Docker). */
async function fetchInstaller(): Promise<string> {
  const res = await fetch("/widgets/Installer.js", { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

/**
 * Copie sans attendre (le geste de l'utilisateur doit rester « frais » sur iOS). `execCommand` couvre le HTTP simple du NAS, où
 * `navigator.clipboard` n'existe pas ; iOS exige un champ non « readonly » le temps de la sélection.
 */
function copyText(text: string, box: HTMLTextAreaElement | null): boolean {
  if (!box) return false;
  box.value = text;
  box.readOnly = false;
  box.focus();
  box.select();
  box.setSelectionRange(0, text.length);
  box.readOnly = true;
  try {
    return document.execCommand("copy");
  } catch {
    return false; // le texte reste sélectionné : copie manuelle
  }
}

/**
 * Widgets iPhone (Réglages) : donne l'installeur Scriptable avec l'adresse du dashboard déjà renseignée, à coller une seule fois.
 * L'adresse proposée est celle de la page ouverte : depuis l'iPhone, c'est donc celle que l'iPhone sait joindre.
 */
export function WidgetInstall() {
  const installer = useQuery({ queryKey: ["widget-installer"], queryFn: fetchInstaller, staleTime: Infinity, retry: false });
  const [address, setAddress] = useState(() => window.location.origin);
  const [copied, setCopied] = useState<"yes" | "manual" | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const base = normalizeBaseUrl(address);
  const script = base && installer.data ? withBaseUrl(installer.data, base) : null;
  const unavailable = installer.isError || (installer.data !== undefined && withBaseUrl(installer.data, "http://x") === null);

  const copy = () => {
    if (!script) return;
    setCopied(copyText(script, box.current) ? "yes" : "manual");
  };

  return (
    <Card title="Widgets iPhone" subtitle="Chauffage, pluie et air ambiant sur l'écran d'accueil, avec l'app gratuite Scriptable">
      <div className="home-place">
        <ol className="widget-steps">
          <li>
            Installez <strong>Scriptable</strong> (App Store) sur l'iPhone.
          </li>
          <li>
            Ici, touchez <strong>Copier l'installeur</strong>. Faites-le depuis l'iPhone si possible.
          </li>
          <li>
            Dans Scriptable : <strong>+</strong>, collez, nommez le script <strong>Installer</strong>, puis lancez-le (un toucher). Il installe les
            deux widgets.
          </li>
          <li>
            Écran d'accueil : appui long, <strong>+</strong>, <strong>Scriptable</strong>, puis choisissez le script <strong>Chauffage</strong> ou{" "}
            <strong>Meteo</strong>. Les widgets existent aussi sur l'écran verrouillé.
          </li>
          <li>
            Facultatif : appui long sur le widget, <strong>Modifier le widget</strong>, <strong>Parameter</strong>. Chauffage : <code>ecs</code> ou{" "}
            <code>conso</code>. Meteo : <code>pluie</code>, <code>heures</code>, <code>jours</code> ou <code>air</code>, et <code>tel</code> pour la
            position du téléphone.
          </li>
        </ol>

        <div className="home-place-actions">
          <label htmlFor="widget-address" className="meta">
            Adresse du dashboard pour l'iPhone
          </label>
          <input
            id="widget-address"
            className="widget-address"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={address}
            aria-invalid={base === null}
            onChange={(e) => {
              setAddress(e.target.value);
              setCopied(null);
            }}
          />
        </div>
        {base && isLoopback(base) && (
          <p className="home-place-problem" role="alert">
            Cette adresse désigne l'ordinateur sur lequel vous êtes : l'iPhone ne pourra pas la joindre. Saisissez celle du NAS (par exemple{" "}
            <code>http://nas:8080</code>) ou ouvrez cette page depuis l'iPhone.
          </p>
        )}
        {base === null && address.trim() !== "" && (
          <p className="home-place-problem" role="alert">
            Adresse non reconnue (exemple : <code>http://nas:8080</code>).
          </p>
        )}

        <div>
          <button type="button" className="btn" disabled={!script} onClick={copy}>
            Copier l'installeur
          </button>
          <span className="meta" role="status">
            {" "}
            {installer.isPending && "Chargement…"}
            {copied === "yes" && "Copié. Collez-le dans un nouveau script Scriptable."}
            {copied === "manual" && "Copie automatique impossible ici : le script est sélectionné ci-dessous, copiez-le à la main."}
          </span>
        </div>
        {unavailable && (
          <p className="home-place-problem" role="alert">
            Installeur introuvable sur ce dashboard : déployez l'image à jour (les fichiers des widgets y sont embarqués). Sinon, copiez à la main
            les fichiers de <code>widgets/scriptable/</code> (voir <code>docs/ios-widget.md</code>).
          </p>
        )}
        {/* toujours présent : support de la copie (hors écran) et, si elle échoue, repli manuel (visible, texte sélectionné) */}
        <textarea
          ref={box}
          className={copied === "manual" ? "widget-script" : "widget-script widget-script-off"}
          readOnly
          aria-label="Script de l'installeur"
          rows={8}
        />
        <p className="plug-hint">
          Le widget lit seulement l'API du dashboard, sur le réseau local ou par VPN : il n'y a ni compte ni clé. L'adresse est celle que l'iPhone utilisera
          à chaque rafraîchissement. Pour mettre à jour les widgets après un déploiement, relancez simplement <code>Installer</code>.
        </p>
      </div>
    </Card>
  );
}
