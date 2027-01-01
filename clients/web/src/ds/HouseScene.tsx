import type { ReactNode } from "react";

import { clamp01 } from "./geometry";

export interface SceneAppliance {
  label: string;
  active: boolean;
  progress?: number | null;
}

export interface HouseSceneProps {
  night: boolean;
  /** Résumé en une phrase, au-dessus du dessin. */
  summary: ReactNode;
  /** Pastille d'état (lien vers Système si problème). */
  status?: ReactNode;
  room?: { value: string; setpoint?: string; heating: boolean };
  outdoor?: string;
  dhw?: { value: string; heating: boolean };
  heatPump?: { active: boolean; label: string };
  washer?: SceneAppliance;
  dishwasher?: SceneAppliance;
  fridge?: { label: string };
  /** Tuiles chiffrées affichées sous le dessin simplifié (téléphone). */
  tiles?: ReactNode;
  /** Description de la scène pour les lecteurs d'écran. */
  label: string;
}

const STARS: [number, number, number][] = [
  [120, 60, 1.6],
  [210, 110, 1.2],
  [330, 40, 1.4],
  [610, 52, 1.2],
  [740, 96, 1.6],
  [960, 150, 1.2],
  [60, 170, 1.2],
];

function Sky({ night, cx, cy, r }: { night: boolean; cx: number; cy: number; r: number }) {
  return night ? (
    <>
      <g className="sc-stars">
        {STARS.map(([x, y, s]) => (
          <circle key={`${x}-${y}`} cx={x * (cx / 880)} cy={y * (cy / 70)} r={s} />
        ))}
      </g>
      <circle cx={cx} cy={cy} r={r} className="sc-moon" />
      <circle cx={cx + r * 0.5} cy={cy - r * 0.35} r={r * 0.92} className="sc-sky-fill" />
    </>
  ) : (
    <circle cx={cx} cy={cy} r={r} className="sc-sun" />
  );
}

/** Ventilateur de l'unité extérieure ; tourne (doucement) quand la PAC chauffe. */
function Fan({ cx, cy, r, active }: { cx: number; cy: number; r: number; active: boolean }) {
  return (
    <g className={`sc-fan${active ? " spinning" : ""}`} style={{ transformOrigin: `${cx}px ${cy}px` }}>
      <circle cx={cx} cy={cy} r={r} />
      <path d={`M${cx} ${cy - r}v${2 * r}M${cx - r} ${cy}h${2 * r}M${cx - r * 0.7} ${cy - r * 0.7}l${1.4 * r} ${1.4 * r}M${cx + r * 0.7} ${cy - r * 0.7}l${-1.4 * r} ${1.4 * r}`} />
    </g>
  );
}

function FullScene(p: HouseSceneProps) {
  const ring = clamp01(p.washer?.progress ?? 0) * 100;
  return (
    <svg viewBox="0 0 1000 430" className="ds-scene-svg full" role="img" aria-label={p.label}>
      <Sky night={p.night} cx={880} cy={70} r={24} />
      <rect x="0" y="392" width="1000" height="40" className="sc-ground" />
      {p.outdoor && (
        <g transform="translate(40 268)">
          <path d="M8 26a14 14 0 0 1 26-6 10 10 0 0 1 14 12H10a8 8 0 0 1-2-6z" className="sc-stroke" />
          <text x="0" y="76" className="sc-label">DEHORS</text>
          <text x="0" y="116" className="sc-value">{p.outdoor}</text>
        </g>
      )}
      <polygon points="190,198 480,64 770,198" className="sc-roof" />
      <rect x="206" y="194" width="548" height="198" className="sc-wall" />
      <line x1="466" y1="196" x2="466" y2="392" className="sc-line" />
      <line x1="612" y1="196" x2="612" y2="392" className="sc-line" />
      {/* Séjour : la fenêtre s'éclaire quand la maison chauffe */}
      <rect x="228" y="216" width="216" height="74" rx="4" className={`sc-window${p.room?.heating ? " lit" : ""}`} />
      <line x1="336" y1="216" x2="336" y2="290" className="sc-window-bar" />
      {p.room && (
        <>
          <text x="230" y="324" className="sc-label">SÉJOUR</text>
          <text x="228" y="372" className="sc-value big">{p.room.value}</text>
          {p.room.setpoint && (
            <text x="316" y="324" className="sc-meta good">consigne {p.room.setpoint}</text>
          )}
        </>
      )}
      {/* Cuisine */}
      <text x="482" y="224" className="sc-label">CUISINE</text>
      {p.fridge && (
        <>
          <rect x="486" y="250" width="40" height="120" rx="5" className="sc-stroke strong" />
          <line x1="486" y1="290" x2="526" y2="290" className="sc-stroke strong" />
          <text x="490" y="388" className="sc-meta">{p.fridge.label}</text>
        </>
      )}
      {p.dishwasher && (
        <>
          <rect x="540" y="318" width="54" height="52" rx="4" className={`sc-stroke${p.dishwasher.active ? " appliance" : ""}`} />
          <line x1="548" y1="330" x2="586" y2="330" className={`sc-stroke${p.dishwasher.active ? " appliance" : ""}`} />
          {p.dishwasher.active && <text x="536" y="306" className="sc-meta appliance">{p.dishwasher.label}</text>}
        </>
      )}
      {/* Buanderie : ballon d'eau chaude (couleur = eau chaude, jamais un niveau : le volume n'est pas mesuré) */}
      <text x="626" y="224" className="sc-label">BUANDERIE</text>
      {p.dhw && (
        <>
          <rect x="630" y="240" width="40" height="130" rx="20" className={`sc-tank${p.dhw.heating ? " heating" : ""}`} />
          <text x="650" y="314" textAnchor="middle" className="sc-tank-value">{p.dhw.value}</text>
        </>
      )}
      {p.washer && (
        <>
          <rect x="688" y="300" width="52" height="70" rx="6" className="sc-stroke strong" />
          <circle cx="714" cy="338" r="17" className="sc-drum" />
          {p.washer.active && (
            <circle cx="714" cy="338" r="17" pathLength={100} strokeDasharray={`${ring} 100`} transform="rotate(-90 714 338)" className="sc-drum-fill" />
          )}
          {p.washer.active && <text x="742" y="292" textAnchor="end" className="sc-meta appliance">{p.washer.label}</text>}
        </>
      )}
      {/* Pompe à chaleur */}
      {p.heatPump && (
        <>
          <path d="M754 360 H812" className={`sc-pipe${p.heatPump.active ? " active" : ""}`} />
          <path d="M754 376 H812" className={`sc-pipe back${p.heatPump.active ? " active" : ""}`} />
          <rect x="812" y="318" width="132" height="74" rx="8" className="sc-unit" />
          <Fan cx={852} cy={355} r={26} active={p.heatPump.active} />
          <line x1="896" y1="336" x2="930" y2="336" className="sc-grill" />
          <line x1="896" y1="350" x2="930" y2="350" className="sc-grill" />
          <line x1="896" y1="364" x2="930" y2="364" className="sc-grill" />
          <text x="812" y="264" className="sc-label">POMPE À CHALEUR</text>
          <circle cx="819" cy="292" r="6" className={`sc-dot${p.heatPump.active ? " active" : ""}`} />
          <text x="832" y="298" className="sc-meta strong">{p.heatPump.label}</text>
        </>
      )}
    </svg>
  );
}

