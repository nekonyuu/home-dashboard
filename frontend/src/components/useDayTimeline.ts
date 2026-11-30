import { useMemo } from "react";

import { useCycles, useEquipment, useSeries, useTariffSplit } from "../api/hooks";
import type { Latest } from "../api/types";
import type { DayTimelineProps, TimelineLane } from "../ds";
import { offPeakBands } from "../lib/bands";
import { formatClock, formatLatest } from "../lib/format";
import { cyclePhase, formatEndTime, homeAppliances, num } from "../lib/home";
import { findMetric } from "../lib/latest";
import { cycleSegments, dayAxis, mergedGaps, parisDay, seriesRuns, stateSegments } from "../lib/timeline";

const HOUR = 3600;
/** Avance pour connaître l'état en début de journée (mesures d'état enregistrées au seul changement). */
const LOOKBACK = 2 * 86_400;

export type DayTimelineData = Omit<DayTimelineProps, "title" | "compact">;

/**
 * Données de la frise « aujourd'hui » : chauffe (capacité « chauffe en cours »), chauffes ECS (cycles), appareils
 * (code d'état), heures creuses, températures séjour et extérieur. Tout vient de l'API ; rien n'est inventé.
 */
export function useDayTimeline(index: Map<string, Latest>, nowMs = Date.now()): DayTimelineData {
  const day = parisDay(nowMs);
  const axis = useMemo(() => dayAxis(day), [day]);
  const now = Math.floor(nowMs / 1000);
  const until = Math.floor(now / 300) * 300 + 300; // clé de cache stable 5 min
  const equipment = useEquipment();
  const appliances = useMemo(() => homeAppliances(equipment.data).filter((a) => a.kind !== "fridge"), [equipment.data]);

  const heatingEq = findMetric(index, "heating_ongoing")?.equipment;
  const room = findMetric(index, "room_temperature");
  const outdoor = findMetric(index, "outdoor_temperature");

  const states = useSeries(
    [
      ...(heatingEq ? [{ equipment: heatingEq, metric: "heating_ongoing" }] : []),
      ...appliances.map((a) => ({ equipment: a.id, metric: "run_state" })),
    ],
    { from: axis.from - LOOKBACK, to: until, bucket: "5m" },
  );
  const temps = useSeries(
    [
      { equipment: room?.equipment ?? "room_1", metric: "room_temperature" },
      { equipment: outdoor?.equipment ?? "heat_pump", metric: "outdoor_temperature" },
    ],
    { from: axis.from, to: until },
  );
  const cycles = useCycles(axis.from, until);
  const split = useTariffSplit(day, day);

  return useMemo(() => {
    const find = (eq: string | undefined, metric: string) => states.series.find((s) => s.equipment === eq && s.metric === metric);
    const lanes: TimelineLane[] = [];

    const heating = find(heatingEq, "heating_ongoing");
    lanes.push({
      key: "heating",
      label: "Chauffage",
      color: "--series-1",
      to: "/chauffage",
      offPeak: true,
      segments: heating ? stateSegments(heating.points, heating.gaps, axis.from, now, (v) => v > 0.5) : [],
    });

    const dhwSegments = cycleSegments(cycles.data ?? [], axis.from, now);
    const lastCycle = cycles.data?.at(-1);
    lanes.push({
      key: "dhw",
      label: "Eau chaude",
      color: "--series-2",
      to: "/ecs",
      offPeak: true,
      segments: dhwSegments,
      note: lastCycle ? (lastCycle.ongoing ? `depuis ${formatClock(lastCycle.start)}` : formatClock(lastCycle.start)) : undefined,
    });

    for (const a of appliances) {
      const s = find(a.id, "run_state");
      const segments = s
        ? stateSegments(s.points, s.gaps, axis.from, now, (v) => ["running", "paused"].includes(cyclePhase(v)))
        : [];
      const state = index.get(`${a.id}/run_state`);
      const remaining = index.get(`${a.id}/remaining_minutes`);
      let note: string | undefined;
      if (["running", "paused"].includes(cyclePhase(state?.value)) && remaining && (num(remaining) ?? 0) > 0) {
        const end = remaining.polled_at + (num(remaining) as number) * 60;
        if (end > now) segments.push({ start: now, end, planned: true });
        note = `fin ${formatEndTime(remaining.polled_at, num(remaining) as number)}`;
      }
      lanes.push({ key: a.id, label: a.label, color: "--series-7", to: `/appareils/${a.id}`, segments, note });
    }

    const [roomSeries, outdoorSeries] = [
      temps.series.find((s) => s.metric === "room_temperature"),
      temps.series.find((s) => s.metric === "outdoor_temperature"),
    ];
    const windows = split.data?.off_peak_hours;
    return {
      from: axis.from,
      to: axis.to,
      now,
      ticks: axis.ticks,
      lanes,
      offPeak: windows ? offPeakBands(windows, day) : [],
      gaps: mergedGaps([roomSeries, outdoorSeries], axis.from, Math.min(now, axis.to)).filter((g) => g.end - g.start >= HOUR / 4),
      lines: {
        label: "Températures",
        unit: "°C",
        series: [
          { key: "room", label: room?.label ?? "Séjour", color: "--series-3", runs: seriesRuns(roomSeries), current: room ? formatLatest(room) : undefined },
          { key: "outdoor", label: "Extérieur", color: "--series-1", runs: seriesRuns(outdoorSeries), current: outdoor ? formatLatest(outdoor) : undefined },
        ],
      },
      formatTime: formatClock,
    };
  }, [states.series, temps.series, cycles.data, split.data, index, appliances, axis, now, day, heatingEq, room, outdoor]);
}
