import { PageHeader } from "../components/ui";
import { NotificationSettings } from "../components/NotificationSettings";
import { PlugSettings } from "../components/PlugSettings";
import { PriceSettings } from "../components/PriceSettings";

/** Réglages de l'utilisateur : ce que le dashboard ne peut pas deviner (prix du kWh, prise de chaque appareil). */
export function Settings() {
  return (
    <>
      <PageHeader title="Réglages" subtitle="Prix de l'électricité, prises connectées et notifications" />
      <div className="stack">
        <PriceSettings />
        <PlugSettings />
        <NotificationSettings />
      </div>
    </>
  );
}
