import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { useEquipment } from "../api/hooks";
import { ApplianceIcon } from "../components/home";
import { IconAppliances, IconBolt, IconChart, IconGauge, IconServer, IconSliders, IconTablet } from "../components/icons";
import { useSystemState } from "../components/StatusBanner";
import { PageHeader, Status } from "../components/ui";
import { Surface } from "../ds";
import { homeAppliances } from "../lib/home";
import { weatherModules } from "../lib/weather";
import "./Pages.css";

function Entry({ to, icon, label, hint, aside }: { to: string; icon: ReactNode; label: string; hint?: string; aside?: ReactNode }) {
  return (
    <li>
      <Link to={to} className="more-link">
        <span className="more-icon">{icon}</span>
        <span className="more-text">
          <span className="primary">{label}</span>
          {hint && <span className="secondary">{hint}</span>}
        </span>
        {aside}
      </Link>
    </li>
  );
}

/** Onglet « Plus » du mobile : les pages hors des quatre onglets principaux. */
export function More() {
  const equipment = useEquipment().data;
  const appliances = homeAppliances(equipment);
  const hasStation = weatherModules(equipment).length > 0;
  const { problem } = useSystemState();
  return (
    <>
      <PageHeader title="Plus" />
      <div className="stack">
        {appliances.length > 0 && (
          <Surface as="div" className="pg-more">
            <ul className="more-list">
              <Entry to="/appareils" icon={<IconAppliances />} label="Appareils" hint="Électroménager LG ThinQ" />
              {appliances.map((a) => (
                <Entry key={a.id} to={`/appareils/${a.id}`} icon={<ApplianceIcon kind={a.kind} />} label={a.label} />
              ))}
            </ul>
          </Surface>
        )}
        <Surface as="div" className="pg-more">
          <ul className="more-list">
            <Entry to="/energie" icon={<IconBolt />} label="Énergie" hint="Consommations de la pompe à chaleur et des prises" />
            {hasStation && <Entry to="/air" icon={<IconGauge />} label="Air" hint="Station Netatmo, pièce par pièce" />}
            <Entry to="/historique" icon={<IconChart />} label="Historique" hint="Toutes les mesures, sur la période de votre choix" />
            <Entry to="/reglages" icon={<IconSliders />} label="Réglages" hint="Prix du kWh et prises connectées" />
            <Entry
              to="/systeme"
              icon={<IconServer />}
              label="Système"
              hint="Collecte et équipements"
              aside={problem ? <Status tone={problem.tone}>À vérifier</Status> : <Status tone="good">Tout fonctionne</Status>}
            />
            <Entry to="/tablette" icon={<IconTablet />} label="Mode tablette" hint="Écran mural sombre, sans défilement" />
            <Entry to="/design" icon={<IconChart />} label="Design system" hint="Composants de l'interface" />
          </ul>
        </Surface>
      </div>
    </>
  );
}
