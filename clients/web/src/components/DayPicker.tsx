import { formatDay } from "../lib/format";
import { isoDay } from "../lib/range";

function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** Jour affiché, avec le précédent et le suivant ; jamais au-delà d'aujourd'hui. */
export function DayPicker({ day, onChange }: { day: string; onChange: (day: string) => void }) {
  const today = isoDay(Date.now());
  return (
    <div className="seg" role="group" aria-label="Jour">
      <button type="button" aria-label="Jour précédent" onClick={() => onChange(shiftDay(day, -1))}>
        ‹
      </button>
      <button type="button" aria-pressed={day === today} onClick={() => onChange(today)}>
        {day === today ? "Aujourd'hui" : formatDay(day)}
      </button>
      <button type="button" aria-label="Jour suivant" disabled={day >= today} onClick={() => onChange(shiftDay(day, 1))}>
        ›
      </button>
    </div>
  );
}
