import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import { useEquipment, useForecast, useHomePlace, useLatest, useLiveRefresh } from "../api/hooks";
import type { ForecastDay, ForecastHour } from "../api/types";
import { RainCard } from "../components/ForecastCards";
import { IconWeather } from "../components/icons";
import { PlacePicker } from "../components/PlacePicker";
import { SkyIcon } from "../components/skyIcons";
import { ErrorState, PageHeader, Segmented } from "../components/ui";
import { useNow } from "../components/useNow";
import { useWeatherPlace } from "../components/useWeatherPlace";
import { type HourColumn, HourStrip, MetricTile, RangeRow, SkyHero } from "../ds";
import { dayLabel, formatRainMm, SKY_LABEL, skyText } from "../lib/forecast";
import { formatAge, formatClock, formatNumberOnly } from "../lib/format";
import { indexLatest } from "../lib/latest";
import {
  dayOf,
  hoursOfDay,
  isAtHome,
  isNightAt,
  liveOutdoor,
  momentsOf,
  parisHour,
  rainAdvice,
  targetOf,
  uvLabel,
  weekScale,
  windFrom,
  withGaps,
} from "../lib/meteo";
import { readModule, weatherModules } from "../lib/weather";
import "./Meteo.css";

type Tab = "today" | "tomorrow" | "week";
const TABS: { id: Tab; label: string }[] = [
  { id: "today", label: "Aujourd'hui" },
  { id: "tomorrow", label: "Demain" },
  { id: "week", label: "7 jours" },
];

