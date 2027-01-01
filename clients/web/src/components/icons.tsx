// Icônes au trait (24×24, currentColor), dessinées pour ce dashboard.
import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 18, children, ...rest }: P) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...rest}
    >
      {children}
    </svg>
  );
}

export const IconHome = (p: P) => (
  <Svg {...p}>
    <path d="M3 10.5 12 3l9 7.5" />
    <path d="M5 9.5V20h14V9.5" />
    <path d="M10 20v-5h4v5" />
  </Svg>
);
/** « Plus » : trois points. */
export const IconMore = (p: P) => (
  <Svg {...p}>
    <circle cx="5" cy="12" r="1.2" fill="currentColor" />
    <circle cx="12" cy="12" r="1.2" fill="currentColor" />
    <circle cx="19" cy="12" r="1.2" fill="currentColor" />
  </Svg>
);

/** Système : serveur. */
export const IconServer = (p: P) => (
  <Svg {...p}>
    <rect x="4" y="4" width="16" height="7" rx="1.5" />
    <rect x="4" y="13" width="16" height="7" rx="1.5" />
    <path d="M8 7.5h.01M8 16.5h.01" />
  </Svg>
);

export const IconDrop = (p: P) => (
  <Svg {...p}>
    <path d="M12 3s6 6.4 6 11a6 6 0 0 1-12 0c0-4.6 6-11 6-11Z" />
  </Svg>
);
export const IconFlame = (p: P) => (
  <Svg {...p}>
    <path d="M12 21a6.5 6.5 0 0 0 6.5-6.5c0-4.5-4-6.5-4.5-10.5-2 1.5-3 3.5-3 5.5-1-.5-2-1.8-2-3.2C7.2 8.3 5.5 11 5.5 14.5A6.5 6.5 0 0 0 12 21Z" />
  </Svg>
);
export const IconChart = (p: P) => (
  <Svg {...p}>
    <path d="M4 20V4" />
    <path d="M4 20h16" />
    <path d="m7 15 4-4 3 3 5-6" />
  </Svg>
);
export const IconBolt = (p: P) => (
  <Svg {...p}>
    <path d="M13 3 5 13.5h6L10 21l8-10.5h-6L13 3Z" />
  </Svg>
);
export const IconThermo = (p: P) => (
  <Svg {...p}>
    <path d="M14 14.8V5a2 2 0 1 0-4 0v9.8a4 4 0 1 0 4 0Z" />
    <path d="M12 9v7" />
  </Svg>
);
export const IconOutdoor = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="3.5" />
    <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
  </Svg>
);
export const IconWeather = (p: P) => (
  <Svg {...p}>
    <path d="M7.5 18h9.8a3.7 3.7 0 0 0 .5-7.36A5.5 5.5 0 0 0 7.2 9.6 4.2 4.2 0 0 0 7.5 18Z" />
  </Svg>
);
export const IconGauge = (p: P) => (
  <Svg {...p}>
    <path d="M4.5 17a8.5 8.5 0 1 1 15 0" />
    <path d="m12 13 3.5-4" />
    <circle cx="12" cy="13" r="1.2" />
  </Svg>
);
export const IconPump = (p: P) => (
  <Svg {...p}>
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <circle cx="9" cy="12" r="3.2" />
    <path d="M9 8.8v6.4M5.8 12h6.4M15 9h3M15 12h3M15 15h3" />
  </Svg>
);
export const IconWave = (p: P) => (
  <Svg {...p}>
    <path d="M3 9c2.5-2 4.5-2 7 0s4.5 2 7 0 3.5-1.5 4-1" />
    <path d="M3 15c2.5-2 4.5-2 7 0s4.5 2 7 0 3.5-1.5 4-1" />
  </Svg>
);
export const IconAlert = (p: P) => (
  <Svg {...p}>
    <path d="M12 4 2.8 19.5h18.4L12 4Z" />
    <path d="M12 10v4.5M12 17.2v.1" />
  </Svg>
);
export const IconCheck = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="m8.3 12.3 2.4 2.4 5-5.2" />
  </Svg>
);
export const IconOff = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="m9 9 6 6M15 9l-6 6" />
  </Svg>
);
export const IconClock = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </Svg>
);
export const IconTable = (p: P) => (
  <Svg {...p}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5v10" />
  </Svg>
);
export const IconSun = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
  </Svg>
);
export const IconMoon = (p: P) => (
  <Svg {...p}>
    <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" />
  </Svg>
);
export const IconAuto = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 3.5v17a8.5 8.5 0 0 0 0-17Z" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconWasher = (p: P) => (
  <Svg {...p}>
    <rect x="4" y="3" width="16" height="18" rx="3" />
    <circle cx="12" cy="13.5" r="4.3" />
    <path d="M7.5 6.5h2M14 6.5h2.5" />
    <path d="M9.7 13.6c.8-.8 1.6-.8 2.3 0s1.6.8 2.3 0" />
  </Svg>
);
export const IconDishwasher = (p: P) => (
  <Svg {...p}>
    <rect x="4" y="3" width="16" height="18" rx="3" />
    <path d="M4 8h16" />
    <path d="M7.5 5.5h.1M10 5.5h.1" />
    <path d="M8 12.5v5M12 12.5v5M16 12.5v5M7 17.5h10" />
  </Svg>
);
export const IconFridge = (p: P) => (
  <Svg {...p}>
    <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
    <path d="M6 10h12" />
    <path d="M9 6v1.5M9 13v3" />
  </Svg>
);
export const IconAppliances = (p: P) => (
  <Svg {...p}>
    <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
    <circle cx="17" cy="17" r="3.5" />
  </Svg>
);
export const IconDoor = (p: P) => (
  <Svg {...p}>
    <path d="M6 20V5a1 1 0 0 1 1-1h8l3 2v14" />
    <path d="M4 20h16" />
    <path d="M13.5 12v.1" />
  </Svg>
);

