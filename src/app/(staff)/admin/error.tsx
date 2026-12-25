"use client";

import { RouteError, type SegmentErrorProps } from "@/components/layout/route-error";

export default function AdminSegmentError(props: SegmentErrorProps) {
  return (
    <RouteError
      {...props}
      className="p-6"
      link={{ href: "/admin/escalations", label: "Back to escalations" }}
    />
  );
}
