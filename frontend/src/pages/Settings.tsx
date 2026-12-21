import { HomePlaceSettings } from "../components/HomePlaceSettings";
import { PageHeader } from "../components/ui";
import { PlugSettings } from "../components/PlugSettings";
import { PriceSettings } from "../components/PriceSettings";

/** Réglages de l'utilisateur : ce que le dashboard ne peut pas deviner (prix du kWh, prise de chaque appareil). */
export function Settings() {
  return (
    <>
      <PageHeader title="Réglages" subtitle="Lieu de la maison, prix de l'électricité et prises connectées" />
      <div className="stack">
        <HomePlaceSettings />
        <PriceSettings />
        <PlugSettings />
      </div>
    </>
  );
}
