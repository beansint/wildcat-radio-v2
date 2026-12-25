"use client";

/** `/admin`: custodians only. Moderators return to /mod/roster, listeners go home. */
import { StaffShell } from "@/components/layout/staff-shell";
import { getStaffPortalPath, isCustodianRole } from "@/lib/auth/staff-routing";

const deniedPath = (role?: string | null) => getStaffPortalPath(role) ?? "/";
const activeSlug = (pathname: string) => (pathname.startsWith("/admin/staff") ? "staff-review" : "escalations");

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <StaffShell allows={isCustodianRole} deniedPath={deniedPath} activeSlug={activeSlug}>
      {children}
    </StaffShell>
  );
}
