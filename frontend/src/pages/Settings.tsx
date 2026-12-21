import { HomePlaceSettings } from "../components/HomePlaceSettings";
import { PageHeader } from "../components/ui";
import { PlugSettings } from "../components/PlugSettings";
import { PriceSettings } from "../components/PriceSettings";
import { WidgetInstall } from "../components/WidgetInstall";

/** Réglages de l'utilisateur : ce que le dashboard ne peut pas deviner (prix du kWh, prise de chaque appareil). */
export function Settings() {
  return (
    <>
      <PageHeader title="Réglages" subtitle="Lieu de la maison, prix de l'électricité, prises connectées et widgets iPhone" />
      <div className="stack">
        <HomePlaceSettings />
        <PriceSettings />
        <PlugSettings />
        <WidgetInstall />
      </div>
    </>
  );
}
