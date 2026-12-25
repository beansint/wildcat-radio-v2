"use client";

/**
 * The card every segment `error.tsx` shows (FE#36), inside whatever chrome its
 * layout keeps mounted. For unexpected throws only: 404, empty and rate-limited
 * responses are handled by the pages through `classifyQueryError`.
 *
 * No console.error/warn, see `src/app/error.tsx` for why.
 */
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** What Next passes to an `error.tsx`. */
export interface SegmentErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

interface RouteErrorProps extends SegmentErrorProps {
  message?: string;
  hint?: string;
  retryLabel?: string;
  link?: { href: string; label: string };
  className?: string;
  cardClassName?: string;
}

export function RouteError({
  error,
  reset,
  message = "This page hit an unexpected error.",
  hint,
  retryLabel = "Try again",
  link,
  className = "wc-container py-10",
  cardClassName,
}: RouteErrorProps) {
  return (
    <div className={className}>
      <div
        data-testid="route-error"
        role="alert"
        className={cn("wc-card wc-card-pad flex flex-col items-center gap-3 py-12 text-center", cardClassName)}
      >
        <p className="font-semibold text-destructive">{message}</p>
        {hint ? <p className="wc-muted text-sm">{hint}</p> : null}
        {error.digest ? (
          <p className="text-xs wc-muted opacity-70">Reference: {error.digest}</p>
        ) : null}
        <div className="flex gap-3">
          <Button data-testid="route-error-retry" type="button" onClick={reset}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            {retryLabel}
          </Button>
          {link ? (
            <Button asChild variant="outline">
              <Link href={link.href}>{link.label}</Link>
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
