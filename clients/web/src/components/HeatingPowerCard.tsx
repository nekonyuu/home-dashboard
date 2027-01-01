import { useMemo } from "react";

import { usePower, useTariffSplit } from "../api/hooks";
import { offPeakBands } from "../lib/bands";
import { heatingPower, powerSeries } from "../lib/power";
import { isoDay } from "../lib/range";
import { ChartCard } from "./charts";
import { ErrorState } from "./ui";

/** Puissance électrique du chauffage aujourd'hui (sans l'eau chaude), heures creuses en fond. */
export function HeatingPowerCard() {
  const today = isoDay(Date.now());
  const power = usePower(today);
  const split = useTariffSplit(today, today); // 404 = plages non configurées : pas de bandes
  const series = useMemo(() => (power.data ? heatingPower(powerSeries(power.data)) : []), [power.data]);
  const xRange = useMemo<[number, number] | undefined>(
    () => (power.data ? [power.data.from, power.data.to] : undefined),
    [power.data],
  );
  const windows = split.data?.off_peak_hours;
  const bands = useMemo(() => (windows ? offPeakBands(windows, today) : []), [windows, today]);
  return (
    <>
      {power.error && <ErrorState error={power.error} />}
      <ChartCard
        title="Quand la PAC chauffe"
        subtitle="Puissance électrique moyenne aujourd'hui · heures creuses en fond"
        series={series}
        loading={power.isPending}
        height={220}
        step
        yFromZero
        xRange={xRange}
        bands={bands}
        bandColor="--series-3"
        bandLabel="Heures creuses"
      />
    </>
  );
}
