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

/** Énergie d'une prise sur un jour ; la répartition creuses/pleines est nulle sans plages configurées. */
export interface PlugEnergyDay {
  plug_id: string;
  day: string;
  kwh: number;
  off_peak_kwh: number | null;
  peak_kwh: number | null;
  unassigned_kwh: number;
}

export interface PlugEnergyHours {
  plug_id: string;
  /** 24 heures locales (Paris). */
  hours_kwh: number[];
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

/** Une tranche de la pluie dans l'heure : 5 min au début de la fenêtre, 10 min ensuite. */
export interface RainStep {
  start: number;
  duration: number; // secondes
  level: number; // 1 = temps sec, 2 = faible, 3 = modérée, 4 = forte
}

export interface ForecastRain {
  state: "dry" | "raining" | "coming";
  starts_at: number | null; // début de la pluie à venir
  ends_at: number | null; // fin de la pluie en cours ; nul si elle dépasse la fenêtre
  peak: number;
  covered_until: number;
  updated_at: number;
  steps: RainStep[];
}

export type Sky = "clear" | "partly" | "cloudy" | "rain" | "storm" | "snow" | "fog" | "unknown";

export interface ForecastDay {
  day: string; // AAAA-MM-JJ
  t_min: number | null;
  t_max: number | null;
  rain_mm: number | null; // cumul prévu sur 24 h
  sky: Sky;
  description: string | null;
  sunrise: number | null;
  sunset: number | null;
  uv: number | null;
}

/** Prévision à partir de ``at`` (pas d'1 h, puis 3 h et 6 h : ``rain_mm`` couvre ``span_hours``). */
export interface ForecastHour {
  at: number;
  temperature: number;
  feels_like: number | null;
  humidity: number | null;
  wind_kmh: number | null;
  wind_direction: number | null; // degrés ; nul si variable
  rain_mm: number | null;
  span_hours: number;
  sky: Sky;
  description: string | null;
}

/** Prévisions Météo-France ; ``rain`` nul et ``days`` vide quand le fournisseur ne répond pas ou ne couvre pas le lieu. */
/** Lieu de la maison pour les prévisions : son nom et d'où il vient, jamais ses coordonnées. */
export interface HomePlace {
  label: string | null; // nul tant qu'aucun lieu n'est choisi
}

/** Un lieu trouvé par code postal, position ou adresse. */
export interface FoundPlace {
  name: string;
  postal_codes: string[];
  address?: string | null; // recherche par adresse : libellé trouvé, jamais enregistré
  latitude: number;
  longitude: number;
}

/** Température prévue (Météo-France) pour l'heure en cours au lieu demandé : une prévision, pas une mesure. */
export interface ForecastOutdoor {
  temperature: number;
  at: number;
}

export interface Forecast {
  place_known: boolean;
  rain: ForecastRain | null;
  outdoor?: ForecastOutdoor | null;
  days: ForecastDay[];
  days_updated_at: number | null;
  hours: ForecastHour[];
  at_home: boolean; // la station de la maison vaut mesure pour le lieu demandé
}
