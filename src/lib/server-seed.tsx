import type { QueryKey } from "@tanstack/react-query";
import { connection } from "next/server";
import { cache } from "react";
import { customFetch } from "@/lib/api/fetcher";
import { QuerySeed } from "@/lib/query-seed";

/** The page must not wait for a slow API: past this the browser loads the data itself. */
const SEED_WAIT_MS = 1_000;
/** Titles stream in after the page, and a wrong one would stay, so they wait longer. */
const READ_TIMEOUT_MS = 10_000;

/**
 * Every page render reads from this server's one address, which the API limits
 * to 60 reads a minute per route. Sharing a "fresh" read this briefly keeps busy
 * minutes under that limit.
 */
const FRESH_READ_MS = 2_000;
const freshReads = new Map<string, { until: number; value: Promise<unknown> }>();

/**
 * Anonymous read of a public endpoint, shared between `generateMetadata` and the
 * page within one request. Never throws and never forwards cookies. A 404 is
 * `null` and any other failure `undefined`, so an outage is not taken for a
 * missing page (Next only stores 200 responses, so neither is cached).
 *
 * @param revalidate seconds the response may be reused, or `false` for a fresh read
 */
const readUrl = cache((url: string, revalidate: number | false): Promise<unknown> => {
  if (revalidate !== false) return fetchPublic(url, { next: { revalidate } });
  const now = Date.now();
  const shared = freshReads.get(url);
  if (shared && shared.until > now) return shared.value;
  for (const [key, read] of freshReads) if (read.until <= now) freshReads.delete(key);
  const value = fetchPublic(url, { cache: "no-store" });
  freshReads.set(url, { until: now + FRESH_READ_MS, value });
  void value.then((body) => {
    if (body === undefined && freshReads.get(url)?.value === value) freshReads.delete(url);
  });
  return value;
});

async function fetchPublic(url: string, init: RequestInit): Promise<unknown> {
  try {
    return await customFetch(url, {
      credentials: "omit",
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      ...init,
    });
  } catch (error) {
    // `customFetch` puts the status first in its message.
    return error instanceof Error && error.message.startsWith("404 ") ? null : undefined;
  }
}

/** Generated query keys are `[path, params?]`, which is also exactly the request URL. */
export async function readPublic<T>(queryKey: QueryKey, revalidate: number | false): Promise<T | null | undefined> {
  const [path, params] = queryKey as [string, Record<string, string | number>?];
  const search = params
    ? `?${new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)]))}`
    : "";
  return (await readUrl(`${path}${search}`, revalidate)) as T | null | undefined;
}

/**
 * Makes the page render per request instead of from a shared cache, and returns
 * the instant it renders with, for `Seeded`'s `now`.
 */
export async function requestTime(): Promise<number> {
  await connection();
  return Date.now();
}

/**
 * Puts public content in the server HTML by seeding React Query. A read that
 * fails is left out, which falls back to the client-side loading state.
 *
 * @param now `requestTime()` on per-request pages, so relative times hydrate cleanly
 */
export async function Seeded({
  queries,
  now,
  children,
}: {
  queries: readonly { queryKey: QueryKey; revalidate: number | false }[];
  now?: number;
  children: React.ReactNode;
}) {
  const data = await Promise.all(
    queries.map((query) =>
      Promise.race([
        readPublic(query.queryKey, query.revalidate),
        new Promise<undefined>((resolve) => setTimeout(resolve, SEED_WAIT_MS, undefined)),
      ]),
    ),
  );
  const entries = queries
    .map((query, i) => [query.queryKey, data[i]] as const)
    .filter(([, value]) => value != null);
  return (
    <QuerySeed entries={entries} now={now}>
      {children}
    </QuerySeed>
  );
}
