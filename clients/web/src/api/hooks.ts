import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { api } from "./client";
import type { BucketSize, HomePlace, Prices, Series } from "./types";

export const REFRESH_MS = 60_000;

/**
 * Relève le cloud à l'ouverture de la page (le serveur limite à une relève par minute et respecte
 * ses temps d'attente), puis recharge les données affichées. Silencieux en cas d'échec : les
 * dernières valeurs enregistrées restent affichées.
 */
export function useLiveRefresh() {
  const queryClient = useQueryClient();
  useEffect(() => {
    let active = true;
    api
      .refresh()
      .then((r) => {
        if (active && r.status === "refreshed") void queryClient.invalidateQueries();
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [queryClient]);
}

export const useHealth = () => useQuery({ queryKey: ["health"], queryFn: api.health });
export const useEquipment = () => useQuery({ queryKey: ["equipment"], queryFn: api.equipment });
export const useLatest = () => useQuery({ queryKey: ["latest"], queryFn: () => api.latest() });

export interface SeriesRequest {
  equipment: string;
  metric: string;
}

export interface Range {
  from: number;
  to: number;
  bucket?: BucketSize;
}

/** Plusieurs séries sur la même période ; ne renvoie que celles déjà chargées. */
export function useSeries(requests: SeriesRequest[], range: Range) {
  const results = useQueries({
    queries: requests.map((r) => ({
      queryKey: ["series", r.equipment, r.metric, range.from, range.to, range.bucket],
      queryFn: () => api.series(r.equipment, r.metric, range.from, range.to, range.bucket),
      placeholderData: keepPreviousData,
    })),
  });
  return {
    series: results.map((r) => r.data).filter((s): s is Series => s !== undefined),
    loading: results.some((r) => r.isPending),
    error: results.find((r) => r.error)?.error ?? null,
  };
}

export const useEnergy = (from: string, to: string) =>
  useQuery({ queryKey: ["energy", from, to], queryFn: () => api.energy(from, to) });

// 404 = plages d'heures creuses non configurées : la carte est simplement masquée
export const useTariffSplit = (from: string, to: string) =>
  useQuery({ queryKey: ["tariff-split", from, to], queryFn: () => api.tariffSplit(from, to), retry: false });

export const usePower = (day: string) =>
  useQuery({ queryKey: ["power", day], queryFn: () => api.energyPower(day), placeholderData: keepPreviousData });

export const useCycles = (from: number, to: number) =>
  useQuery({ queryKey: ["cycles", from, to], queryFn: () => api.cycles(from, to), placeholderData: keepPreviousData });

/** Pluie dans l'heure et prévisions (Météo-France) : lieu de la maison, ou `at` (position, autre commune). */
export const useForecast = (at?: { latitude: number; longitude: number }, enabled = true) =>
  useQuery({
    queryKey: at ? ["forecast", at.latitude, at.longitude] : ["forecast"],
    queryFn: () => api.forecast(at),
    enabled,
    retry: false,
  });

export const useSchedule = () => useQuery({ queryKey: ["schedule"], queryFn: api.schedule, retry: false });

export const usePlugEnergy = (from: string, to: string) =>
  useQuery({ queryKey: ["plug-energy", from, to], queryFn: () => api.plugEnergy(from, to) });

export const usePlugHours = (day: string) =>
  useQuery({ queryKey: ["plug-energy-hourly", day], queryFn: () => api.plugEnergyHourly(day), placeholderData: keepPreviousData });

export const usePrices = () => useQuery({ queryKey: ["prices"], queryFn: api.prices });

/** Enregistre les prix du kWh (`null` efface un prix) ; la réponse est la valeur enregistrée. */
export function useSetPrices() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (prices: Prices) => api.setPrices(prices),
    onSuccess: (data) => queryClient.setQueryData(["prices"], data),
  });
}

export const useAssignments = () => useQuery({ queryKey: ["assignments"], queryFn: api.assignments });

/** Associe une prise à un appareil (ou la dissocie avec `null`) ; la réponse est la liste complète à jour. */
export function useAssign() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { plugId: string; applianceId: string | null }) => api.assign(v.plugId, v.applianceId),
    onSuccess: (data) => queryClient.setQueryData(["assignments"], data),
  });
}

export const useHomePlace = () => useQuery({ queryKey: ["home-place"], queryFn: api.homePlace });

/** Choisit ou oublie le lieu de la maison : les prévisions, calculées pour ce lieu, sont à relire aussitôt. */
export function useSetHomePlace() {
  const queryClient = useQueryClient();
  const done = (data: HomePlace) => {
    queryClient.setQueryData(["home-place"], data);
    void queryClient.invalidateQueries({ queryKey: ["forecast"] });
  };
  return {
    save: useMutation({
      mutationFn: (v: { latitude: number; longitude: number; label: string }) => api.setHomePlace(v.latitude, v.longitude, v.label),
      onSuccess: done,
    }),
    reset: useMutation({ mutationFn: () => api.resetHomePlace(), onSuccess: done }),
  };
}
