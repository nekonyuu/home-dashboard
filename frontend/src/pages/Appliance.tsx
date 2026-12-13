import type { ReactNode } from "react";
import { Link, useParams } from "react-router-dom";

import { useAssignments, useEquipment, useLatest, useSeries } from "../api/hooks";
import type { Equipment, Latest } from "../api/types";
import { ChartCard } from "../components/charts";
import { ApplianceSwitcher, metricsOf, summaryOf } from "../components/home";
import { IconBolt, IconClock, IconDoor, IconThermo } from "../components/icons";
import { ErrorState, PageHeader, Segmented } from "../components/ui";
import { Figure, ProgressRing, Status, TopicHero } from "../ds";
import { applianceFacts, applianceSentence } from "../lib/appliances";
import { formatAge, formatNumberOnly, formatValue } from "../lib/format";
import { formatEnergyDay, formatPower, plugFor, plugReadings, plugsOf } from "../lib/plugs";
import { RESERVED, homeAppliances } from "../lib/home";
import { indexLatest } from "../lib/latest";
import { usePreset } from "../lib/usePreset";
import "./Pages.css";

type Get = (metric: string) => Latest | undefined;

/** Valeur et unité d'une mesure pour un chiffre clé (« — » si absente). */
function parts(l: Latest | undefined): { value: string; unit?: string | null } {
  if (!l) return { value: "—" };
  if (typeof l.value === "number" && !l.display && l.unit) return { value: formatNumberOnly(l.value, l.unit), unit: l.unit };
  return { value: formatValue(l.value, l.unit, l.display) };
}

interface Fig {
  label: string;
  metric: string;
  icon?: ReactNode;
  meta?: string;
  /** Valeur conservée même hors ligne (réglage, compteur), pas un état. */
  stable?: boolean;
}

function figuresFor(equipment: Equipment, get: Get): Fig[] {
  if (equipment.kind === "fridge") {
    return [
      { label: "Réfrigérateur", metric: "fridge_setpoint", icon: <IconThermo size={15} />, meta: "consigne", stable: true },
      { label: "Congélateur", metric: "freezer_setpoint", icon: <IconThermo size={15} />, meta: "consigne", stable: true },
      { label: "Porte ouverte", metric: "door_open", icon: <IconDoor size={15} /> },
      { label: "Mode express", metric: "express_mode" },
      { label: "Mode éco", metric: "eco_mode" },
    ];
  }
  const isDish = equipment.kind === "dishwasher";
  return [
    { label: "État du cycle", metric: "run_state" },
    ...(get("run_state")?.value === RESERVED
      ? [{ label: isDish ? "Départ différé dans" : "Fin différée dans", metric: isDish ? "delay_start_minutes" : "delay_end_minutes", icon: <IconClock size={15} /> }]
      : []),
    { label: "Temps restant", metric: "remaining_minutes", icon: <IconClock size={15} /> },
    { label: "Durée du cycle", metric: "total_minutes" },
    ...(isDish
      ? [
          { label: "Programme", metric: "course" },
          { label: "Porte ouverte", metric: "door_open", icon: <IconDoor size={15} /> },
          { label: "Liquide de rinçage à remplir", metric: "rinse_refill" },
        ]
      : [
          { label: "Cycles effectués", metric: "cycle_count", stable: true },
          { label: "Pilotage à distance", metric: "remote_control" },
        ]),
  ];
}

/** Consommation de la prise associée : puissance en direct et énergie du jour, « — » si la prise ne répond pas. */
function PlugFigure({ plug, get, loading }: { plug: Equipment; get: Get; loading: boolean }) {
  const { power, energyDay } = plugReadings(plug, get);
  const energy = energyDay === null ? null : formatEnergyDay(energyDay);
  return (
    <Figure
      label="Consommation"
      icon={<IconBolt size={15} />}
      value={power === null ? "—" : formatPower(power)}
      unit={power === null ? null : "W"}
      meta={energy ? `${energy.value} ${energy.unit} aujourd'hui` : `prise ${plug.label}`}
      loading={loading}
    />
  );
}