export const IconTablet = (p: P) => (
  <Svg {...p}>
    <rect x="4.5" y="3" width="15" height="18" rx="2.5" />
    <path d="M10.5 18h3" />
  </Svg>
);

export const IconArrowUp = (p: P) => (
  <Svg {...p}>
    <path d="M12 19V5" />
    <path d="m6 11 6-6 6 6" />
  </Svg>
);
export const IconArrowDown = (p: P) => (
  <Svg {...p}>
    <path d="M12 5v14" />
    <path d="m6 13 6 6 6-6" />
  </Svg>
);

export const IconSliders = (p: P) => (
  <Svg {...p}>
    <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
    <circle cx="15" cy="7" r="2" />
    <circle cx="9" cy="17" r="2" />
  </Svg>
);

/** Ciel : nuage (couvert). */
export const IconCloud = (p: P) => (
  <Svg {...p}>
    <path d="M7 18a4 4 0 0 1-.5-7.97A5.5 5.5 0 0 1 17.2 9 4.5 4.5 0 0 1 17 18H7z" />
  </Svg>
);
/** Ciel : éclaircies. */
export const IconCloudSun = (p: P) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="2.4" />
    <path d="M8 2.6v1M2.6 8h1M4.2 4.2l.7.7M11.8 4.2l-.7.7" />
    <path d="M9.5 20a3.5 3.5 0 0 1-.4-6.98A4.8 4.8 0 0 1 18.3 12.5 3.8 3.8 0 0 1 18 20H9.5z" />
  </Svg>
);
/** Ciel : pluie. */
export const IconRain = (p: P) => (
  <Svg {...p}>
    <path d="M7 14a4 4 0 0 1-.5-7.97A5.5 5.5 0 0 1 17.2 5 4.5 4.5 0 0 1 17 14H7z" />
    <path d="M8 17l-1 3M12 17l-1 3M16 17l-1 3" />
  </Svg>
);
/** Ciel : orage. */
export const IconStorm = (p: P) => (
  <Svg {...p}>
    <path d="M7 14a4 4 0 0 1-.5-7.97A5.5 5.5 0 0 1 17.2 5 4.5 4.5 0 0 1 17 14H7z" />
    <path d="M12.5 14l-2 3.5h3l-2 3.5" />
  </Svg>
);
/** Ciel : neige. */
export const IconSnow = (p: P) => (
  <Svg {...p}>
    <path d="M7 14a4 4 0 0 1-.5-7.97A5.5 5.5 0 0 1 17.2 5 4.5 4.5 0 0 1 17 14H7z" />
    <path d="M8 17.5v.01M12 19.5v.01M16 17.5v.01M12 16.5v.01" strokeWidth={2.6} />
  </Svg>
);
/** Ciel : brouillard. */
export const IconFog = (p: P) => (
  <Svg {...p}>
    <path d="M4 8h16M6 12h12M4 16h16M8 20h8" />
  </Svg>
);
