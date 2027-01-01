import { QueryClient } from "@tanstack/react-query";

import { REFRESH_MS } from "./hooks";

export function makeQueryClient(refreshMs: number = REFRESH_MS) {
  return new QueryClient({
    defaultOptions: {
      queries: {
        refetchInterval: refreshMs,
        refetchOnWindowFocus: true,
        staleTime: 30_000,
        retry: 1,
      },
    },
  });
}
