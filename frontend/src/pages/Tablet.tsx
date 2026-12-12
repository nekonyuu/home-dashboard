import "./Tablet.css";

import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { makeQueryClient } from "../api/queryClient";
import { useCycles, useEnergy, useEquipment, useLatest } from "../api/hooks";
import type { Latest } from "../api/types";
import { ApplianceIcon, metricsOf, summaryOf } from "../components/home";
import { IconOutdoor } from "../components/icons";
import { useNextChange } from "../components/ScheduleCard";
import { useSystemState } from "../components/StatusBanner";
import { ErrorState } from "../components/ui";
import { useDayTimeline } from "../components/useDayTimeline";
import { BigValue, DayTimeline, Gauge, ProgressRing, SplitBar, Status, Surface } from "../ds";
import { formatClock, formatDay, formatDuration, formatLatest, formatNumber, formatNumberOnly } from "../lib/format";
import { homeAppliances } from "../lib/home";
import { findMetric, indexLatest } from "../lib/latest";
import { isoDay } from "../lib/range";
import { latestEnergyDay } from "../lib/tablet";

const clockFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
const dateFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long" });
const WEEK = 7 * 86_400;
// La tablette ne déclenche aucune relève du cloud : elle relit seulement les données du serveur, toutes les 5 minutes.
const TABLET_REFRESH_MS = 300_000;
const tabletClient = makeQueryClient(TABLET_REFRESH_MS);

function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function num(l: Latest | undefined): number | null {
  return l && typeof l.value === "number" ? l.value : null;
}

const deg = (v: number | null) => (v === null ? "—" : `${formatNumberOnly(v, "°C")}°`);

/** Pastille d'en-tête : « Tout fonctionne », sinon le problème (lien vers la page Système). */
function SystemStatus({ errors }: { errors: number }) {
  const { loading, problem } = useSystemState();
  if (errors > 0) return <Status tone="critical">{errors > 1 ? `${errors} erreurs PAC` : "1 erreur PAC"}</Status>;
  if (loading) return null;
  if (!problem) return <Status tone="good">Tout fonctionne</Status>;
  return (
    <Link to="/systeme" className="kiosk2-pill-link">
      <Status tone={problem.tone}>{problem.title.replace(/\.$/, "")}</Status>
    </Link>
  );
}

export function Tablet() {
  return (
    <QueryClientProvider client={tabletClient}>
      <TabletScreen />
    </QueryClientProvider>
  );
}

