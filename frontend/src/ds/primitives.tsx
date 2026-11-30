import type { CSSProperties, ReactNode } from "react";
import { Link } from "react-router-dom";

import { IconAlert, IconCheck, IconClock, IconOff } from "../components/icons";
import { clamp01, gaugeGeometry } from "./geometry";

export type Tone = "good" | "warning" | "critical" | "info" | "neutral";

const TONE_ICON: Record<Tone, ReactNode> = {
  good: <IconCheck size={14} />,
  warning: <IconAlert size={14} />,
  critical: <IconOff size={14} />,
  info: <IconClock size={14} />,
  neutral: null,
};

/** Statut : toujours icône + libellé, jamais la couleur seule. `onDark` : posé sur la scène ou un fond sombre. */
export function Status({ tone, children, onDark }: { tone: Tone; children: ReactNode; onDark?: boolean }) {
  return (
    <span className={`status ${tone === "neutral" ? "" : tone}${onDark ? " on-dark" : ""}`}>
      {TONE_ICON[tone]}
      {children}
    </span>
  );
}

/**
 * Surface : la carte du design system. `to` la rend cliquable (lien entier, cible ≥ 44 px) ;
 * `tint` teinte le fond d'une couleur de série (mode tablette).
 */
export function Surface({
  children,
  to,
  className = "",
  tint,
  label,
  as = "section",
}: {
  children: ReactNode;
  to?: string;
  className?: string;
  tint?: string;
  label?: string;
  as?: "section" | "div";
}) {
  const style = tint ? ({ "--tint": `var(${tint})` } as CSSProperties) : undefined;
  const cls = `card ds-surface${tint ? " tinted" : ""}${to ? " linked" : ""} ${className}`.trim();
  if (to)
    return (
      <Link to={to} className={cls} style={style} aria-label={label}>
        {children}
      </Link>
    );
  const Tag = as;
  return (
    <Tag className={cls} style={style} aria-label={label}>
      {children}
    </Tag>
  );
}

/** En-tête de surface : icône colorée, titre, statut à droite. */
export function SurfaceHead({ icon, title, aside }: { icon?: ReactNode; title: ReactNode; aside?: ReactNode }) {
  return (
    <div className="ds-head">
      <h2 className="ds-title">
        {icon}
        {title}
      </h2>
      {aside}
    </div>
  );
}

/** Grand chiffre : nombre en police d'affichage, unité plus petite et atténuée. */
export function BigValue({
  value,
  unit,
  size = "l",
  loading,
}: {
  value: ReactNode;
  unit?: string | null;
  size?: "xl" | "l" | "m";
  loading?: boolean;
}) {
  if (loading) return <div className={`ds-big ${size} skeleton`} aria-hidden />;
  return (
    <div className={`ds-big ${size}`}>
      {value}
      {unit && value !== "—" && <span className="ds-unit">{unit}</span>}
    </div>
  );
}

/** Pastille de couleur d'une série (légende). */
export function Swatch({ color, shape = "square" }: { color: string; shape?: "square" | "dot" | "line" }) {
  return <span className={`ds-swatch ${shape}`} style={{ background: `var(${color})` }} aria-hidden />;
}

export function LegendItem({ color, children, shape }: { color: string; children: ReactNode; shape?: "square" | "dot" | "line" }) {
  return (
    <span className="ds-legend-item">
      <Swatch color={color} shape={shape} />
      {children}
    </span>
  );
}

export interface SplitPart {
  key: string;
  label: string;
  value: number;
  color: string;
  display: string;
}

/** Barre de répartition (ex. chauffage / eau chaude) avec sa légende chiffrée. */
export function SplitBar({ parts, label }: { parts: SplitPart[]; label: string }) {
  const shown = parts.filter((p) => p.value > 0);
  return (
    <div className="ds-split">
      <div className="ds-split-bar" role="img" aria-label={`${label} : ${parts.map((p) => `${p.label} ${p.display}`).join(", ")}`}>
        {shown.map((p) => (
          <span key={p.key} style={{ flexGrow: p.value, background: `var(${p.color})` }} />
        ))}
      </div>
      <div className="ds-legend">
        {parts.map((p) => (
          <LegendItem key={p.key} color={p.color}>
            {p.label} <b>{p.display}</b>
          </LegendItem>
        ))}
      </div>
    </div>
  );
}

/** Anneau de progression (cycle d'un appareil). Rôle progressbar : la valeur est lue par les lecteurs d'écran. */
export function ProgressRing({
  value,
  label,
  color = "--series-7",
  size = 52,
}: {
  value: number;
  label: string;
  color?: string;
  size?: number;
}) {
  const pct = Math.round(clamp01(value) * 100);
  return (
    <svg
      className="ds-ring"
      width={size}
      height={size}
      viewBox="0 0 56 56"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
    >
      <circle cx="28" cy="28" r="23" className="ds-ring-track" />
      <circle
        cx="28"
        cy="28"
        r="23"
        pathLength={100}
        className="ds-ring-fill"
        style={{ stroke: `var(${color})` }}
        strokeDasharray={`${pct} 100`}
        transform="rotate(-90 28 28)"
      />
    </svg>
  );
}

/** Cadran de 270° avec repère de consigne ; le chiffre et la consigne sont au centre. */
export function Gauge({
  value,
  min,
  max,
  setpoint,
  color,
  display,
  caption,
  label,
}: {
  value: number | null;
  min: number;
  max: number;
  setpoint: number | null;
  color: string;
  display: ReactNode;
  caption?: ReactNode;
  label: string;
}) {
  const g = gaugeGeometry(value, min, max, setpoint);
  return (
    <div className="ds-gauge">
      <svg viewBox="0 0 200 200" role="img" aria-label={label}>
        <circle cx="100" cy="100" r="80" pathLength={100} className="ds-gauge-track" strokeDasharray="75 100" transform="rotate(135 100 100)" />
        {value !== null && (
          <circle
            cx="100"
            cy="100"
            r="80"
            pathLength={100}
            className="ds-gauge-fill"
            style={{ stroke: `var(${color})` }}
            strokeDasharray={`${(75 * g.fill).toFixed(2)} 100`}
            transform="rotate(135 100 100)"
          />
        )}
        {g.tick && <line {...g.tick} className="ds-gauge-tick" />}
      </svg>
      <div className="ds-gauge-center">
        <span className="ds-gauge-value">{display}</span>
        {caption && <span className="ds-gauge-caption">{caption}</span>}
      </div>
    </div>
  );
}

/** Tuile chiffrée de la scène (mobile) : libellé en capitales, chiffre, ligne de contexte. */
export function MetricTile({
  label,
  value,
  meta,
  to,
  tone,
}: {
  label: string;
  value: ReactNode;
  meta?: ReactNode;
  to?: string;
  tone?: "good" | "heat" | "dhw";
}) {
  const body = (
    <>
      <span className="ds-tile-label">{label}</span>
      <span className="ds-tile-value">{value}</span>
      {meta && <span className={`ds-tile-meta${tone ? ` ${tone}` : ""}`}>{meta}</span>}
    </>
  );
  return to ? (
    <Link to={to} className="ds-tile">
      {body}
    </Link>
  ) : (
    <div className="ds-tile">{body}</div>
  );
}

/** Titre de section avec lien optionnel à droite. */
export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="ds-section-title">
      <h2>{children}</h2>
      {action}
    </div>
  );
}
