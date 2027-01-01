import type { ReactNode } from "react";

import { IconDrop, IconFlame } from "../components/icons";
import { PageHeader } from "../components/ui";
import {
  BigValue,
  DayBars,
  DayTimeline,
  Figure,
  Gauge,
  HourStrip,
  HouseScene,
  LegendItem,
  MetricTile,
  ProgressRing,
  RangeRow,
  SectionTitle,
  SkyHero,
  SplitBar,
  Status,
  Surface,
  SurfaceHead,
  TopicHero,
} from "../ds";
import { formatClock } from "../lib/format";

// Vitrine du design system. Toutes les valeurs ci-dessous sont des EXEMPLES d'affichage, pas des mesures :
// elles ne sont jamais enregistrées ni mélangées aux données réelles.

const H = 3600;
const DAY0 = Date.UTC(2026, 0, 15, 23) / 1000; // minuit (Paris) d'une journée d'exemple
const at = (h: number) => DAY0 + h * H;

const TOKENS: [string, string][] = [
  ["--bg", "Fond"],
  ["--surface", "Surface"],
  ["--surface-2", "Surface 2"],
  ["--text", "Texte"],
  ["--text-2", "Texte 2"],
  ["--accent", "Accent"],
  ["--series-1", "Chauffage, extérieur"],
  ["--series-2", "Eau chaude"],
  ["--series-3", "Séjour"],
  ["--series-7", "Appareils"],
  ["--scene-sky-night", "Ciel de nuit"],
  ["--scene-window", "Fenêtre chauffée"],
];

function Block({ title, children, note }: { title: string; children: ReactNode; note?: string }) {
  return (
    <section className="ds-doc-block">
      <SectionTitle>{title}</SectionTitle>
      {note && <p className="ds-text">{note}</p>}
      {children}
    </section>
  );
}

