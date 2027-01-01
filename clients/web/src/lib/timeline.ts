import type { Cycle, Gap, Point, Series } from "../api/types";
import { parisEpoch, shiftDay } from "./bands";
import type { Interval, TimelineSegment } from "../ds";

/** Journée de Paris (AAAA-MM-JJ) d'un instant. */
export function parisDay(epochMs: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date(epochMs));
}

/** Bornes de la journée de Paris (gère les journées de 23 h et 25 h) et graduations toutes les 6 h. */
export function dayAxis(day: string): { from: number; to: number; ticks: { at: number; label: string }[] } {
  const from = parisEpoch(day, 0);
  const to = parisEpoch(shiftDay(day, 1), 0);
  const ticks = [0, 6, 12, 18].map((h) => ({ at: parisEpoch(day, h * 60), label: `${h} h` }));
  ticks.push({ at: to, label: "24 h" });
  return { from, to, ticks };
}

/** Intersection d'intervalles triés avec une liste de trous : retire les parties inconnues. */
export function subtractGaps(segments: TimelineSegment[], gaps: Interval[]): TimelineSegment[] {
  let out = segments;
  for (const g of gaps) {
    out = out.flatMap((s) => {
      if (g.end <= s.start || g.start >= s.end) return [s];
      const parts: TimelineSegment[] = [];
      if (g.start > s.start) parts.push({ ...s, end: g.start });
      if (g.end < s.end) parts.push({ ...s, start: g.end });
      return parts;
    });
  }
  return out;
}

/**
 * Segments « actifs » d'une mesure d'état enregistrée au changement (booléen, code d'état) : chaque point fixe
 * l'état jusqu'au point suivant. Tronqué à [from, until] ; un trou de collecte est retiré (état inconnu, jamais
 * deviné). Avant le premier point de la série, l'état est inconnu : rien n'est dessiné.
 */
export function stateSegments(
  points: Point[],
  gaps: Pick<Gap, "start" | "end">[],
  from: number,
  until: number,
  isOn: (v: number) => boolean,
): TimelineSegment[] {
  const changes = points.filter((p) => p.samples > 0 && p.last !== null).sort((a, b) => a.start - b.start);
  const raw: TimelineSegment[] = [];
  changes.forEach((p, i) => {
    if (!isOn(p.last as number)) return;
    const start = Math.max(p.start, from);
    const end = Math.min(changes[i + 1]?.start ?? until, until);
    if (end <= start) return;
    const prev = raw.at(-1);
    if (prev && prev.end >= start) prev.end = Math.max(prev.end, end);
    else raw.push({ start, end });
  });
  return subtractGaps(raw, gaps);
}

/** Chauffes ECS d'une journée ; une chauffe en cours s'arrête à « maintenant ». */
export function cycleSegments(cycles: Cycle[], from: number, now: number): TimelineSegment[] {
  return cycles
    .map((c) => ({ start: Math.max(c.start, from), end: Math.min(c.end ?? now, now) }))
    .filter((s) => s.end > s.start);
}

/** Suites continues [instant, valeur] d'une série : coupées sur un bucket vide ou un trou, jamais interpolées. */
export function seriesRuns(series: Series | undefined): [number, number][][] {
  if (!series) return [];
  const runs: [number, number][][] = [];
  let run: [number, number][] = [];
  let prevEnd: number | null = null;
  for (const p of [...series.points].sort((a, b) => a.start - b.start)) {
    const broken =
      p.avg === null ||
      (prevEnd !== null && series.gaps.some((g) => g.start < p.start && g.end > prevEnd!));
    if (broken && run.length) {
      runs.push(run);
      run = [];
    }
    if (p.avg !== null) {
      run.push([(p.start + p.end) / 2, p.avg]);
      prevEnd = p.end;
    }
  }
  if (run.length) runs.push(run);
  return runs;
}

/** Trous de collecte d'une ou plusieurs séries, fusionnés et tronqués à [from, to]. */
export function mergedGaps(series: (Series | undefined)[], from: number, to: number): Interval[] {
  const all = series
    .flatMap((s) => s?.gaps ?? [])
    .map((g) => ({ start: Math.max(g.start, from), end: Math.min(g.end, to) }))
    .filter((g) => g.end > g.start)
    .sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const g of all) {
    const last = out.at(-1);
    if (last && g.start <= last.end) last.end = Math.max(last.end, g.end);
    else out.push({ ...g });
  }
  return out;
}
