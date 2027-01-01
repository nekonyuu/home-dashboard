import type { Cycle } from "../api/types";

/** Bande de fond d'un graphique : intervalle en secondes epoch UTC. */
export interface Band {
  start: number;
  end: number;
  label?: string;
}

const TZ = "Europe/Paris";
const parts = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** Décalage de Paris par rapport à UTC (minutes) à l'instant donné (ms). */
function parisOffsetMinutes(ms: number): number {
  const p = Object.fromEntries(parts.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60_000);
}

/** Epoch (s) de l'heure murale de Paris « jour + minutes depuis minuit » ; gère le changement d'heure. */
export function parisEpoch(day: string, minutes: number): number {
  const [y, m, d] = day.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d, 0, minutes);
  let guess = wall - parisOffsetMinutes(wall) * 60_000;
  guess = wall - parisOffsetMinutes(guess) * 60_000; // second passage : l'offset peut changer autour de la bascule
  return Math.floor(guess / 1000);
}

export function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function minutesOf(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return v >= 0 && v <= 1440 ? v : null;
}

/**
 * Heures creuses d'un jour (AAAA-MM-JJ, Paris) en intervalles epoch, bornés à la journée.
 * Une plage qui passe minuit (« 22:00-06:00 ») est coupée : la veille au soir alimente le début du jour.
 */
export function offPeakBands(windows: string[], day: string, label = "Heures creuses"): Band[] {
  const dayStart = parisEpoch(day, 0);
  const dayEnd = parisEpoch(shiftDay(day, 1), 0);
  const out: Band[] = [];
  for (const base of [shiftDay(day, -1), day]) {
    for (const w of windows) {
      const [a, b] = w.split("-");
      const from = minutesOf(a ?? "");
      const to = minutesOf(b ?? "");
      if (from === null || to === null || from === to) continue;
      const start = parisEpoch(base, from);
      const end = to > from ? parisEpoch(base, to) : parisEpoch(shiftDay(base, 1), to);
      const s = Math.max(start, dayStart);
      const e = Math.min(end, dayEnd);
      if (e > s) out.push({ start: s, end: e, label });
    }
  }
  return out.sort((x, y) => x.start - y.start);
}

/** Cycles de chauffe en bandes ; un cycle en cours se termine à « maintenant » (secondes). */
export function cycleBands(cycles: Cycle[], now: number, label = "Chauffe"): Band[] {
  return cycles
    .map((c) => ({ start: c.start, end: c.end ?? now, label }))
    .filter((b) => b.end > b.start);
}
