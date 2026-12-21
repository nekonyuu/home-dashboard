import { useEffect, useState } from "react";

/** L'instant présent en secondes epoch, remis à jour toutes les ``everyMs`` (pour des « dans 12 min » qui restent justes). */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}
