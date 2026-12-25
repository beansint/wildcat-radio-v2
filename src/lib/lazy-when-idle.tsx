import { useSyncExternalStore, type ComponentType, type ReactNode } from "react";

/**
 * A client component kept out of the page's first download, then fetched as soon
 * as the browser is idle, so the first open does not wait for the network.
 * For dialogs, menus and charts: nothing is server-rendered.
 *
 * A failed download keeps showing `loading` and is tried again. `next/dynamic`
 * would throw instead, replacing the whole page over one missing optional part.
 */
export function lazyWhenIdle<P extends object>(
  load: () => Promise<ComponentType<P>>,
  loading?: () => ReactNode,
): ComponentType<P> {
  let loaded: ComponentType<P> | null = null;
  let fetching = false;
  const waiting = new Set<() => void>();

  function fetchCode(retryMs = 1_000) {
    if (loaded || fetching) return;
    fetching = true;
    load().then(
      (component) => {
        loaded = component;
        waiting.forEach((notify) => notify());
      },
      () => {
        fetching = false;
        if (waiting.size) setTimeout(fetchCode, retryMs, Math.min(retryMs * 2, 30_000));
      },
    );
  }
  function subscribe(notify: () => void) {
    waiting.add(notify);
    fetchCode();
    return () => void waiting.delete(notify);
  }

  if (typeof window !== "undefined") {
    // Safari has no idle callback.
    if ("requestIdleCallback" in window) window.requestIdleCallback(() => fetchCode(), { timeout: 2_000 });
    else setTimeout(fetchCode, 300);
  }

  return function LazyWhenIdle(props: P) {
    const Component = useSyncExternalStore(subscribe, () => loaded, () => null);
    return Component ? <Component {...props} /> : loading?.();
  };
}
