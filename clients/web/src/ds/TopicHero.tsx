import type { CSSProperties, ReactNode } from "react";

export type HeroTone = "heat" | "dhw" | "energy" | "home" | "history" | "system" | "weather";

// Couleur de chaque thème : celle de la mesure principale de la page (la couleur suit la mesure).
const TONE_COLOR: Record<HeroTone, string> = {
  heat: "--series-3",
  dhw: "--series-2",
  energy: "--series-1",
  home: "--series-7",
  weather: "--series-1",
  history: "--series-1",
  system: "--text-3",
};

/** Petites illustrations au trait, une par thème (décoratives). */
function Art({ tone }: { tone: HeroTone }) {
  const common = { viewBox: "0 0 200 140", className: "ds-hero-art", "aria-hidden": true } as const;
  switch (tone) {
    case "heat":
      return (
        <svg {...common}>
          <rect x="30" y="52" width="104" height="66" rx="8" />
          {[46, 64, 82, 100, 118].map((x) => (
            <line key={x} x1={x} y1="58" x2={x} y2="112" />
          ))}
          <path d="M50 40c-6-8 6-12 0-20M82 40c-6-8 6-12 0-20M114 40c-6-8 6-12 0-20" />
          <path d="M162 98V34a10 10 0 0 1 20 0v64a16 16 0 1 1-20 0z" />
          <line x1="172" y1="60" x2="172" y2="104" className="strong" />
        </svg>
      );
    case "dhw":
      return (
        <svg {...common}>
          <rect x="60" y="14" width="56" height="116" rx="28" />
          <path d="M60 64h56" />
          <path d="M150 48s14 16 14 26a14 14 0 0 1-28 0c0-10 14-26 14-26z" className="strong" />
          <path d="M30 96s9 10 9 16a9 9 0 0 1-18 0c0-6 9-16 9-16z" />
        </svg>
      );
    case "energy":
      return (
        <svg {...common}>
          <path d="M108 10 74 74h28l-10 56 40-72h-28z" className="strong" />
          <line x1="20" y1="128" x2="180" y2="128" />
          <rect x="24" y="96" width="14" height="32" rx="3" />
          <rect x="44" y="80" width="14" height="48" rx="3" />
          <rect x="146" y="88" width="14" height="40" rx="3" />
          <rect x="166" y="70" width="14" height="58" rx="3" />
        </svg>
      );
    case "home":
      return (
        <svg {...common}>
          <rect x="24" y="30" width="62" height="96" rx="8" />
          <circle cx="55" cy="84" r="22" />
          <circle cx="55" cy="84" r="12" className="strong" />
          <line x1="24" y1="50" x2="86" y2="50" />
          <rect x="112" y="14" width="64" height="112" rx="8" />
          <line x1="112" y1="56" x2="176" y2="56" />
          <line x1="124" y1="30" x2="124" y2="44" className="strong" />
          <line x1="124" y1="68" x2="124" y2="90" className="strong" />
        </svg>
      );
    case "weather":
      return (
        <svg {...common}>
          <path d="M44 100h82a24 24 0 0 0 3-47.8A34 34 0 0 0 62 46a27 27 0 0 0-18 54z" />
          <path d="M154 60V30a9 9 0 0 1 18 0v30a15 15 0 1 1-18 0z" />
          <line x1="163" y1="44" x2="163" y2="72" className="strong" />
          <path d="M60 116v10M84 116v14M108 116v10" className="strong" />
        </svg>
      );
    case "history":
      return (
        <svg {...common}>
          <path d="M20 120h164M20 120V18" />
          <path d="M28 96l30-24 26 14 32-40 26 18 34-38" className="strong" />
          <circle cx="116" cy="46" r="5" className="strong" />
        </svg>
      );
    case "system":
      return (
        <svg {...common}>
          <path d="M60 58a26 26 0 0 1 50-8 20 20 0 1 1 6 40H62a18 18 0 0 1-2-32z" />
          <rect x="120" y="80" width="56" height="20" rx="4" />
          <rect x="120" y="104" width="56" height="20" rx="4" />
          <circle cx="132" cy="90" r="3" className="strong" />
          <circle cx="132" cy="114" r="3" className="strong" />
        </svg>
      );
  }
}

/**
 * Bandeau d'une page de thème : phrase de résumé en police d'affichage, statut, chiffres clés et illustration au
 * trait, teinté de la couleur de la mesure principale. Remplace la rangée de chiffres clés en tête de page.
 */
export function TopicHero({
  tone,
  sentence,
  status,
  children,
}: {
  tone: HeroTone;
  sentence: ReactNode;
  status?: ReactNode;
  /** Chiffres clés (`Figure`). */
  children?: ReactNode;
}) {
  const style = { "--hero": `var(${TONE_COLOR[tone]})` } as CSSProperties;
  return (
    <section className={`ds-hero ${tone}`} style={style}>
      <div className="ds-hero-top">
        <div className="ds-hero-text">
          <p className="ds-hero-sentence">{sentence}</p>
          {status}
        </div>
        <Art tone={tone} />
      </div>
      {children && <div className="ds-hero-figures">{children}</div>}
    </section>
  );
}

/** Chiffre clé : libellé, grand nombre et unité, ligne de contexte. */
export function Figure({
  label,
  icon,
  value,
  unit,
  meta,
  loading,
  className = "",
}: {
  label: ReactNode;
  icon?: ReactNode;
  value: ReactNode;
  unit?: string | null;
  meta?: ReactNode;
  loading?: boolean;
  className?: string;
}) {
  return (
    <div className={`ds-figure ${className}`.trim()}>
      <div className="ds-figure-label">
        {icon}
        {label}
      </div>
      {loading ? (
        <div className="ds-figure-value skeleton" aria-hidden />
      ) : (
        <div className="ds-figure-value">
          {value}
          {unit && value !== "—" && <span className="ds-unit">{unit}</span>}
        </div>
      )}
      {meta && <div className="ds-figure-meta">{meta}</div>}
    </div>
  );
}
