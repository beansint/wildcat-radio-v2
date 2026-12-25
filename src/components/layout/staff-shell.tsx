"use client";

/**
 * Role-gated staff shell shared by the `/mod` and `/admin` layouts.
 *
 * Deliberately NOT under `(app)`: staff pages use the black+gold sidebar shell,
 * not the public top-nav/player chrome (prototype parity). It runs its own
 * session guard via `useSession` and hides the global player like `/studio`.
 *
 * - isPending   → skeleton chrome (no layout shift)
 * - !data       → redirect to /login?next=<pathname>
 * - !allows     → redirect to `deniedPath`
 * - otherwise   → sidebar + page
 *
 * NOTE: This is a UX gate only — real protection is the Nest RolesGuard on
 * every staff endpoint (SessionGuard first, per the plan's RBAC constraint).
 */
import { useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import { useSession, type SessionUser } from "@/lib/auth/client";
import { StaffSidebar, StaffThemeScript, type StaffNavSlug } from "@/components/layout/staff-sidebar";

interface StaffShellProps {
  /** Pass module-level functions: they are effect dependencies. */
  allows: (role?: string | null) => boolean;
  deniedPath: (role?: string | null) => string;
  activeSlug: (pathname: string) => StaffNavSlug;
  children: React.ReactNode;
}

export function StaffShell({
  allows,
  deniedPath,
  activeSlug,
  children,
}: StaffShellProps) {
  const { data, isPending } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const user = data?.user as SessionUser | undefined;

  // Hide the persistent global player on staff pages (parity with the
  // prototype + the /studio booth). CSS: `body.wc-staff-page .wc-player`.
  // `wc-staff` wires up the prototype's staff canvas tint + the
  // light-mode gold→maroon text remap (globals.css `body.wc-staff`,
  // `html:not(.dark) body.wc-staff .text-gold`).
  useEffect(() => {
    document.body.classList.add("wc-staff-page", "wc-staff");
    return () => document.body.classList.remove("wc-staff-page", "wc-staff");
  }, []);

  useEffect(() => {
    if (isPending) return;
    if (!data) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
      return;
    }
    if (!allows(user?.role)) {
      router.replace(deniedPath(user?.role));
    }
  }, [isPending, data, user?.role, pathname, router, allows, deniedPath]);

  const isAuthorized = !isPending && !!data && allows(user?.role);

  if (!isAuthorized) {
    return (
      <>
        <StaffThemeScript />
        <div className="wc-shell" aria-hidden="true">
          <div
            className="wc-sidebar"
            style={{ display: "flex", flexDirection: "column", gap: ".5rem" }}
          >
            <div className="h-8 w-32 rounded-full bg-muted animate-pulse" />
            <div className="h-6 w-full rounded-lg bg-muted animate-pulse mt-4" />
            <div className="h-6 w-full rounded-lg bg-muted animate-pulse" />
            <div className="h-6 w-full rounded-lg bg-muted animate-pulse" />
          </div>
          <div className="wc-main flex items-center justify-center min-h-dvh">
            <div className="wc-avatar h-10 w-10 animate-pulse" />
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <StaffThemeScript />
      <div className="wc-shell">
        <StaffSidebar active={activeSlug(pathname)} role={user?.role} />
        <div className="wc-main">{children}</div>
      </div>
    </>
  );
}
