import { useAssign, useAssignments, useEquipment, useLatest } from "../api/hooks";
import type { Equipment } from "../api/types";
import { indexLatest } from "../lib/latest";
import { applianceFor, assignableAppliances, formatPower, plugChoiceLabel, plugFor, plugReadings, plugsOf } from "../lib/plugs";
import { metricsOf } from "./home";
import { ErrorState } from "./ui";

const NONE = "";

/**
 * Réglage des prises connectées : à quel lave-linge ou lave-vaisselle chaque prise est branchée.
 * Le choix est enregistré par le serveur dès qu'on change la liste ; la puissance en direct aide à reconnaître une prise
 * (allumer l'appareil, regarder laquelle consomme).
 */
export function PlugSettings() {
  const equipment = useEquipment();
  const assignments = useAssignments();
  const latest = useLatest();
  const assign = useAssign();
  const appliances = assignableAppliances(equipment.data);
  const plugs = plugsOf(equipment.data);
  if (equipment.isPending || appliances.length === 0) return null;

  const index = indexLatest(latest.data);
  const powerOf = (plug: Equipment) => plugReadings(plug, metricsOf(index, plug.id)).power;
  const label = (id: string) => equipment.data?.find((e) => e.id === id)?.label ?? id;
  const configured = (assignments.data ?? []).length;

  return (
    <details className="card tech plug-settings" open={plugs.length > 0 && configured === 0}>
      <summary>
        <span className="tech-title">Réglage des prises</span>
        <span className="tech-hint">
          {plugs.length === 0
            ? "aucune prise détectée"
            : `${configured} sur ${appliances.length} appareil${appliances.length > 1 ? "s" : ""} équipé${appliances.length > 1 ? "s" : ""}`}
        </span>
      </summary>
      {plugs.length === 0 ? (
        <p className="plug-hint">
          Aucune prise connectée n'est détectée. Renseignez MEROSS_EMAIL et MEROSS_PASSWORD dans le fichier .env puis
          redémarrez : la consommation de chaque appareil s'affiche ensuite sur sa page.
        </p>
      ) : (
        <>
          <p className="plug-hint">
            Choisissez la prise sur laquelle est branché chaque appareil. Pour reconnaître une prise, démarrez l'appareil :
            sa puissance s'affiche à côté de son nom.
          </p>
          <div className="plug-rows">
            {appliances.map((appliance) => {
              const current = plugFor(assignments.data, appliance.id) ?? NONE;
              return (
                <label key={appliance.id} className="plug-row">
                  <span className="plug-appliance">{appliance.label}</span>
                  <select
                    value={current}
                    disabled={assign.isPending || assignments.isPending}
                    onChange={(e) => {
                      const plugId = e.target.value;
                      // aucune prise : on dissocie celle qui était choisie
                      if (plugId === NONE) assign.mutate({ plugId: current, applianceId: null });
                      else assign.mutate({ plugId, applianceId: appliance.id });
                    }}
                  >
                    <option value={NONE}>Aucune prise</option>
                    {plugs.map((plug) => {
                      const owner = applianceFor(assignments.data, plug.id);
                      const elsewhere = owner && owner !== appliance.id ? ` (actuellement ${label(owner)})` : "";
                      return (
                        <option key={plug.id} value={plug.id}>
                          {plugChoiceLabel(plug, powerOf(plug))}
                          {elsewhere}
                        </option>
                      );
                    })}
                  </select>
                </label>
              );
            })}
          </div>
          <ul className="plug-live" aria-label="Prises détectées">
            {plugs.map((plug) => {
              const power = powerOf(plug);
              const owner = applianceFor(assignments.data, plug.id);
              return (
                <li key={plug.id} className={plug.available === false ? "plug-off" : undefined}>
                  <span>{plug.label}</span>
                  <span className="meta">{owner ? label(owner) : "non associée"}</span>
                  <strong>{power === null ? "—" : `${formatPower(power)} W`}</strong>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {assign.isError && <ErrorState error={assign.error} />}
    </details>
  );
}
