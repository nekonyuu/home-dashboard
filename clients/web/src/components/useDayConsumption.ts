import { useMemo } from "react";

import { useAssignments, useEquipment, usePlugHours, usePower } from "../api/hooks";
import { dayConsumption } from "../lib/consumption";

/** Électricité d'un jour par poste (pompe à chaleur et prises) ; un poste dont la lecture échoue est signalé par `error`. */
export function useDayConsumption(day: string) {
  const power = usePower(day);
  const plugs = usePlugHours(day);
  const equipment = useEquipment();
  const assignments = useAssignments();
  const data = useMemo(
    () => dayConsumption(day, power.data, plugs.data, equipment.data, assignments.data),
    [day, power.data, plugs.data, equipment.data, assignments.data],
  );
  return { ...data, pending: power.isPending || plugs.isPending || equipment.isPending, error: power.error ?? plugs.error };
}
