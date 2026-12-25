"use client";

import { useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { createContext, useContext, useMemo } from "react";
import { useHydrated } from "@/lib/use-hydrated";

export type QuerySeedEntry = readonly [queryKey: QueryKey, data: unknown];

/**
 * Server-fetched data is only ever a first paint: `updatedAt: 0` keeps it stale,
 * so every mount still revalidates from the API, and the copy made by
 * `createIdentityQueryClient` keeps that age. Anything the browser already
 * fetched itself is newer than the HTML and is never overwritten.
 */
export function seedQueries(client: QueryClient, entries: readonly QuerySeedEntry[]): void {
  for (const [queryKey, data] of entries) {
    if (client.getQueryData(queryKey) === undefined) {
      client.setQueryData(queryKey, data, { updatedAt: 0 });
    }
  }
}

const ServerNowContext = createContext<number | undefined>(undefined);

/** The instant the server rendered with, until hydration is done. Undefined afterwards. */
export function useServerNow(): number | undefined {
  const serverNow = useContext(ServerNowContext);
  return useHydrated() ? undefined : serverNow;
}

export function QuerySeed({
  entries,
  now,
  children,
}: {
  entries: readonly QuerySeedEntry[];
  now?: number;
  children: React.ReactNode;
}) {
  const client = useQueryClient();
  // During render, so the server HTML and the first client render both have the data.
  useMemo(() => seedQueries(client, entries), [client, entries]);
  return <ServerNowContext value={now}>{children}</ServerNowContext>;
}
