/** Runtime behind the generated `client.ts`: one request path and one GET hook factory. */
import { useQuery } from '@tanstack/react-query';
import type {
  DefinedInitialDataOptions,
  DefinedUseQueryResult,
  QueryClient,
  QueryKey,
  UseQueryOptions,
  UseQueryResult,
} from '@tanstack/react-query';

import { customFetch } from './fetcher';

/** Flattens any HeadersInit so spreading it over the JSON content type keeps every entry. */
function plainHeaders(headers?: HeadersInit): Record<string, string> {
  if (!headers) return {};
  if (Symbol.iterator in headers) return Object.fromEntries(headers);
  return Object.fromEntries(Object.entries(headers).filter(([, value]) => value !== undefined));
}

export async function request<T>(method: string, url: string, options?: RequestInit, ...body: [json?: unknown]): Promise<T> {
  if (body.length === 0) return customFetch<T>(url, { ...options, method });
  return customFetch<T>(url, {
    ...options,
    method,
    headers: { 'Content-Type': 'application/json', ...plainHeaders(options?.headers) },
    body: JSON.stringify(body[0]),
  });
}

/** Drops undefined params; null is sent as the text "null". */
export function withQuery(path: string, params?: object): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined) search.append(key, String(value));
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

type HookOptions<TQuery> = { query?: TQuery; request?: RequestInit };
type QueryOptions<TResult, TError, TData> = Partial<UseQueryOptions<TResult, TError, TData>>;

interface QueryHook<TArgs extends unknown[], TResult> {
  <TData = TResult, TError = unknown>(
    ...args: [
      ...args: TArgs,
      options: { query: QueryOptions<TResult, TError, TData> & Pick<DefinedInitialDataOptions<TResult, TError, TResult>, 'initialData'>; request?: RequestInit },
      queryClient?: QueryClient,
    ]
  ): DefinedUseQueryResult<TData, TError>;
  <TData = TResult, TError = unknown>(
    ...args: [...args: TArgs, options?: HookOptions<QueryOptions<TResult, TError, TData>>, queryClient?: QueryClient]
  ): UseQueryResult<TData, TError>;
  /** Key and fetch for `prefetchQuery`: exactly what the hook itself would use. */
  options(...args: TArgs): { queryKey: QueryKey; queryFn: (context: { signal: AbortSignal }) => Promise<TResult> };
}

/**
 * Builds the hook for one GET. `argCount` is how many arguments come before
 * `options`; the first `pathCount` of them are path params, and the query stays
 * disabled while any of those is null or undefined.
 */
export function createQueryHook<TArgs extends unknown[], TResult>(
  fetcher: (...args: [...args: TArgs, options?: RequestInit]) => Promise<TResult>,
  getQueryKey: (...args: TArgs) => QueryKey,
  argCount: number,
  pathCount: number,
): QueryHook<TArgs, TResult> {
  const options = (args: TArgs, init?: RequestInit) => ({
    queryKey: getQueryKey(...args),
    queryFn: ({ signal }: { signal: AbortSignal }) => fetcher(...args, { signal, ...init }),
  });
  function useGeneratedQuery(...all: unknown[]) {
    const args = Array.from({ length: argCount }, (_, index) => all[index]) as TArgs;
    const { query, request: init } = (all[argCount] ?? {}) as HookOptions<QueryOptions<TResult, unknown, unknown>>;
    // Return the result untouched: spreading it would subscribe to every field.
    return useQuery(
      {
        ...options(args, init),
        ...(pathCount > 0 ? { enabled: args.slice(0, pathCount).every((arg) => arg != null) } : {}),
        ...query,
      } as UseQueryOptions<TResult, unknown, unknown>,
      all[argCount + 1] as QueryClient | undefined,
    );
  }
  return Object.assign(useGeneratedQuery, { options: (...args: TArgs) => options(args) }) as QueryHook<TArgs, TResult>;
}
