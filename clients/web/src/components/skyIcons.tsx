import type { ReactNode } from "react";

import type { Sky } from "../api/types";
import { IconCloud, IconCloudSun, IconFog, IconMoon, IconRain, IconSnow, IconStorm, IconSun } from "./icons";

const SKY_ICON: Record<Sky, (p: { size?: number }) => ReactNode> = {
  clear: IconSun,
  partly: IconCloudSun,
  cloudy: IconCloud,
  rain: IconRain,
  storm: IconStorm,
  snow: IconSnow,
  fog: IconFog,
  unknown: IconCloud,
};

// Une couleur par type de temps, fixe (jamais selon le rang) ; le libellé du fournisseur accompagne l'icône.
const SKY_COLOR: Record<Sky, string> = {
  clear: "var(--series-4)",
  partly: "var(--series-4)",
  cloudy: "var(--text-3)",
  rain: "var(--series-1)",
  storm: "var(--series-7)",
  snow: "var(--series-1)",
  fog: "var(--text-3)",
  unknown: "var(--text-3)",
};

/** Icône du ciel ; de nuit le soleil devient lune. `inherit` : couleur du parent (bandeau sombre). */
export function SkyIcon({ sky, size, night, inherit }: { sky: Sky; size: number; night?: boolean; inherit?: boolean }) {
  const moon = night && sky === "clear";
  const Icon = moon ? IconMoon : SKY_ICON[sky];
  return (
    <span style={{ display: "inline-flex", color: inherit ? undefined : moon ? "var(--text-3)" : SKY_COLOR[sky] }} aria-hidden>
      <Icon size={size} />
    </span>
  );
}

