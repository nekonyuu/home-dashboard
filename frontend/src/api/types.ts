// Contrat JSON de l'API (backend/app/adapters/inbound/http). Instants en secondes epoch UTC.

export type BucketSize = "5m" | "1h" | "1d";

export interface Gap {
  start: number;
  end: number;
  duration_seconds: number;
  cause: "downtime" | "provider_error" | "credentials" | "unknown";
  recovered: boolean;
  ongoing: boolean;
}

export interface Health {
  status: "ok";
  poller: {
    running: boolean;
    stale: boolean;
    stopped_reason: string | null;
    last_success: number | null;
    consecutive_failures: number;
    next_poll_in_seconds: number | null;
  };
  errors: {
    counts: Record<string, number>;
    last: Record<string, { at: number; message: string | null }>;
  };
  equipment: { id: string; available: boolean | null }[];
  db_size_bytes: number;
  recent_gaps: Gap[];
}

export interface MetricMeta {
  key: string;
  label: string;
  unit: string | null;
  cumulative: boolean;
  enum: Record<string, string>;
}

/** Prise connectée associée à un appareil de la maison (réglage de l'utilisateur). */
export interface Assignment {
  plug_id: string;
  appliance_id: string;
}

export interface Equipment {
  id: string;
  label: string;
  kind: string;
  available: boolean | null;
  first_seen: number | null;
  last_seen: number | null;
  metrics: MetricMeta[];
}

export type Value = number | string | boolean | null | Record<string, unknown> | unknown[];

export interface Latest {
  equipment: string;
  metric: string;
  label: string;
  unit: string | null;
  value: Value;
  value_type: string;
  display: string | null;
  at: number;
  age_seconds: number;
  polled_at: number;
}

export interface Point {
  start: number;
  end: number;
  avg: number | null;
  min: number | null;
  max: number | null;
  last: number | null;
  samples: number;
  covered_seconds: number;
  delta: number | null;
  delta_spans_gap: boolean;
}

export interface Series {
  equipment: string;
  metric: string;
  label: string;
  unit: string | null;
  cumulative: boolean;
  bucket: BucketSize;
  from: number;
  to: number;
  points: Point[];
  gaps: Gap[];
}

export interface EnergyDay {
  day: string;
  category: number;
  tariff: "peak" | "off_peak" | "unknown";
  kwh: number;
  cost: number | null;
}

/** Prix du kWh (€) en heures creuses et pleines, réglage de l'utilisateur ; `null` = non renseigné. */
export interface Prices {
  off_peak: number | null;
  peak: number | null;
}

/** Règles de notification que l'on active ou non (clés du serveur). */
export type NotificationRule = "collection" | "dhw" | "pressure" | "appliance" | "co2";

/** Réglages des notifications : serveur ntfy (adresse vue du conteneur), sujet, règles actives. */
export interface NotificationSettings {
  enabled: boolean;
  url: string;
  topic: string;
  rules: Record<NotificationRule, boolean>;
}

/** Résultat d'une notification d'essai ; l'échec est dans le corps, jamais en erreur HTTP. */
export interface NotificationTest {
  ok: boolean;
  error: string | null;
}

/** Énergie d'une prise sur un jour ; la répartition creuses/pleines est nulle sans plages configurées. */
export interface PlugEnergyDay {
  plug_id: string;
  day: string;
  kwh: number;
  off_peak_kwh: number | null;
  peak_kwh: number | null;
  unassigned_kwh: number;
}

export interface TariffSplit {
  off_peak_hours: string[];
  days: { day: string; off_peak_kwh: number; peak_kwh: number; unassigned_kwh: number; covered_seconds: number }[];
  hourly: { hour: number; off_peak_kwh: number; peak_kwh: number }[];
}

export interface PowerDay {
  day: string;
  from: number;
  to: number;
  series: { key: string; label: string; intervals: { start: number; end: number; watts: number | null }[] }[];
}

export interface Cycle {
  start: number;
  end: number | null;
  duration_seconds: number | null;
  ongoing: boolean;
  start_temperature: number | null;
  end_temperature: number | null;
  energy_wh: number | null;
}

export interface ScheduleTransition {
  minute: number; // minutes depuis minuit, heure de Paris
  setpoint: number;
}

export interface Schedule {
  equipment: string;
  mode: number | null;
  mode_display: string | null;
  days: { weekday: number; transitions: ScheduleTransition[] }[]; // 0 = lundi
  current_setpoint: number | null;
  applied_setpoint: number | null;
  next: { at: number; setpoint: number } | null;
  override: { active: boolean; remaining_minutes: number | null } | null;
  updated_at: number;
}
