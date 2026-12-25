/**
 * Small date-format helpers shared by the standing-page components.
 * API timestamps are UTC ISO strings — always format them in the
 * viewer's local time, never render the raw string.
 */
import { STATION_OFFSET_MIN } from "@/lib/time/station";

/**
 * The server knows neither the viewer's locale nor their time zone. `stable`
 * formats in station time instead, identically everywhere, for the server HTML
 * and the hydration render that must match it.
 */
function localized(iso: string, stable: boolean, options: Intl.DateTimeFormatOptions): string {
  const date = new Date(iso);
  if (!stable || Number.isNaN(date.getTime())) return date.toLocaleString(undefined, options);
  return new Date(date.getTime() + STATION_OFFSET_MIN * 60_000).toLocaleString("en-US", { ...options, timeZone: "UTC" });
}

/** e.g. "Jun 12, 2:00 PM" — matches the prototype's "Muted until …" copy. */
export function formatDateTime(iso: string, stable = false): string {
  return localized(iso, stable, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** e.g. "Jun 10, 2026" — matches the prototype's strike-history date. */
export function formatDate(iso: string, stable = false): string {
  return localized(iso, stable, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** e.g. "Sep 8" — matches the prototype's compact "Expires Sep 8" pill. */
export function formatShortDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function isFuture(iso: string): boolean {
  return new Date(iso).getTime() > Date.now();
}
