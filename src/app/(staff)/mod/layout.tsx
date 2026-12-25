"use client";

/** `/mod`: moderators and custodians. Logged-in listeners go home. */
import { StaffShell } from "@/components/layout/staff-shell";
import type { StaffNavSlug } from "@/components/layout/staff-sidebar";
import { isStaffRole } from "@/lib/auth/staff-routing";

const deniedPath = () => "/";

function activeSlug(pathname: string): StaffNavSlug {
  if (pathname.startsWith("/mod/schedule")) return "schedule";
  if (pathname.startsWith("/mod/attendance")) return "attendance";
  if (pathname.startsWith("/mod/queue")) return "queue";
  if (pathname.startsWith("/mod/users")) return "users";
  if (pathname.startsWith("/mod/analytics")) return "analytics";
  if (pathname.startsWith("/mod/logs")) return "logs";
  if (pathname.startsWith("/mod/announcements")) return "announcements";
  if (pathname.startsWith("/mod/settings")) return "settings";
  return "roster";
}

export default function ModLayout({ children }: { children: React.ReactNode }) {
  return (
    <StaffShell allows={isStaffRole} deniedPath={deniedPath} activeSlug={activeSlug}>
      {children}
    </StaffShell>
  );
}
