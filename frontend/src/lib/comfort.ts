import type { Schedule, Series } from "../api/types";
import { formatDuration, formatKwh, formatNumber } from "./format";
import { formatMinute, parisNow } from "./schedule";

/** Tolérance de la consigne d'ambiance (°C) : à 0,5 °C près, elle est atteinte. */
export const SETPOINT_TOLERANCE = 0.5;

export function reached(value: number | null, setpoint: number | null, tolerance = SETPOINT_TOLERANCE): boolean | null {
  if (value === null || setpoint === null) return null;
  return value >= setpoint - tolerance;
}

/** Plus petite valeur d'une série (minimum des buckets, sinon moyenne) ; ``null`` sans donnée. */
export function seriesMin(series: Series | undefined): number | null {
  const vals = (series?.points ?? []).flatMap((p) => {
    const v = p.min ?? p.avg;
    return v === null ? [] : [v];
  });
  return vals.length ? Math.min(...vals) : null;
}

export interface NextChange {
  setpoint: number;
  /** « à 18 h » */
  at: string;
  /** « dans 2 h 46 » */
  in: string;
  /** Jour nommé si ce n'est pas aujourd'hui. */
  dayLabel: string | null;
}

const DAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];

/** « 18 h » ou « 18 h 30 » à partir de minutes depuis minuit. */
export function clockLabel(minute: number): string {
  const [h, m] = formatMinute(minute).split(":").map(Number);
  return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
}

/** Prochain changement du programme, seulement s'il est suivi (mode programme, sans dérogation). */
export function nextChange(schedule: Schedule | undefined, nowMs = Date.now()): NextChange | null {
  if (!schedule?.next || schedule.mode !== 1 || schedule.override?.active) return null;
  const at = parisNow(schedule.next.at * 1000);
  const today = parisNow(nowMs);
  const sameDay = at.weekday === today.weekday && schedule.next.at * 1000 - nowMs < 86_400_000;
  const seconds = Math.max(0, schedule.next.at - nowMs / 1000);
  return {
    setpoint: schedule.next.setpoint,
    at: `à ${clockLabel(at.minute)}`,
    in: `dans ${formatDuration(Math.max(seconds, 60))}`,
    dayLabel: sameDay ? null : DAYS[at.weekday],
  };
}

export function celsius(v: number | null): string {
  return v === null ? "—" : formatNumber(v, "°C");
}

/** kWh (voir ``formatKwh``), « — » si inconnu. */
export function kwhOrDash(v: number | null): string {
  return v === null ? "—" : formatKwh(v);
}

/** Valeur numérique d'une dernière mesure, ``null`` si absente ou non numérique. */
export function numeric(l: { value: unknown } | undefined): number | null {
  return typeof l?.value === "number" ? l.value : null;
}


/** Écart toléré sous la consigne du ballon (°C) pour le dire « prêt ». */
export const DHW_TOLERANCE = 2;

export type DhwState = "off" | "heating" | "ready" | "below" | null;

/** État du ballon : désactivé > en chauffe > prêt (à 2 °C de la consigne) > en dessous ; ``null`` si on ne sait pas. */
export function dhwState(on: boolean | null, heating: boolean, temp: number | null, setpoint: number | null): DhwState {
  if (on === false) return "off";
  if (heating) return "heating";
  const ok = reached(temp, setpoint, DHW_TOLERANCE);
  if (ok === null) return null;
  return ok ? "ready" : "below";
}
