import { Link } from "react-router-dom";

import { useCycles, useEquipment, useLatest } from "../api/hooks";
import type { Latest } from "../api/types";
import { Sparkline } from "../components/charts";
import { ConsumptionCard } from "../components/ConsumptionCard";
import { ApplianceCard, metricsOf } from "../components/home";
import { IconAppliances, IconDrop, IconFlame } from "../components/icons";
import { useNextChange } from "../components/ScheduleCard";
import { useSystemState } from "../components/StatusBanner";
import { ErrorState, PageHeader, Status, ValueText } from "../components/ui";
import { dhwState, reached } from "../lib/comfort";
import { formatAge, formatClock, formatDuration, formatLatest, formatNumber } from "../lib/format";
import { homeAppliances, isNoteworthy } from "../lib/home";
import { findMetric, indexLatest } from "../lib/latest";
import { useTrends } from "../lib/useTrends";

const WEEK = 7 * 86_400;
const today = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long" });

function num(l: Latest | undefined): number | null {
  return l && typeof l.value === "number" ? l.value : null;
}

/** Pastille d'état : verte et discrète si tout va bien, sinon lien vers la page Système. */
function SystemPill() {
  const { loading, problem } = useSystemState();
  if (loading) return null;
  if (!problem) return <Status tone="good">Tout fonctionne</Status>;
  return (
    <Link to="/systeme" className="pill-link">
      <Status tone={problem.tone}>À vérifier : voir le système</Status>
    </Link>
  );
}

function ComfortCard({ index }: { index: Map<string, Latest> }) {
  const room = findMetric(index, "room_temperature");
  const setpoint = findMetric(index, "room_setpoint");
  const outdoor = findMetric(index, "outdoor_temperature");
  const ongoing = findMetric(index, "heating_ongoing");
  const errors = num(findMetric(index, "active_errors")) ?? 0;
  const next = useNextChange();
  const trend = useTrends([{ equipment: room?.equipment ?? "room_1", metric: "room_temperature" }]);
  const t = num(room);
  const sp = num(setpoint);

  return (
    <section className="card card-col home-card">
      <div className="card-head">
        <h2 className="card-title with-icon">
          <IconFlame size={17} style={{ color: "var(--series-3)" }} />
          Confort
        </h2>
        {errors > 0 ? (
          <Status tone="critical">{errors > 1 ? `${errors} erreurs` : "1 erreur"}</Status>
        ) : ongoing?.value === true ? (
          <Status tone="info">Chauffe en cours</Status>
        ) : reached(t, sp) === null ? null : reached(t, sp) ? (
          <Status tone="good">Consigne atteinte</Status>
        ) : (
          <Status tone="info">En dessous de la consigne</Status>
        )}
      </div>
      <div className="home-main">
        <div>
          <div className="hero-value">
            <ValueText value={room} />
          </div>
          <div className="meta">
            Consigne <b>{formatLatest(setpoint)}</b>
            {next && (
              <>
                {" "}
                · passe à <b>{next}</b>
              </>
            )}
          </div>
        </div>
        <figure className="home-spark">
          <Sparkline series={trend.get(`${room?.equipment ?? "room_1"}/room_temperature`)} height={48} />
          <figcaption>
            <span>il y a 24 h</span>
            <span>maintenant</span>
          </figcaption>
        </figure>
      </div>
      <div className="card-foot home-foot">
        {outdoor && (
          <span>
            Extérieur <b>{formatLatest(outdoor)}</b>
          </span>
        )}
        {ongoing && (
          <span>
            Chauffe <b>{ongoing.value === true ? "en cours" : "à l'arrêt"}</b>
          </span>
        )}
        <Link to="/chauffage" className="card-link">
          Chauffage →
        </Link>
      </div>
    </section>
  );
}