export function DesignSystem() {
  return (
    <>
      <PageHeader title="Design system" subtitle="Composants de l'interface (src/ds). Valeurs d'exemple, pas des mesures." />
      <div className="stack">
        <Block title="Jetons" note="Couleurs définies dans ds/tokens.css, redéfinies en thème sombre ; la couleur suit la mesure, jamais son rang.">
          <div className="ds-doc-tokens">
            {TOKENS.map(([v, label]) => (
              <div key={v} className="ds-doc-token">
                <span style={{ background: `var(${v})` }} aria-hidden />
                <b>{label}</b>
                <code>{v}</code>
              </div>
            ))}
          </div>
        </Block>

        <Block title="Typographie">
          <Surface>
            <BigValue value="20,4" unit="°C" size="xl" />
            <BigValue value="52" unit="°C" size="l" />
            <BigValue value="412" unit="kWh" size="m" />
            <p className="ds-text">
              Chiffres en <b>Space Grotesk</b>, texte en <b>Inter</b> (polices embarquées, aucun appel externe).
            </p>
          </Surface>
        </Block>

        <Block title="Bandeau de page" note="En tête des pages de thème : phrase de résumé, statut, chiffres clés ; teinte et illustration selon le thème.">
          <TopicHero tone="heat" sentence="Exemple : il fait 20,4 °C, la consigne est atteinte." status={<Status tone="good">Consigne atteinte</Status>}>
            <Figure label="Ambiance" value="20,4" unit="°C" meta="consigne 20 °C" />
            <Figure label="Prochain changement" value="17" unit="°C" meta="à 22:30" />
            <Figure label="Extérieur" value="3,1" unit="°C" meta="minimum 24 h 0,4 °C" />
          </TopicHero>
          <div className="home-cards">
            <TopicHero tone="dhw" sentence="Eau chaude prête." />
            <TopicHero tone="energy" sentence="412 kWh ce mois-ci." />
            <TopicHero tone="home" sentence="Le lave-linge tourne." />
            <TopicHero tone="weather" sentence="Il fait 6,5° dehors. L'air est sain partout." />
          </div>
        </Block>

        <Block title="Statuts" note="Toujours une icône et un libellé, jamais la couleur seule.">
          <div className="ds-doc-row">
            <Status tone="good">Consigne atteinte</Status>
            <Status tone="info">En chauffe</Status>
            <Status tone="warning">Porte ouverte</Status>
            <Status tone="critical">Collecte arrêtée</Status>
            <Status tone="neutral">Hors ligne</Status>
          </div>
        </Block>

        <Block title="Surfaces">
          <div className="home-cards">
            <Surface>
              <SurfaceHead icon={<IconFlame size={18} style={{ color: "var(--series-3)" }} />} title="Surface" aside={<Status tone="good">Statut</Status>} />
              <BigValue value="20,4" unit="°C" />
              <p className="ds-text">
                Texte de contexte avec <b>valeur</b>.
              </p>
              <a className="ds-link" href="#tokens">
                Lien →
              </a>
            </Surface>
            <Surface to="/design" tint="--series-2">
              <SurfaceHead icon={<IconDrop size={18} style={{ color: "var(--series-2)" }} />} title="Surface teintée et cliquable" />
              <BigValue value="52" unit="°C" />
            </Surface>
            <Surface>
              <SurfaceHead title="Répartition" />
              <SplitBar
                label="Exemple"
                parts={[
                  { key: "a", label: "Chauffage", value: 338, color: "--series-1", display: "338 kWh" },
                  { key: "b", label: "Eau chaude", value: 74, color: "--series-2", display: "74 kWh" },
                ]}
              />
              <div className="ds-legend">
                <LegendItem color="--series-3" shape="line">
                  Courbe
                </LegendItem>
                <LegendItem color="--series-7" shape="dot">
                  Appareil
                </LegendItem>
              </div>
            </Surface>
          </div>
        </Block>

        <Block title="Cadrans et progression">
          <div className="home-cards">
            <Surface tint="--series-4">
              <Gauge value={20.4} min={14} max={26} setpoint={20} color="--series-4" display="20,4°" caption="consigne 20°" label="Exemple de cadran : 20,4 °C, consigne 20 °C" />
            </Surface>
            <Surface tint="--series-2">
              <Gauge value={52} min={30} max={60} setpoint={55} color="--series-2" display="52°" caption="consigne 55°" label="Exemple de cadran : 52 °C, consigne 55 °C" />
            </Surface>
            <Surface>
              <div className="ds-doc-row">
                <ProgressRing value={0.6} label="Exemple, 60 %" />
                <ProgressRing value={0.25} label="Exemple, 25 %" color="--series-1" size={44} />
              </div>
            </Surface>
          </div>
        </Block>

        <Block title="Scène « maison »" note="Dessin complet dès 700 px ; en dessous, dessin simplifié et tuiles. Ciel de jour ou de nuit selon l'heure de Paris.">
          <HouseScene
            night
            summary="Exemple : la maison est au chaud, la PAC chauffe."
            status={
              <Status tone="good" onDark>
                Tout fonctionne
              </Status>
            }
            label="Exemple de scène"
            room={{ value: "20,4°", setpoint: "20°", heating: true }}
            outdoor="3,1°"
            dhw={{ value: "52°", heating: false }}
            heatPump={{ active: true, label: "en marche · départ 38°" }}
            washer={{ label: "→ 19:25", active: true, progress: 0.6 }}
            dishwasher={{ label: "", active: false }}
            fridge={{ label: "4°" }}
            tiles={
              <>
                <MetricTile label="Séjour" value="20,4°" meta="consigne 20°" tone="good" />
                <MetricTile label="Eau chaude" value="52°" tone="dhw" />
                <MetricTile label="Dehors" value="3,1°" />
                <MetricTile label="Pompe à chaleur" value="En marche" meta="départ 38°" tone="heat" />
              </>
            }
          />
          <HouseScene night={false} summary="Exemple de jour : PAC à l'arrêt." label="Exemple de scène de jour" room={{ value: "19,8°", heating: false }} outdoor="11°" heatPump={{ active: false, label: "à l'arrêt" }} />
        </Block>

        <Block title="Météo" note="Bandeau du ciel, heure par heure (trou hachuré, vue tableau), jour sur une échelle commune.">
          <SkyHero kicker="Exemple · Éclaircies" value="8°" source="Prévision" details="de 5° à 9°" sentence="Pluie de 14 h à 17 h." />
          <HourStrip
            title="Exemple"
            columns={[
              { key: "a", label: "12 h", icon: null, sky: "Couvert", temperature: 8, rain: 0 },
              { key: "b", label: "13 h", icon: null, sky: "Pluie", temperature: 9, rain: 1.2 },
              null,
              { key: "c", label: "18 h", icon: null, sky: "Couvert", temperature: 7, rain: 0, night: true },
            ]}
          />
          <Surface>
            <RangeRow name="Demain" meta="sec" icon={null} min={3} max={10} scale={{ lo: 0, hi: 12 }}>
              <span>Détail du jour</span>
            </RangeRow>
          </Surface>
        </Block>

        <Block title="Frise de la journée" note="Segments par activité, heures creuses en fond, trous hachurés, repère « maintenant », vue tableau.">
          <DayTimeline
            title="Exemple"
            from={at(0)}
            to={at(24)}
            now={at(18.67)}
            ticks={[0, 6, 12, 18, 24].map((h) => ({ at: at(h), label: `${h} h` }))}
            offPeak={[
              { start: at(1.63), end: at(6.63) },
              { start: at(14.13), end: at(17.13) },
            ]}
            gaps={[{ start: at(10.3), end: at(11.5) }]}
            lanes={[
              { key: "h", label: "Chauffage", color: "--series-1", segments: [{ start: at(0), end: at(1.3) }, { start: at(5.5), end: at(9.2) }, { start: at(16.9), end: at(18.67) }] },
              { key: "d", label: "Eau chaude", color: "--series-2", segments: [{ start: at(14.1), end: at(14.73) }], note: "14:06" },
              { key: "w", label: "Lave-linge", color: "--series-7", segments: [{ start: at(18.08), end: at(18.67) }, { start: at(18.67), end: at(19.42), planned: true }], note: "fin 19:25" },
            ]}
            lines={{
              label: "Températures",
              unit: "°C",
              series: [
                { key: "r", label: "Séjour", color: "--series-3", current: "20,4 °C", runs: [[[at(0), 19.6], [at(6), 19.1], [at(10.3), 20.1]], [[at(11.5), 20.2], [at(18.6), 20.4]]] },
                { key: "o", label: "Extérieur", color: "--series-1", current: "3,1 °C", runs: [[[at(0), 2.1], [at(7), 0.6], [at(10.3), 5]], [[at(11.5), 6.4], [at(15), 7.8], [at(18.6), 3.1]]] },
              ],
            }}
            formatTime={formatClock}
          />
        </Block>

        <Block title="Quantités de la journée" note="Même axe que la frise ; une barre par heure, échelle propre à chaque ligne (le total dit combien), énergie non répartie hachurée, vue tableau.">
          <DayBars
            title="Exemple"
            from={at(0)}
            to={at(24)}
            now={at(18.67)}
            ticks={[0, 6, 12, 18, 24].map((h) => ({ at: at(h), label: `${h} h` }))}
            offPeak={[{ start: at(1.63), end: at(6.63) }]}
            lanes={[
              { key: "h", label: "Chauffage", color: "--series-1", total: "11,4 kWh", bars: [2, 2.4, 2.2, 1.8, 1.6, 1.4].map((value, h) => ({ start: at(h), end: at(h + 1), value })) },
              { key: "d", label: "Eau chaude", color: "--series-2", total: "≥ 0,9 kWh", unknown: [{ start: at(6), end: at(13) }], bars: [{ start: at(14), end: at(15), value: 0.9 }] },
              { key: "w", label: "Lave-linge", color: "--series-5", total: "0,7 kWh", bars: [0.2, 0.5].map((value, h) => ({ start: at(9 + h), end: at(10 + h), value })) },
            ]}
            formatHour={formatClock}
            formatValue={(v) => `${v.toLocaleString("fr-FR")} kWh`}
          />
        </Block>
      </div>
    </>
  );
}