function Hero({
  equipment,
  get,
  loading,
  plug,
  plugGet,
}: {
  equipment: Equipment;
  get: Get;
  loading: boolean;
  plug?: Equipment;
  plugGet?: Get;
}) {
  const s = summaryOf(equipment, get);
  const offline = equipment.available === false;
  const anchor = get("run_state") ?? get("door_open");
  return (
    <TopicHero
      tone="home"
      sentence={loading ? "Lecture de l'état de l'appareil…" : applianceSentence(applianceFacts(equipment, get), equipment.last_seen)}
      status={
        <div className="pg-hero-status">
          {s.progress !== null && <ProgressRing value={s.progress} label="Progression du cycle" size={44} />}
          <Status tone={s.tone}>{s.status}</Status>
          {!offline && anchor && <span className="meta">Modifié {formatAge(anchor.age_seconds)}</span>}
        </div>
      }
    >
      {figuresFor(equipment, get).map((f) => {
        // hors ligne, pas de dernier état connu trompeur : seuls les réglages restent affichés
        const p = parts(offline && !f.stable ? undefined : get(f.metric));
        return <Figure key={f.metric} label={f.label} icon={f.icon} value={p.value} unit={p.unit} meta={f.meta} loading={loading} />;
      })}
      {plug && plugGet && <PlugFigure plug={plug} get={plugGet} loading={loading} />}
    </TopicHero>
  );
}

function History({ equipment, plug }: { equipment: Equipment; plug?: Equipment }) {
  const fridge = equipment.kind === "fridge";
  const period = usePreset(fridge ? "30j" : "7j");
  const requests = fridge
    ? [
        { equipment: equipment.id, metric: "fridge_setpoint" },
        { equipment: equipment.id, metric: "freezer_setpoint" },
      ]
    : [{ equipment: equipment.id, metric: "remaining_minutes" }];
  const { series, loading, error } = useSeries(requests, period.range);
  // une seule unité par graphique : la puissance de la prise a le sien
  const electricity = useSeries(plug ? [{ equipment: plug.id, metric: "power" }] : [], period.range);
  return (
    <>
      {error ? <ErrorState error={error} /> : null}
      <ChartCard
        title={fridge ? "Consignes" : "Activité"}
        subtitle={
          fridge
            ? "Réglages du réfrigérateur et du congélateur, en pointillé"
            : "Temps restant du cycle : chaque descente est un lavage, les trous sont des périodes sans donnée"
        }
        series={series}
        loading={loading}
        height={260}
        actions={<Segmented label="Période" options={period.options} value={period.id} onChange={period.setId} />}
      />
      {plug && (
        <ChartCard
          title="Consommation électrique"
          subtitle={`Puissance mesurée par la prise « ${plug.label} » : chaque pic est un lavage, les trous sont des périodes sans donnée`}
          series={electricity.series}
          loading={electricity.loading}
          height={220}
          step
          yFromZero
        />
      )}
    </>
  );
}

export function Appliance() {
  const { id } = useParams();
  const equipment = useEquipment();
  const latest = useLatest();
  const appliances = homeAppliances(equipment.data);
  const current = appliances.find((a) => a.id === id);
  const index = indexLatest(latest.data);
  const assignments = useAssignments();

  if (equipment.isPending) {
    return <div className="card skeleton" style={{ minHeight: 220 }} />;
  }
  if (!current) {
    return (
      <>
        <PageHeader title="Appareils" />
        <ApplianceSwitcher appliances={appliances} />
        <div className="card empty-state">
          <strong style={{ color: "var(--text-2)" }}>Appareil introuvable</strong>
          <Link to="/appareils">Retour aux appareils</Link>
        </div>
      </>
    );
  }
  const get = metricsOf(index, current.id);
  const plugId = plugFor(assignments.data, current.id);
  const plug = plugId ? (equipment.data ?? []).find((e) => e.id === plugId) : undefined;
  const hasFreePlug = !plug && plugsOf(equipment.data).length > 0 && current.kind !== "fridge";
  return (
    <>
      <PageHeader
        title={current.label}
        subtitle={current.last_seen ? `LG ThinQ · dernier échange ${formatAge(Date.now() / 1000 - current.last_seen)}` : "LG ThinQ"}
      />
      <ApplianceSwitcher appliances={appliances} />
      {latest.isError && <ErrorState error={latest.error} />}
      <div className="stack pg-detail">
        <Hero equipment={current} get={get} loading={latest.isPending} plug={plug} plugGet={plug ? metricsOf(index, plug.id) : undefined} />
        <History equipment={current} plug={plug} />
        {hasFreePlug && (
          <p className="meta">
            Aucune prise associée à cet appareil. <Link to="/appareils">Réglage des prises</Link>
          </p>
        )}
      </div>
    </>
  );
}