function HotWaterCard({ index }: { index: Map<string, Latest> }) {
  const temp = findMetric(index, "dhw_temperature");
  const setpoint = findMetric(index, "dhw_setpoint");
  const on = findMetric(index, "dhw_on");
  const trend = useTrends([{ equipment: "dhw", metric: "dhw_temperature" }]);
  const to = Math.floor(Date.now() / 600_000) * 600;
  const cycles = useCycles(to - WEEK, to);
  const last = cycles.data?.at(-1);
  const t = num(temp);
  const sp = num(setpoint);

  const state = dhwState(typeof on?.value === "boolean" ? on.value : null, last?.ongoing === true, t, sp);
  const status = state ? <Status tone={DHW_TONE[state].tone}>{DHW_TONE[state].label}</Status> : null;

  return (
    <section className="card card-col home-card">
      <div className="card-head">
        <h2 className="card-title with-icon">
          <IconDrop size={17} style={{ color: "var(--series-2)" }} />
          Eau chaude
        </h2>
        {status}
      </div>
      <div className="home-main">
        <div>
          <div className="hero-value">
            <ValueText value={temp} />
          </div>
          <div className="meta">
            Consigne <b>{formatLatest(setpoint)}</b>
          </div>
        </div>
        <figure className="home-spark">
          <Sparkline series={trend.get("dhw/dhw_temperature")} height={48} />
          <figcaption>
            <span>il y a 24 h</span>
            <span>maintenant</span>
          </figcaption>
        </figure>
      </div>
      <div className="card-foot home-foot">
        {cycles.isPending ? (
          <span />
        ) : last ? (
          <span>
            {last.ongoing ? "Chauffe en cours depuis" : "Dernière chauffe"}{" "}
            <b>
              {formatClock(last.start)}
              {!last.ongoing && last.duration_seconds !== null && ` · ${formatDuration(last.duration_seconds)}`}
              {!last.ongoing && last.energy_wh !== null && ` · ${formatNumber(last.energy_wh / 1000, "kWh")}`}
            </b>
          </span>
        ) : (
          <span>Aucune chauffe sur 7 jours</span>
        )}
        <Link to="/ecs" className="card-link">
          Eau chaude →
        </Link>
      </div>
    </section>
  );
}

const DHW_TONE = {
  off: { tone: "critical", label: "Désactivée" },
  heating: { tone: "info", label: "En chauffe" },
  ready: { tone: "good", label: "Prête" },
  below: { tone: "info", label: "En dessous de la consigne" },
} as const;

const listFormat = new Intl.ListFormat("fr-FR", { style: "long", type: "conjunction" });

/** Électroménager : seuls les appareils qui ont quelque chose à dire ont une carte ; les autres tiennent en une ligne. */
function NowSection({ index }: { index: Map<string, Latest> }) {
  const equipment = useEquipment();
  const appliances = homeAppliances(equipment.data);
  if (appliances.length === 0) return null;
  const active = appliances.filter((a) => isNoteworthy(a, metricsOf(index, a.id)));
  const quiet = appliances.filter((a) => !active.includes(a));
  const offline = quiet.filter((a) => a.available === false);
  const resting = quiet.filter((a) => a.available !== false);
  const sentence = [
    resting.length ? `${listFormat.format(resting.map((a) => a.label))} au repos` : null,
    offline.length ? `${listFormat.format(offline.map((a) => a.label))} hors ligne` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section className="stack tight">
      <div className="section-title">
        <h2>En ce moment</h2>
        <Link to="/appareils" className="card-link">
          Tous les appareils →
        </Link>
      </div>
      <div className="grid-appliances">
        {active.map((a) => (
          <ApplianceCard key={a.id} equipment={a} index={index} />
        ))}
        {quiet.length > 0 && (
          <div className="quiet-card">
            <IconAppliances />
            <span>{sentence}</span>
          </div>
        )}
      </div>
    </section>
  );
}

export function Overview() {
  const latest = useLatest();
  const index = indexLatest(latest.data);
  const loading = latest.isPending;
  const updated = latest.data?.length ? Math.min(...latest.data.map((l) => l.age_seconds)) : null;
  const date = today.format(new Date());

  return (
    <>
      <PageHeader
        title="Maison"
        subtitle={`${date.charAt(0).toUpperCase() + date.slice(1)} · ${
          updated !== null ? `dernière mesure ${formatAge(updated)}` : "en attente des premières mesures"
        }`}
        actions={<SystemPill />}
      />
      {latest.isError && <ErrorState error={latest.error} />}
      <div className="stack">
        <div className="grid-2">
          {loading ? (
            <>
              <div className="card skeleton" style={{ minHeight: 240 }} />
              <div className="card skeleton" style={{ minHeight: 240 }} />
            </>
          ) : (
            <>
              <ComfortCard index={index} />
              <HotWaterCard index={index} />
            </>
          )}
        </div>
        <ConsumptionCard />
        <NowSection index={index} />
      </div>
    </>
  );
}