const deg = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${formatNumberOnly(v, "°C")}°`);
const longDay = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
const dayTitle = (day: string) => {
  const s = longDay.format(new Date(`${day}T12:00:00Z`));
  return s.charAt(0).toUpperCase() + s.slice(1);
};

function columnsOf(hours: ForecastHour[], days: ForecastDay[], now: number): (HourColumn | null)[] {
  return withGaps(hours).map((h) => {
    if (h === null) return null;
    const night = isNightAt(
      h.at,
      days.find((d) => d.day === dayOf(h.at)),
    );
    return {
      key: String(h.at),
      label: h.at <= now ? "Maint." : `${parisHour(h.at)} h`,
      icon: <SkyIcon sky={h.sky} size={24} night={night} />,
      sky: h.description ?? SKY_LABEL[h.sky],
      temperature: h.temperature,
      rain: h.rain_mm,
      night,
    };
  });
}

/** Météo là où l'on est : aujourd'hui (heure par heure), demain et les 7 prochains jours. */
export function Meteo() {
  useLiveRefresh();
  const now = useNow();
  const { choice, position, choose } = useWeatherPlace();
  const [tab, setTab] = useState<Tab>("today");
  const [picking, setPicking] = useState(false);
  const target = targetOf(choice, position);
  const forecast = useForecast(target.coords, !target.waiting);
  const fc = forecast.data;
  const atHome = isAtHome(choice, target, fc);
  const homePlace = useHomePlace();

  const latest = useLatest();
  const equipment = useEquipment();
  const index = indexLatest(latest.data);
  const readings = weatherModules(equipment.data).map((m) => readModule(m, index));
  const station = atHome ? liveOutdoor(readings) : null;
  const staleStation = atHome && !station && readings.some((r) => r.outdoor);

  const here = choice.kind === "here" && target.coords !== undefined && !atHome;
  const town = useQuery({
    queryKey: ["place-name", target.coords?.latitude, target.coords?.longitude],
    queryFn: () => api.locatePlace(target.coords?.latitude as number, target.coords?.longitude as number),
    enabled: here,
    retry: false,
    staleTime: Infinity,
  });
  const placeName =
    choice.kind === "town"
      ? choice.name
      : atHome
        ? "Maison"
        : target.waiting
          ? "Position…"
          : town.data
            ? `Ici · ${town.data.name}`
            : "Ma position";

  const todayKey = dayOf(now);
  const days = fc?.days ?? [];
  const today = days.find((d) => d.day === todayKey);
  const week = days.filter((d) => d.day > todayKey).slice(0, 7);
  const tomorrow = week[0];
  const shownKey = tab === "tomorrow" ? (tomorrow?.day ?? dayOf(now + 86_400)) : todayKey;
  // aujourd'hui : les 24 prochaines heures (le soir, la journée calendaire n'aurait presque plus rien à montrer)
  const hours =
    tab === "tomorrow" ? hoursOfDay(fc?.hours ?? [], shownKey) : (fc?.hours ?? []).filter((h) => h.at < now + 24 * 3600);
  const current = fc?.hours.find((h) => h.at <= now && now < h.at + h.span_hours * 3600);
  const scale = weekScale(week);
  const loading = target.waiting || forecast.isPending;
  const unknownPlace = fc !== undefined && !fc.place_known;

  const forecastNow = current?.temperature ?? null;
  const measured = station?.temperature ?? null;
  const source = station ? (
    <>
      <b>● Mesuré chez vous</b> {station.age !== null && formatAge(station.age)}
      {forecastNow !== null && ` · Météo-France prévoit ${deg(forecastNow)}`}
    </>
  ) : (
    `Prévision Météo-France${staleStation ? " · votre sonde n'a pas de mesure récente" : ""}`
  );

  return (
    <>
      <PageHeader
        title="Météo"
        actions={
          <button type="button" className="btn" aria-expanded={picking} onClick={() => setPicking((v) => !v)}>
            {placeName} ▾
          </button>
        }
      />
      {forecast.isError && <ErrorState error={forecast.error} />}
      {picking && (
        <PlacePicker
          onChoose={(c) => {
            choose(c);
            setPicking(false);
          }}
        />
      )}
      {target.fallback && choice.kind === "here" && <p className="meta meteo-note">{target.fallback} La page montre la maison.</p>}
      <div className={`meteo tab-${tab}`}>
        <div className="meteo-tabs">
          <Segmented label="Échéance" options={TABS} value={tab} onChange={setTab} />
        </div>
        <div className="meteo-main">
          {tab === "tomorrow" ? (
            <SkyHero
              kicker={tomorrow ? `${dayTitle(tomorrow.day)} · ${skyText(tomorrow)}` : "Demain"}
              value={deg(tomorrow?.t_max)}
              icon={tomorrow && <SkyIcon sky={tomorrow.sky} size={84} inherit />}
              details={tomorrow && `de ${deg(tomorrow.t_min)} à ${deg(tomorrow.t_max)} · pluie ${formatRainMm(tomorrow.rain_mm)}`}
              sentence={rainAdvice(hours, now)}
              loading={loading}
            />
          ) : (
            <SkyHero
              kicker={today ? `${dayTitle(today.day)} · ${current?.description ?? skyText(today)}` : "Aujourd'hui"}
              value={deg(measured ?? forecastNow)}
              icon={(current || today) && <SkyIcon sky={(current?.sky ?? today?.sky) as ForecastDay["sky"]} size={84} inherit />}
              source={(station || forecastNow !== null) && source}
              details={
                today &&
                [current?.feels_like != null && `Ressenti ${deg(current.feels_like)}`, `de ${deg(today.t_min)} à ${deg(today.t_max)}`]
                  .filter(Boolean)
                  .join(" · ")
              }
              sentence={rainAdvice(hours, now)}
              loading={loading && !station}
            />
          )}

          {unknownPlace && (
            <div className="card empty-state">
              <IconWeather size={28} />
              <strong>Aucun lieu choisi pour la maison</strong>
              <span>
                Choisissez-le par sa position ou son code postal dans les <Link to="/reglages">Réglages</Link>.
              </span>
            </div>
          )}

          {fc && fc.place_known && (
            <>
              {tab !== "tomorrow" && <RainCard rain={fc.rain} now={now} />}
              {tab === "tomorrow" && (
                <div className="meteo-tiles ds-tiles-themed">
                  {momentsOf(hours, shownKey).map((m) => (
                    <MetricTile
                      key={m.label}
                      label={m.label}
                      value={deg(m.hour?.temperature)}
                      meta={m.hour ? (m.hour.description ?? SKY_LABEL[m.hour.sky]).toLowerCase() : undefined}
                    />
                  ))}
                </div>
              )}
              <HourStrip
                key={shownKey}
                title={tab === "tomorrow" ? "Demain, heure par heure" : "Les 24 prochaines heures"}
                columns={columnsOf(hours, days, now)}
              />
              {tab !== "tomorrow" && (
                <div className="meteo-tiles ds-tiles-themed">
                  <MetricTile
                    label="Vent"
                    value={current?.wind_kmh != null ? `${Math.round(current.wind_kmh)} km/h` : "—"}
                    meta={current?.wind_kmh != null ? windFrom(current.wind_direction) : undefined}
                  />
                  <MetricTile
                    label="Humidité"
                    value={
                      station?.humidity != null
                        ? `${formatNumberOnly(station.humidity, "%")} %`
                        : current?.humidity != null
                          ? `${formatNumberOnly(current.humidity, "%")} %`
                          : "—"
                    }
                    meta={station?.humidity != null ? "mesurée chez vous" : undefined}
                  />
                  <MetricTile
                    label="Soleil"
                    value={today?.sunset ? formatClock(today.sunset) : "—"}
                    meta={today?.sunrise ? `levé à ${formatClock(today.sunrise)}` : undefined}
                  />
                  <MetricTile label="Indice UV" value={today?.uv != null ? String(today.uv) : "—"} meta={today?.uv != null ? uvLabel(today.uv) : undefined} />
                </div>
              )}
            </>
          )}
        </div>

        {fc && fc.place_known && (
          <div className="meteo-week">
            <h2 className="ds-title">Les 7 prochains jours</h2>
            <section className="card">
              {week.length === 0 ? (
                <p className="meta">Les prévisions de Météo-France ne sont pas disponibles pour le moment.</p>
              ) : (
                week.map((d) => (
                  <RangeRow
                    key={d.day}
                    name={dayLabel(d.day, now)}
                    meta={d.rain_mm === 0 ? "sec" : formatRainMm(d.rain_mm)}
                    icon={<SkyIcon sky={d.sky} size={26} />}
                    min={d.t_min}
                    max={d.t_max}
                    scale={scale}
                  >
                    <span>{skyText(d)}</span>
                    <span>Pluie : {formatRainMm(d.rain_mm)}</span>
                    {d.sunrise && d.sunset && (
                      <span>
                        Soleil {formatClock(d.sunrise)} – {formatClock(d.sunset)}
                      </span>
                    )}
                  </RangeRow>
                ))
              )}
            </section>
            <p className="meta">
              Météo-France
              {fc.days_updated_at !== null && ` · prévision de ${formatClock(fc.days_updated_at)}`}
              {atHome && homePlace.data?.label && ` · ${homePlace.data.label}`}
            </p>
          </div>
        )}
      </div>
    </>
  );
}
