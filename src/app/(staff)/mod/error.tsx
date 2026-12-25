"use client";

import { RouteError, type SegmentErrorProps } from "@/components/layout/route-error";

export default function ModSegmentError(props: SegmentErrorProps) {
  return (
    <RouteError
      {...props}
      className="p-6"
      link={{ href: "/mod/roster", label: "Back to roster" }}
    />
  );
}