function TabletScreen() {
  const now = useNow();
  const latest = useLatest();
  const equipment = useEquipment();
  const energy = useEnergy(isoDay(now.getTime() - 31 * 86_400_000), isoDay(now.getTime()));
  const to = Math.floor(Date.now() / 600_000) * 600;
  const cycles = useCycles(to - WEEK, to);
  const next = useNextChange();
  const index = indexLatest(latest.data);
  const timeline = useDayTimeline(index, now.getTime());
  const appliances = homeAppliances(equipment.data);

  const room = findMetric(index, "room_temperature");
  const roomSetpoint = findMetric(index, "room_setpoint");
  const outdoor = findMetric(index, "outdoor_temperature");
  const heating = findMetric(index, "heating_ongoing");
  const flow = findMetric(index, "flow_temperature");
  const ret = findMetric(index, "return_temperature");
  const dhwTemp = findMetric(index, "dhw_temperature");
  const dhwSetpoint = findMetric(index, "dhw_setpoint");
  const errors = num(findMetric(index, "active_errors")) ?? 0;
  const day = latestEnergyDay(energy.data);
  const last = cycles.data?.at(-1);
  const heatingOn = heating?.value === true;

  return (
    <div className="theme-dark kiosk2">
      <header className="kiosk2-head">
        <div className="kiosk2-time">
          <span className="kiosk2-clock">{clockFmt.format(now)}</span>
          <span className="kiosk2-date">{dateFmt.format(now)}</span>
        </div>
        <div className="kiosk2-head-side">
          {outdoor && (
            <span className="kiosk2-outdoor">
              <IconOutdoor size={20} />
              Dehors <b>{deg(num(outdoor))}</b>
            </span>
          )}
          <SystemStatus errors={errors} />
          <Link to="/" className="kiosk2-exit">
            Quitter
          </Link>
        </div>
      </header>

      {latest.isError && <ErrorState error={latest.error} />}

      <div className="kiosk2-main">
        <Surface to="/chauffage" tint="--series-4" className="kiosk2-gauge-card" label="Séjour, voir le chauffage">
          <div className="kiosk2-card-head">
            <span className="kiosk2-card-title">Séjour</span>
            {heatingOn ? <Status tone="info">Chauffe en cours</Status> : <span className="kiosk2-muted">à l'arrêt</span>}
          </div>
          <Gauge
            value={num(room)}
            min={14}
            max={26}
            setpoint={num(roomSetpoint)}
            color="--series-4"
            display={deg(num(room))}
            caption={roomSetpoint ? `consigne ${deg(num(roomSetpoint))}` : undefined}
            label={`Séjour ${formatLatest(room)}, consigne ${formatLatest(roomSetpoint)}, échelle 14 à 26 °C`}
          />
          <span className="kiosk2-foot">{next ? `Passe à ${next}` : " "}</span>
        </Surface>

        <Surface to="/ecs" tint="--series-2" className="kiosk2-gauge-card" label="Eau chaude, voir le détail">
          <div className="kiosk2-card-head">
            <span className="kiosk2-card-title">Eau chaude</span>
            {last?.ongoing && <Status tone="info">En chauffe</Status>}
          </div>
          <Gauge
            value={num(dhwTemp)}
            min={30}
            max={60}
            setpoint={num(dhwSetpoint)}
            color="--series-2"
            display={deg(num(dhwTemp))}
            caption={dhwSetpoint ? `consigne ${deg(num(dhwSetpoint))}` : undefined}
            label={`Eau chaude ${formatLatest(dhwTemp)}, consigne ${formatLatest(dhwSetpoint)}, échelle 30 à 60 °C`}
          />
          <span className="kiosk2-foot">
            {last
              ? last.ongoing
                ? `Chauffe depuis ${formatClock(last.start)}`
                : `Chauffée à ${formatClock(last.start)}${last.duration_seconds !== null ? ` · ${formatDuration(last.duration_seconds)}` : ""}`
              : "Aucune chauffe sur 7 jours"}
          </span>
        </Surface>

        <div className="kiosk2-side">
          <Surface to="/chauffage" tint="--series-1" className="kiosk2-small" label="Pompe à chaleur, voir le chauffage">
            <div className="kiosk2-card-head">
              <span className="kiosk2-card-title">Pompe à chaleur</span>
              {heating && (heatingOn ? <Status tone="info">En chauffe</Status> : <Status tone="neutral">À l'arrêt</Status>)}
            </div>
            <div className="kiosk2-figures">
              {flow && (
                <div>
                  <BigValue value={deg(num(flow))} size="m" />
                  <span className="kiosk2-muted">départ</span>
                </div>
              )}
              {ret && (
                <div>
                  <BigValue value={deg(num(ret))} size="m" />
                  <span className="kiosk2-muted">retour</span>
                </div>
              )}
              {!flow && !ret && <span className="kiosk2-muted">Pas de mesure de l'eau du circuit</span>}
            </div>
          </Surface>

          <Surface to="/energie" className="kiosk2-small" label="Énergie, voir le détail">
            <div className="kiosk2-card-head">
              <span className="kiosk2-card-title">Énergie</span>
              <span className="kiosk2-muted">{day ? formatDay(day.day) : "—"}</span>
            </div>
            {day ? (
              <>
                <BigValue value={formatNumberOnly(day.total, "kWh")} unit="kWh" size="m" />
                <SplitBar
                  label="Dernier jour publié"
                  parts={[
                    { key: "heating", label: "Chauffage", value: day.heating, color: "--series-1", display: formatNumber(day.heating, "kWh") },
                    { key: "dhw", label: "Eau chaude", value: day.dhw, color: "--series-2", display: formatNumber(day.dhw, "kWh") },
                  ]}
                />
              </>
            ) : (
              <span className="kiosk2-muted">Aucune consommation publiée</span>
            )}
          </Surface>
        </div>
      </div>

      {appliances.length > 0 && (
        <div className="kiosk2-appliances">
          {appliances.map((a) => {
            const s = summaryOf(a, metricsOf(index, a.id));
            const offline = a.available === false;
            return (
              <Surface
                key={a.id}
                to={`/appareils/${a.id}`}
                className={`kiosk2-appliance${offline ? " offline" : ""}`}
                tint={s.progress !== null ? "--series-7" : undefined}
                label={`${a.label} : ${s.status}`}
              >
                {s.progress !== null ? (
                  <ProgressRing value={s.progress} label={`Progression du cycle, ${a.label}`} size={48} />
                ) : (
                  <span className="kiosk2-appliance-icon">
                    <ApplianceIcon kind={a.kind} size={26} />
                  </span>
                )}
                <div className="kiosk2-appliance-text">
                  <strong>{a.label}</strong>
                  <span>{s.progress !== null && s.detail ? s.detail : s.headline}</span>
                </div>
                <Status tone={offline ? "neutral" : s.tone}>{s.status}</Status>
              </Surface>
            );
          })}
        </div>
      )}

      <DayTimeline {...timeline} title="Aujourd'hui" lines={undefined} compact />
    </div>
  );
}
