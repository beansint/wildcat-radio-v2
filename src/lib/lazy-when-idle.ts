import dynamic from "next/dynamic";
import type { ComponentType } from "react";

/**
 * A client component kept out of the page's first download, then fetched as soon
 * as the browser is idle, so the first open does not wait for the network.
 * For dialogs and charts: nothing is server-rendered.
 */
export function lazyWhenIdle<P>(load: () => Promise<ComponentType<P>>, loading?: () => React.ReactNode): ComponentType<P> {
  if (typeof window !== "undefined") {
    // A failed preload is retried by the real render, which can show the error. Safari has no idle callback.
    const preload = () => void load().catch(() => undefined);
    if ("requestIdleCallback" in window) window.requestIdleCallback(preload, { timeout: 2_000 });
    else setTimeout(preload, 300);
  }
  return dynamic(load, { ssr: false, loading });
}
