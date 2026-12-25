"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { useSession, type SessionUser } from "@/lib/auth/client";

/** Long enough to skip links a pointer or a scrolling finger only crosses, short enough to beat the click. */
const DWELL_MS = 60;

const loadPrivatePrefetch = () => import("@/lib/private-prefetch");

/** Rendered per request, so Next's viewport prefetch leaves their content out. */
const PER_REQUEST = /^\/($|announcements|djs|shows\/)/;
const PRIVATE = /^\/(profile|my-data|notifications|mod|admin)(\/|$)/;

/**
 * `next/link` that fetches the destination's data once someone means to go
 * there (hover, keyboard focus or touch), so the click lands on content.
 *
 * Public pages carry their data in the server payload, so a full route prefetch
 * is enough. Signed-in pages read it from React Query, using the identity-scoped
 * client around this link. Changing identity unmounts the link and retires that
 * client, so nothing prefetched can reach the next person.
 */
export function IntentLink({
  href,
  onPointerEnter,
  onPointerLeave,
  onFocus,
  onBlur,
  onTouchStart,
  onTouchMove,
  ...props
}: ComponentProps<typeof Link> & { href: string }) {
  const client = useQueryClient();
  const { data } = useSession();
  const viewer = data?.user as SessionUser | undefined;
  const isPrivate = PRIVATE.test(href);
  const [wanted, setWanted] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    // Warm the code now so that intent costs one round trip, not two.
    if (isPrivate && viewer) void loadPrivatePrefetch().catch(() => undefined);
  }, [isPrivate, viewer]);

  function prefetch() {
    clearTimeout(timer.current);
    if (PER_REQUEST.test(href)) setWanted(true);
    if (!isPrivate || !viewer) return;
    void loadPrivatePrefetch().then(
      (module) => (mounted.current ? module.prefetchPrivateRoute(client, href, viewer) : undefined),
      () => undefined,
    );
  }
  function start() {
    clearTimeout(timer.current);
    timer.current = setTimeout(prefetch, DWELL_MS);
  }
  const cancel = () => clearTimeout(timer.current);

  return (
    <Link
      {...props}
      href={href}
      prefetch={wanted ? true : props.prefetch}
      onPointerEnter={(event) => {
        onPointerEnter?.(event);
        start();
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event);
        cancel();
      }}
      onFocus={(event) => {
        onFocus?.(event);
        start();
      }}
      onBlur={(event) => {
        onBlur?.(event);
        cancel();
      }}
      onTouchStart={(event) => {
        onTouchStart?.(event);
        start();
      }}
      onTouchMove={(event) => {
        onTouchMove?.(event);
        cancel();
      }}
    />
  );
}