/** Version téléphone : même maison, sans texte (illisible à cette taille) ; les chiffres sont dans les tuiles. */
function CompactScene(p: HouseSceneProps) {
  return (
    <svg viewBox="0 0 400 190" className="ds-scene-svg compact" aria-hidden>
      <Sky night={p.night} cx={352} cy={38} r={15} />
      <rect x="0" y="168" width="400" height="22" className="sc-ground" />
      <polygon points="40,96 170,36 300,96" className="sc-roof" />
      <rect x="52" y="94" width="236" height="74" className="sc-wall" />
      <line x1="164" y1="95" x2="164" y2="168" className="sc-line" />
      <line x1="226" y1="95" x2="226" y2="168" className="sc-line" />
      <rect x="64" y="104" width="88" height="34" rx="3" className={`sc-window${p.room?.heating ? " lit" : ""}`} />
      {p.fridge && <rect x="174" y="112" width="16" height="50" rx="3" className="sc-stroke strong" />}
      {p.dishwasher && <rect x="196" y="138" width="22" height="24" rx="3" className={`sc-stroke${p.dishwasher.active ? " appliance" : ""}`} />}
      {p.dhw && <rect x="234" y="104" width="16" height="58" rx="8" className={`sc-tank${p.dhw.heating ? " heating" : ""}`} />}
      {p.washer && (
        <>
          <rect x="256" y="132" width="24" height="30" rx="3" className="sc-stroke strong" />
          <circle cx="268" cy="148" r="7" className={p.washer.active ? "sc-drum-fill solid" : "sc-drum"} />
        </>
      )}
      {p.heatPump && (
        <>
          <path d="M288 156 H316" className={`sc-pipe${p.heatPump.active ? " active" : ""}`} />
          <rect x="316" y="136" width="58" height="32" rx="4" className="sc-unit" />
          <Fan cx={334} cy={152} r={11} active={p.heatPump.active} />
        </>
      )}
    </svg>
  );
}

/**
 * Scène « maison » : coupe stylisée (séjour, cuisine, buanderie, unité extérieure) où chaque mesure est à sa place.
 * Ciel de jour ou de nuit selon l'heure de Paris. Dessin complet dès 700 px, simplifié + tuiles en dessous.
 */
export function HouseScene(p: HouseSceneProps) {
  return (
    <section className={`ds-scene${p.night ? " night" : " day"}`} aria-label="La maison en ce moment">
      <div className="ds-scene-head">
        <p className="ds-scene-summary">{p.summary}</p>
        {p.status}
      </div>
      <FullScene {...p} />
      <CompactScene {...p} />
      {p.tiles && <div className="ds-scene-tiles">{p.tiles}</div>}
    </section>
  );
}
