import type { FoundPlace, HomePlace, Forecast, Assignment, PlugEnergyDay, PlugEnergyHours, Prices, BucketSize, Cycle, EnergyDay, PowerDay, Equipment, Gap, Health, Latest, Schedule, Series, TariffSplit } from "./types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function get<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) qs.set(k, String(v));
  const url = qs.size ? `${path}?${qs}` : path;
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: "application/json" } });
  } catch {
    throw new ApiError(0, "Serveur injoignable");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(res.status, body?.detail ?? `Erreur HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { Accept: "application/json", ...(body !== undefined && { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Serveur injoignable");
  }
  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new ApiError(res.status, detail?.detail ?? `Erreur HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

async function put<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "PUT",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Serveur injoignable");
  }
  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new ApiError(res.status, detail?.detail ?? `Erreur HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

async function del<T>(path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method: "DELETE", headers: { Accept: "application/json" } });
  } catch {
    throw new ApiError(0, "Serveur injoignable");
  }
  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new ApiError(res.status, detail?.detail ?? `Erreur HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  refresh: () => post<{ status: "refreshed" | "recent" | "unavailable" | "failed" }>("/api/refresh"),
  health: () => get<Health>("/api/health"),
  equipment: () => get<Equipment[]>("/api/equipment"),
  latest: (equipment?: string) => get<Latest[]>("/api/latest", { equipment }),
  series: (equipment: string, metric: string, from: number, to: number, bucket?: BucketSize) =>
    get<Series>("/api/series", { equipment, metric, from, to, bucket }),
  gaps: (from: number, to: number) => get<Gap[]>("/api/gaps", { from, to }),
  cycles: (from: number, to: number) => get<Cycle[]>("/api/cycles", { from, to }),
  energy: (from: string, to: string) => get<EnergyDay[]>("/api/energy", { from, to }),
  tariffSplit: (from: string, to: string) => get<TariffSplit>("/api/energy/tariff-split", { from, to }),
  energyPower: (day: string) => get<PowerDay>("/api/energy/power", { day }),
  schedule: () => get<Schedule>("/api/schedule"),
  forecast: (at?: { latitude: number; longitude: number }) => get<Forecast>("/api/forecast", { lat: at?.latitude, lon: at?.longitude }),
  homePlace: () => get<HomePlace>("/api/settings/home-place"),
  setHomePlace: (latitude: number, longitude: number, label: string) =>
    put<HomePlace>("/api/settings/home-place", { latitude, longitude, label }),
  resetHomePlace: () => del<HomePlace>("/api/settings/home-place"),
  searchPlaces: (postalCode: string) => get<FoundPlace[]>("/api/places/search", { postal_code: postalCode }),
  // En POST : l'adresse saisie reste hors des journaux d'accès.
  searchAddress: (query: string) => post<FoundPlace[]>("/api/places/address", { query }),
  locatePlace: (lat: number, lon: number) => get<FoundPlace>("/api/places/locate", { lat, lon }),
  plugEnergy: (from: string, to: string) => get<PlugEnergyDay[]>("/api/plugs/energy", { from, to }),
  plugEnergyHourly: (day: string) => get<PlugEnergyHours[]>("/api/plugs/energy/hourly", { day }),
  prices: () => get<Prices>("/api/settings/prices"),
  setPrices: (prices: Prices) => put<Prices>("/api/settings/prices", prices),
  assignments: () => get<Assignment[]>("/api/assignments"),
  assign: (plugId: string, applianceId: string | null) =>
    put<Assignment[]>(`/api/assignments/${encodeURIComponent(plugId)}`, { appliance_id: applianceId }),
};
